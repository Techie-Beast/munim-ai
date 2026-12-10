"""Payment In (multi-bill FIFO settlement), Sales Return, Credit Note, Delivery Challan, and Proforma Invoice API handlers."""

from __future__ import annotations

import secrets
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta

from vanyabill.auth import authorize
from vanyabill.db import next_serial, now_iso, row_to_dict, rows_to_list, today_str
from vanyabill.routes_sales import compute_voucher_totals, create_bill_in_tx, resolve_bill_type

VOUCHER_ROUTES: dict[str, tuple[str, str, str]] = {
    "/api/sales-returns": ("SALES_RETURN", "sales_return_seq", "SR"),
    "/api/credit-notes": ("CREDIT_NOTE", "credit_note_seq", "CN"),
    "/api/delivery-challans": ("DELIVERY_CHALLAN", "challan_seq", "DC"),
    "/api/proforma-invoices": ("PROFORMA", "proforma_seq", "PIQ"),
}


def _match_voucher_route(path: str) -> tuple[str, str, str, str, list[str]] | None:
    parts = [p for p in path.strip("/").split("/") if p]
    if len(parts) < 2:
        return None
    prefix = f"/{parts[0]}/{parts[1]}"
    cfg = VOUCHER_ROUTES.get(prefix)
    if not cfg:
        return None
    return prefix, cfg[0], cfg[1], cfg[2], parts[2:]


def _recompute_bill_settlement(conn: sqlite3.Connection, bill_id: int) -> None:
    bill = conn.execute(
        "SELECT grand_total, amount_received, settlement_discount, previous_balance FROM bills WHERE id = ?",
        (bill_id,),
    ).fetchone()
    if not bill:
        return
    grand = float(bill["grand_total"] or 0)
    rec = max(0.0, round(float(bill["amount_received"] or 0), 2))
    disc = max(0.0, round(float(bill["settlement_discount"] or 0), 2))
    settled = rec + disc
    status = "PAID" if (settled >= grand - 0.01 and grand > 0) else ("PARTIAL" if settled > 0 else "UNPAID")
    prev_bal = float(bill["previous_balance"] or 0)
    tot_bal = round(prev_bal + max(0.0, grand - settled), 2)
    conn.execute(
        "UPDATE bills SET payment_status = ?, total_balance = ? WHERE id = ?",
        (status, tot_bal, bill_id),
    )


def _apply_stock_for_sales_return(
    conn: sqlite3.Connection,
    voucher_number: str,
    items: list[dict],
    direction: int,
    note_prefix: str,
) -> None:
    now = now_iso()
    ctype = "SALES_RETURN" if direction > 0 else "ADJUSTMENT"
    for it in items:
        pid = it.get("product_id")
        if not pid:
            continue
        prod = conn.execute("SELECT * FROM products WHERE id = ?", (int(pid),)).fetchone()
        if not prod:
            continue
        qty = int(it["qty"] or 0)
        delta = qty * direction
        new_stock = int(prod["stock_qty"]) + delta
        if new_stock < int(prod["reserved_qty"]):
            raise ValueError(f"Stock cannot drop below reserved quantity for {prod['name']}")
        conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
        conn.execute(
            """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
               VALUES (?, ?, ?, 0, ?, ?, 'SALES_RETURN', ?, ?, ?)""",
            (prod["id"], ctype, delta, new_stock, prod["reserved_qty"], voucher_number, f"{note_prefix} {voucher_number}", now),
        )


