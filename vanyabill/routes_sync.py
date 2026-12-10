"""Offline-first PWA snapshot and two-way outbox sync endpoints."""

from __future__ import annotations

import sqlite3

from vanyabill.auth import authorize
from vanyabill.db import now_iso, rows_to_list
from vanyabill.routes_purchases import create_expense_in_tx, create_purchase_in_tx
from vanyabill.routes_sales import create_bill_in_tx


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path == "/api/sync/snapshot":
        if not authorize(handler, user, "dashboard", "sales", "view_sales", "parties", "inventory"):
            return True
        products = rows_to_list(
            conn.execute("SELECT *, (stock_qty - reserved_qty) AS available_qty FROM products WHERE is_active = 1 ORDER BY id DESC").fetchall()
        )
        customers = rows_to_list(conn.execute("SELECT * FROM customers ORDER BY id DESC").fetchall())
        bills = rows_to_list(conn.execute("SELECT * FROM bills ORDER BY id DESC LIMIT 300").fetchall())
        for b in bills:
            b["items"] = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ?", (b["id"],)).fetchall())
        purchases = rows_to_list(conn.execute("SELECT * FROM purchase_invoices ORDER BY purchase_date DESC, id DESC LIMIT 200").fetchall())
        for p in purchases:
            p["items"] = rows_to_list(conn.execute("SELECT * FROM purchase_items WHERE purchase_id = ?", (p["id"],)).fetchall())
        payments_out = rows_to_list(conn.execute("SELECT * FROM payments_out ORDER BY id DESC LIMIT 200").fetchall())
        expenses = rows_to_list(conn.execute("SELECT * FROM expenses ORDER BY id DESC LIMIT 200").fetchall())
        quotations = rows_to_list(conn.execute("SELECT * FROM quotations ORDER BY id DESC LIMIT 100").fetchall())
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        handler.send_json({
            "snapshot_time": now_iso(),
            "products": products,
            "customers": customers,
            "bills": bills,
            "purchases": purchases,
            "payments_out": payments_out,
            "expenses": expenses,
            "quotations": quotations,
            "settings": settings,
        })
        return True

    if path == "/api/sync/logs":
        if not authorize(handler, user, "sales", "purchases", "expenses", "settings"):
            return True
        logs = rows_to_list(conn.execute("SELECT * FROM sync_log ORDER BY id DESC LIMIT 100").fetchall())
        handler.send_json({"logs": logs})
        return True

    return False