def handle_public_get(handler, conn: sqlite3.Connection, path: str) -> bool:
    if path.startswith("/api/public/vouchers/"):
        token = path.split("/")[-1]
        v = row_to_dict(conn.execute("SELECT * FROM sales_vouchers WHERE public_token = ?", (token,)).fetchone())
        if not v:
            handler.send_json({"error": "Voucher not found"}, 404)
            return True
        v["items"] = rows_to_list(
            conn.execute("SELECT * FROM sales_voucher_items WHERE voucher_id = ? ORDER BY id", (v["id"],)).fetchall()
        )
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        settings.pop("gemini_api_key", None)
        handler.send_json({"voucher": v, "business": settings})
        return True
    return False


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/payments-in":
        if not authorize(handler, user, "view_sales", "reports"):
            return True
        rows = rows_to_list(conn.execute("SELECT * FROM payments_in ORDER BY payment_date DESC, id DESC").fetchall())
        allocs_by_id: dict[int, list[dict]] = defaultdict(list)
        for ar in conn.execute("SELECT * FROM payment_in_allocations ORDER BY id").fetchall():
            ad = dict(ar)
            allocs_by_id[ad["payment_in_id"]].append(ad)
        for p in rows:
            p["allocations"] = allocs_by_id.get(p["id"], [])
        handler.send_json({"payments_in": rows})
        return True

    if path.startswith("/api/payments-in/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "view_sales", "reports"):
            return True
        pid = int(path.split("/")[3])
        p = row_to_dict(conn.execute("SELECT * FROM payments_in WHERE id = ?", (pid,)).fetchone())
        if not p:
            handler.send_json({"error": "Payment In record not found"}, 404)
            return True
        p["allocations"] = rows_to_list(
            conn.execute("SELECT * FROM payment_in_allocations WHERE payment_in_id = ? ORDER BY id", (pid,)).fetchall()
        )
        handler.send_json({"payment_in": p})
        return True

    if path == "/api/sales-vouchers":
        if not authorize(handler, user, "view_sales", "reports"):
            return True
        vtype = (qs.get("type", [""])[0] or "").strip().upper()
        if vtype:
            rows = rows_to_list(conn.execute("SELECT * FROM sales_vouchers WHERE voucher_type = ? ORDER BY voucher_date DESC, id DESC", (vtype,)).fetchall())
        else:
            rows = rows_to_list(conn.execute("SELECT * FROM sales_vouchers ORDER BY voucher_date DESC, id DESC").fetchall())
        items_map: dict[int, list[dict]] = defaultdict(list)
        for it in conn.execute("SELECT * FROM sales_voucher_items ORDER BY id").fetchall():
            d = dict(it)
            items_map[d["voucher_id"]].append(d)
        for r in rows:
            r["items"] = items_map.get(r["id"], [])
        handler.send_json({"vouchers": rows})
        return True

    matched = _match_voucher_route(path)
    if not matched:
        return False
    _, vtype, _, _, tail = matched
    if not authorize(handler, user, "view_sales", "reports"):
        return True
    if len(tail) == 0:
        rows = rows_to_list(
            conn.execute("SELECT * FROM sales_vouchers WHERE voucher_type = ? ORDER BY voucher_date DESC, id DESC", (vtype,)).fetchall()
        )
        items_map: dict[int, list[dict]] = defaultdict(list)
        for it in conn.execute("SELECT * FROM sales_voucher_items ORDER BY id").fetchall():
            d = dict(it)
            items_map[d["voucher_id"]].append(d)
        for r in rows:
            r["items"] = items_map.get(r["id"], [])
        handler.send_json({"vouchers": rows})
        return True
    if len(tail) == 1 and tail[0].isdigit():
        vid = int(tail[0])
        v = row_to_dict(conn.execute("SELECT * FROM sales_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone())
        if not v:
            handler.send_json({"error": "Voucher not found"}, 404)
            return True
        v["items"] = rows_to_list(conn.execute("SELECT * FROM sales_voucher_items WHERE voucher_id = ? ORDER BY id", (vid,)).fetchall())
        handler.send_json({"voucher": v})
        return True
    return False


def _save_voucher(conn: sqlite3.Connection, vtype: str, seq_key: str, prefix: str, body: dict, vid: int | None = None) -> dict:
    cname = (body.get("customer_name") or "").strip()
    if not cname:
        raise ValueError("Party name is required")
    items = body.get("items") or []
    if not items:
        raise ValueError("Please add at least one item")

    b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
    c_state = body.get("customer_state") or b_state
    interstate = c_state.strip().lower() != b_state.strip().lower()
    bill_type = resolve_bill_type(body)

    resolved_items = []
    for it in items:
        qty = int(it.get("qty") or 0)
        if qty <= 0:
            raise ValueError("Item quantity must be positive")
        pid = it.get("product_id") or None
        sku = it.get("sku") or ""
        iname = (it.get("item_name") or "").strip()
        hsn = it.get("hsn_code") or ""
        unit = it.get("unit") or "Unit"
        if pid:
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (int(pid),)).fetchone()
            if prod:
                sku = sku or prod["sku"]
                iname = iname or prod["name"]
                hsn = hsn or prod["hsn_code"]
                unit = unit or prod["unit"]
        resolved_items.append({
            "product_id": pid,
            "sku": sku,
            "item_name": iname or "Item",
            "hsn_code": hsn,
            "unit": unit,
            "qty": qty,
            "unit_price": float(it.get("unit_price") or 0),
            "gst_rate": float(it.get("gst_rate") or 0),
            "discount_pct": float(it.get("discount_pct") or 0),
            "discount_amount": float(it.get("discount_amount") or 0),
        })

    totals = compute_voucher_totals(body, resolved_items, interstate)
    vdate = body.get("voucher_date") or today_str()
    val_days = int(body.get("validity_days") if body.get("validity_days") is not None else (30 if vtype == "PROFORMA" else 0))
    due_date = (body.get("due_date") or "").strip()
    if not due_date and vtype == "PROFORMA" and val_days > 0:
        try:
            due_date = (datetime.strptime(vdate, "%Y-%m-%d") + timedelta(days=val_days)).strftime("%Y-%m-%d")
        except ValueError:
            due_date = ""

    linked_bill_id = body.get("linked_bill_id") or None
    linked_bill_number = (body.get("linked_bill_number") or "").strip()
    if linked_bill_id:
        lb = conn.execute("SELECT id, bill_number FROM bills WHERE id = ?", (int(linked_bill_id),)).fetchone()
        if not lb:
            raise ValueError("Linked invoice not found")
        linked_bill_number = lb["bill_number"]

    now = now_iso()
    if vid is None:
        vnum = next_serial(conn, seq_key, prefix)
        pub_tok = secrets.token_urlsafe(12)
        amt_rec = min(totals["grand"], max(0.0, round(float(body.get("amount_received") or 0), 2))) if vtype in ("SALES_RETURN", "CREDIT_NOTE") else 0.0
        cur = conn.execute(
            """INSERT INTO sales_vouchers(
                   voucher_type, voucher_number, voucher_date, due_date, validity_days, bill_type,
                   customer_id, customer_name, customer_phone, customer_address, customer_gstin, customer_state,
                   linked_bill_id, linked_bill_number, subtotal, gst_total, cgst_total, sgst_total, igst_total,
                   discount_mode, discount_amount, additional_charges, additional_charge_label, additional_charge_gst_rate,
                   round_off, grand_total, amount_received, payment_mode, status, public_token, notes, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)""",
            (
                vtype, vnum, vdate, due_date, val_days, bill_type,
                body.get("customer_id"), cname, body.get("customer_phone") or "", body.get("customer_address") or "",
                body.get("customer_gstin") or "", c_state, linked_bill_id, linked_bill_number,
                totals["subtotal"], totals["gst_total"], totals["cgst"], totals["sgst"], totals["igst"],
                totals["discount_mode"], totals["discount_amount"], totals["additional"],
                body.get("additional_charge_label") or "", totals["addl_gst_rate"], totals["round_off"],
                totals["grand"], amt_rec, body.get("payment_mode") or "Cash", pub_tok, body.get("notes") or "", now,
            ),
        )
        new_id = cur.lastrowid
        if vtype == "SALES_RETURN":
            _apply_stock_for_sales_return(conn, vnum, totals["parsed_items"], +1, "Sales Return")
    else:
        existing = conn.execute("SELECT * FROM sales_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone()
        if not existing:
            raise ValueError("Voucher not found")
        vnum = existing["voucher_number"]
        pub_tok = existing["public_token"]
        if vtype == "SALES_RETURN":
            old_items = rows_to_list(conn.execute("SELECT * FROM sales_voucher_items WHERE voucher_id = ?", (vid,)).fetchall())
            _apply_stock_for_sales_return(conn, vnum, old_items, -1, "Reverted before edit")
            _apply_stock_for_sales_return(conn, vnum, totals["parsed_items"], +1, "Sales Return edit")
        amt_rec = min(totals["grand"], max(0.0, round(float(body.get("amount_received") or 0), 2))) if vtype in ("SALES_RETURN", "CREDIT_NOTE") else 0.0
        conn.execute(
            """UPDATE sales_vouchers SET
                   voucher_date=?, due_date=?, validity_days=?, bill_type=?, customer_id=?, customer_name=?,
                   customer_phone=?, customer_address=?, customer_gstin=?, customer_state=?, linked_bill_id=?, linked_bill_number=?,
                   subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, discount_mode=?, discount_amount=?,
                   additional_charges=?, additional_charge_label=?, additional_charge_gst_rate=?, round_off=?, grand_total=?,
                   amount_received=?, payment_mode=?, notes=?
               WHERE id=?""",
            (
                vdate, due_date, val_days, bill_type, body.get("customer_id"), cname,
                body.get("customer_phone") or "", body.get("customer_address") or "", body.get("customer_gstin") or "",
                c_state, linked_bill_id, linked_bill_number, totals["subtotal"], totals["gst_total"], totals["cgst"],
                totals["sgst"], totals["igst"], totals["discount_mode"], totals["discount_amount"], totals["additional"],
                body.get("additional_charge_label") or "", totals["addl_gst_rate"], totals["round_off"], totals["grand"],
                amt_rec, body.get("payment_mode") or "Cash", body.get("notes") or "", vid,
            ),
        )
        conn.execute("DELETE FROM sales_voucher_items WHERE voucher_id = ?", (vid,))
        new_id = vid

    conn.executemany(
        """INSERT INTO sales_voucher_items(
               voucher_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price,
               discount_pct, discount_amount, gst_rate, gst_amount, line_total
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        [
            (new_id, it["product_id"], it["sku"], it["item_name"], it["hsn_code"], it["unit"], it["qty"], it["unit_price"], it["discount_pct"], it["discount_amount"], it["gst_rate"], it["gst_amount"], it["line_total"])
            for it in totals["parsed_items"]
        ],
    )
    return {"id": new_id, "voucher_number": vnum, "public_token": pub_tok}


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/payments-in":
        if not authorize(handler, user, "sales"):
            return True
        cname = (body.get("customer_name") or "").strip()
        if not cname:
            handler.send_json({"error": "Customer name is required"}, 400)
            return True
        amt_rec = round(max(0.0, float(body.get("amount_received") or 0)), 2)
        disc_amt = round(max(0.0, float(body.get("discount_amount") or 0)), 2)
        allocs = body.get("allocations") or []
        if amt_rec <= 0 and not allocs:
            handler.send_json({"error": "Enter payment amount received or select invoices to settle"}, 400)
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            pay_num = next_serial(conn, "payin_seq", "PAYIN")
            now = now_iso()
            mode = (body.get("payment_mode") or "Cash").strip() or "Cash"
            parsed_allocs = []
            sum_applied = 0.0
            sum_disc = 0.0
            for a in allocs:
                bid = int(a["bill_id"])
                app_amt = round(max(0.0, float(a.get("amount_applied") or 0)), 2)
                app_disc = round(max(0.0, float(a.get("discount_applied") or 0)), 2)
                if app_amt <= 0 and app_disc <= 0:
                    continue
                bill = conn.execute(
                    "SELECT id, bill_number, grand_total, amount_received, settlement_discount, status FROM bills WHERE id = ?",
                    (bid,),
                ).fetchone()
                if not bill or (bill["status"] or "ACTIVE") == "CANCELLED":
                    raise ValueError(f"Active invoice {bid} not found")
                pending = max(0.0, float(bill["grand_total"] or 0) - float(bill["amount_received"] or 0) - float(bill["settlement_discount"] or 0))
                if app_amt + app_disc > pending + 0.05:
                    raise ValueError(f"Settlement exceeds pending balance for {bill['bill_number']}")
                conn.execute(
                    "UPDATE bills SET amount_received = amount_received + ?, settlement_discount = COALESCE(settlement_discount, 0) + ?, payment_mode = ? WHERE id = ?",
                    (app_amt, app_disc, mode, bid),
                )
                _recompute_bill_settlement(conn, bid)
                sum_applied = round(sum_applied + app_amt, 2)
                sum_disc = round(sum_disc + app_disc, 2)
                parsed_allocs.append((bid, bill["bill_number"], app_amt, app_disc))

            final_rec = amt_rec if amt_rec > 0 else sum_applied
            final_disc = disc_amt if disc_amt > 0 else sum_disc
            total_settled = round(final_rec + final_disc, 2)
            cur = conn.execute(
                """INSERT INTO payments_in(payment_number, customer_id, customer_name, customer_phone, payment_date, amount_received, discount_amount, total_settled, payment_mode, reference_no, notes, created_by_user_id, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    pay_num,
                    body.get("customer_id"),
                    cname,
                    body.get("customer_phone") or "",
                    body.get("payment_date") or today_str(),
                    final_rec,
                    final_disc,
                    total_settled,
                    mode,
                    body.get("reference_no") or "",
                    body.get("notes") or "",
                    user["id"],
                    now,
                ),
            )
            pid = cur.lastrowid
            for bid, bnum, app_amt, app_disc in parsed_allocs:
                conn.execute(
                    """INSERT INTO payment_in_allocations(payment_in_id, bill_id, bill_number, amount_applied, discount_applied, created_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (pid, bid, bnum, app_amt, app_disc, now),
                )
            conn.execute("COMMIT")
            handler.send_json({"id": pid, "payment_number": pay_num, "total_settled": total_settled}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    matched = _match_voucher_route(path)
    if not matched:
        return False
    _, vtype, seq_key, prefix, tail = matched
    if not authorize(handler, user, "sales"):
        return True
    if len(tail) == 0:
        conn.execute("BEGIN IMMEDIATE")
        try:
            res = _save_voucher(conn, vtype, seq_key, prefix, body)
            conn.execute("COMMIT")
            handler.send_json(res, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if len(tail) == 2 and tail[0].isdigit() and tail[1] == "convert":
        if vtype not in ("DELIVERY_CHALLAN", "PROFORMA"):
            handler.send_json({"error": "Only Delivery Challan or Proforma Invoice can convert to Sales Invoice"}, 400)
            return True
        vid = int(tail[0])
        conn.execute("BEGIN IMMEDIATE")
        try:
            v = row_to_dict(conn.execute("SELECT * FROM sales_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone())
            if not v:
                raise ValueError("Voucher not found")
            if v["status"] == "CONVERTED":
                raise ValueError("Already converted to Sales Invoice")
            vitems = rows_to_list(conn.execute("SELECT * FROM sales_voucher_items WHERE voucher_id = ? ORDER BY id", (vid,)).fetchall())
            bid, bnum, btok = create_bill_in_tx(
                conn,
                {
                    "bill_type": v["bill_type"],
                    "customer_id": v["customer_id"],
                    "customer_name": v["customer_name"],
                    "customer_phone": v["customer_phone"],
                    "customer_address": v["customer_address"],
                    "customer_gstin": v["customer_gstin"],
                    "customer_state": v["customer_state"],
                    "discount_mode": v["discount_mode"],
                    "discount_amount": v["discount_amount"],
                    "additional_charges": v["additional_charges"],
                    "additional_charge_label": v["additional_charge_label"],
                    "additional_charge_gst_rate": v["additional_charge_gst_rate"],
                    "round_off": v["round_off"],
                    "notes": f"Converted from {v['voucher_number']}",
                    "items": vitems,
                },
            )
            conn.execute("UPDATE sales_vouchers SET status = 'CONVERTED', converted_bill_id = ? WHERE id = ?", (bid, vid))
            conn.execute("COMMIT")
            handler.send_json({"bill_id": bid, "bill_number": bnum, "public_token": btok})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True
    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    matched = _match_voucher_route(path)
    if not matched:
        return False
    _, vtype, seq_key, prefix, tail = matched
    if len(tail) == 1 and tail[0].isdigit():
        if not authorize(handler, user, "sales"):
            return True
        vid = int(tail[0])
        conn.execute("BEGIN IMMEDIATE")
        try:
            res = _save_voucher(conn, vtype, seq_key, prefix, body, vid=vid)
            conn.execute("COMMIT")
            handler.send_json({"ok": True, **res})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True
    return False


def handle_delete(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path.startswith("/api/payments-in/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "sales"):
            return True
        pid = int(path.split("/")[3])
        conn.execute("BEGIN IMMEDIATE")
        try:
            allocs = rows_to_list(conn.execute("SELECT * FROM payment_in_allocations WHERE payment_in_id = ?", (pid,)).fetchall())
            for a in allocs:
                conn.execute(
                    """UPDATE bills
                       SET amount_received = MAX(0, amount_received - ?),
                           settlement_discount = MAX(0, COALESCE(settlement_discount, 0) - ?)
                       WHERE id = ?""",
                    (float(a["amount_applied"] or 0), float(a["discount_applied"] or 0), int(a["bill_id"])),
                )
                _recompute_bill_settlement(conn, int(a["bill_id"]))
            conn.execute("DELETE FROM payments_in WHERE id = ?", (pid,))
            conn.execute("COMMIT")
            handler.send_json({"ok": True})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 500)
        return True

    matched = _match_voucher_route(path)
    if not matched:
        return False
    _, vtype, _, _, tail = matched
    if len(tail) == 1 and tail[0].isdigit():
        if not authorize(handler, user, "sales"):
            return True
        vid = int(tail[0])
        conn.execute("BEGIN IMMEDIATE")
        try:
            v = conn.execute("SELECT * FROM sales_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone()
            if not v:
                conn.execute("ROLLBACK")
                handler.send_json({"error": "Voucher not found"}, 404)
                return True
            if vtype == "SALES_RETURN":
                old_items = rows_to_list(conn.execute("SELECT * FROM sales_voucher_items WHERE voucher_id = ?", (vid,)).fetchall())
                _apply_stock_for_sales_return(conn, v["voucher_number"], old_items, -1, "Deleted Sales Return")
            conn.execute("DELETE FROM sales_vouchers WHERE id = ?", (vid,))
            conn.execute("COMMIT")
            handler.send_json({"ok": True})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True
    return False