def _record_sync_log(
    conn: sqlite3.Connection,
    device_id: str,
    op_id: str,
    entity_type: str,
    temp_number: str,
    assigned_number: str,
    status: str,
    note: str,
) -> None:
    conn.execute(
        """INSERT INTO sync_log(device_id, client_op_id, entity_type, temp_number, assigned_number, status, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (device_id, op_id, entity_type, temp_number, assigned_number, status, note, now_iso()),
    )


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path != "/api/sync/push":
        return False
    if not authorize(handler, user, "sales", "purchases", "expenses"):
        return True

    device_id = (body.get("device_id") or "mobile").strip()[:64]
    operations = body.get("operations") or []
    applied = []
    conflicts = []
    mappings = {}

    for op in operations:
        op_id = (op.get("op_id") or "").strip()
        op_type = (op.get("type") or "").strip().upper()
        temp_number = (op.get("temp_number") or "").strip()
        payload = op.get("payload") or {}
        if not op_id or not op_type:
            continue

        existing = conn.execute("SELECT * FROM sync_log WHERE client_op_id = ?", (op_id,)).fetchone()
        if existing:
            if existing["assigned_number"] and existing["temp_number"]:
                mappings[existing["temp_number"]] = existing["assigned_number"]
            applied.append({"op_id": op_id, "status": existing["status"], "assigned_number": existing["assigned_number"], "duplicate": True})
            continue

        conn.execute("BEGIN IMMEDIATE")
        try:
            assigned_number = ""
            status = "APPLIED"
            note = "Synced cleanly"

            if op_type == "CREATE_BILL":
                items = [dict(it) for it in (payload.get("items") or [])]
                conflict_notes = []
                now = now_iso()
                for it in items:
                    pid = it.get("product_id")
                    if not pid:
                        continue
                    qty = int(it.get("qty") or 0)
                    prod = conn.execute("SELECT * FROM products WHERE id = ?", (int(pid),)).fetchone()
                    if not prod:
                        it["product_id"] = None
                        conflict_notes.append(f"Product {pid} missing on Mac; kept line unlinked")
                        continue
                    avail = int(prod["stock_qty"]) - int(prod["reserved_qty"])
                    if avail < qty:
                        deduct = max(0, avail)
                        if deduct > 0:
                            new_stock = int(prod["stock_qty"]) - deduct
                            conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
                            conn.execute(
                                """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                                   VALUES (?, 'SALE', ?, 0, ?, ?, 'SYNC', ?, ?, ?)""",
                                (prod["id"], -deduct, new_stock, prod["reserved_qty"], temp_number or op_id, f"Partial stock sync ({deduct}/{qty}) from {device_id}", now),
                            )
                        it["skip_stock_deduct"] = True
                        conflict_notes.append(f"{prod['sku']}: Mac had {avail} available for {qty} billed offline")
                payload["items"] = items
                _, assigned_number, _ = create_bill_in_tx(conn, payload)
                if conflict_notes:
                    status = "CONFLICT_RESOLVED"
                    note = "; ".join(conflict_notes)

            elif op_type == "CREATE_PURCHASE":
                _, assigned_number = create_purchase_in_tx(conn, payload)

            elif op_type == "CREATE_EXPENSE":
                _, assigned_number, _ = create_expense_in_tx(conn, payload)

            elif op_type == "CREATE_PARTY":
                name = (payload.get("name") or "").strip()
                if not name:
                    raise ValueError("Party name required")
                dup = conn.execute("SELECT id, name FROM customers WHERE LOWER(name) = LOWER(?) OR LOWER(company_name) = LOWER(?)", (name, name)).fetchone()
                if dup:
                    status = "CONFLICT_RESOLVED"
                    assigned_number = f"PARTY-{dup['id']}"
                    note = f"Matched existing party '{dup['name']}' on Mac"
                else:
                    gstin = (payload.get("gstin") or "").strip()
                    ctype = payload.get("customer_type") or ("B2B" if gstin else "B2C")
                    role = (payload.get("party_role") or "CUSTOMER").upper()
                    cur = conn.execute(
                        """INSERT INTO customers(name, company_name, customer_type, party_role, phone, email, address, gstin, state, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (name, payload.get("company_name") or "", ctype, role, payload.get("phone") or "", payload.get("email") or "", payload.get("address") or "", gstin, payload.get("state") or "Haryana", now_iso()),
                    )
                    assigned_number = f"PARTY-{cur.lastrowid}"

            elif op_type == "RECORD_BILL_PAYMENT":
                bid = int(payload.get("bill_id") or 0)
                bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
                if not bill:
                    raise ValueError(f"Bill {bid} not found on Mac")
                if bill["payment_status"] == "PAID":
                    status = "CONFLICT_RESOLVED"
                    assigned_number = bill["bill_number"]
                    note = f"Mac already marked {bill['bill_number']} as PAID"
                else:
                    amt = min(float(bill["grand_total"]), max(0.0, float(payload.get("amount_received") or 0)))
                    pstat = "PAID" if amt >= float(bill["grand_total"]) else ("PARTIAL" if amt > 0 else "UNPAID")
                    conn.execute(
                        "UPDATE bills SET payment_status = ?, amount_received = ?, total_balance = previous_balance + MAX(0, grand_total - ?), payment_mode = ? WHERE id = ?",
                        (pstat, amt, amt, payload.get("payment_mode") or "Cash", bid),
                    )
                    assigned_number = bill["bill_number"]

            else:
                raise ValueError(f"Unsupported offline operation: {op_type}")

            _record_sync_log(conn, device_id, op_id, op_type, temp_number, assigned_number, status, note)
            conn.execute("COMMIT")
            if temp_number and assigned_number:
                mappings[temp_number] = assigned_number
            entry = {"op_id": op_id, "type": op_type, "temp_number": temp_number, "assigned_number": assigned_number, "status": status, "note": note}
            applied.append(entry)
            if status == "CONFLICT_RESOLVED":
                conflicts.append(entry)
        except Exception as exc:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            _record_sync_log(conn, device_id, op_id, op_type, temp_number, "", "REJECTED", str(exc))
            conflicts.append({"op_id": op_id, "type": op_type, "temp_number": temp_number, "status": "REJECTED", "note": str(exc)})

    handler.send_json({
        "applied": applied,
        "conflicts": conflicts,
        "mappings": mappings,
        "snapshot_time": now_iso(),
    })
    return True
