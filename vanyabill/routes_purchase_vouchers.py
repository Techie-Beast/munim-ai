"""Purchase Return, Debit Note, and Purchase Order API handlers."""

from __future__ import annotations

import secrets
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta

from vanyabill.auth import authorize
from vanyabill.db import next_serial, now_iso, row_to_dict, rows_to_list, today_str
from vanyabill.routes_purchases import create_purchase_in_tx
from vanyabill.routes_sales import compute_voucher_totals

VOUCHER_ROUTES: dict[str, tuple[str, str, str]] = {
    "/api/purchase-returns": ("PURCHASE_RETURN", "purchase_return_seq", "PR"),
    "/api/debit-notes": ("DEBIT_NOTE", "debit_note_seq", "DN"),
    "/api/purchase-orders": ("PURCHASE_ORDER", "po_seq", "PO"),
}


def _match_route(path: str) -> tuple[str, str, str, str, list[str]] | None:
    parts = [p for p in path.strip("/").split("/") if p]
    if len(parts) < 2:
        return None
    prefix = f"/{parts[0]}/{parts[1]}"
    cfg = VOUCHER_ROUTES.get(prefix)
    if not cfg:
        return None
    return prefix, cfg[0], cfg[1], cfg[2], parts[2:]


def _apply_stock_for_purchase_return(
    conn: sqlite3.Connection,
    voucher_number: str,
    items: list[dict],
    direction: int,
    note_prefix: str,
) -> None:
    now = now_iso()
    ctype = "PURCHASE_RETURN" if direction < 0 else "ADJUSTMENT"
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
               VALUES (?, ?, ?, 0, ?, ?, 'PURCHASE_RETURN', ?, ?, ?)""",
            (prod["id"], ctype, delta, new_stock, prod["reserved_qty"], voucher_number, f"{note_prefix} {voucher_number}", now),
        )


def handle_public_get(handler, conn: sqlite3.Connection, path: str) -> bool:
    if path.startswith("/api/public/purchase-vouchers/"):
        token = path.split("/")[-1]
        v = row_to_dict(conn.execute("SELECT * FROM purchase_vouchers WHERE public_token = ?", (token,)).fetchone())
        if not v:
            handler.send_json({"error": "Voucher not found"}, 404)
            return True
        v["items"] = rows_to_list(
            conn.execute("SELECT * FROM purchase_voucher_items WHERE voucher_id = ? ORDER BY id", (v["id"],)).fetchall()
        )
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        settings.pop("gemini_api_key", None)
        handler.send_json({"voucher": v, "business": settings})
        return True
    return False


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/purchase-vouchers":
        if not authorize(handler, user, "purchases", "reports"):
            return True
        vtype = (qs.get("type", [""])[0] or "").strip().upper()
        if vtype in ("PURCHASE_RETURN", "DEBIT_NOTE", "PURCHASE_ORDER"):
            rows = rows_to_list(conn.execute("SELECT * FROM purchase_vouchers WHERE voucher_type = ? ORDER BY voucher_date DESC, id DESC", (vtype,)).fetchall())
        else:
            rows = rows_to_list(conn.execute("SELECT * FROM purchase_vouchers ORDER BY voucher_date DESC, id DESC").fetchall())
        items_map: dict[int, list[dict]] = defaultdict(list)
        for it in conn.execute("SELECT * FROM purchase_voucher_items ORDER BY id").fetchall():
            d = dict(it)
            items_map[d["voucher_id"]].append(d)
        for r in rows:
            r["items"] = items_map.get(r["id"], [])
        handler.send_json({"vouchers": rows})
        return True

    matched = _match_route(path)
    if not matched:
        return False
    _, vtype, _, _, tail = matched
    if not authorize(handler, user, "purchases", "reports"):
        return True
    if len(tail) == 0:
        rows = rows_to_list(conn.execute("SELECT * FROM purchase_vouchers WHERE voucher_type = ? ORDER BY voucher_date DESC, id DESC", (vtype,)).fetchall())
        items_map: dict[int, list[dict]] = defaultdict(list)
        for it in conn.execute("SELECT * FROM purchase_voucher_items ORDER BY id").fetchall():
            d = dict(it)
            items_map[d["voucher_id"]].append(d)
        for r in rows:
            r["items"] = items_map.get(r["id"], [])
        handler.send_json({"vouchers": rows})
        return True
    return False


def _save_purchase_voucher(conn: sqlite3.Connection, vtype: str, seq_key: str, prefix: str, body: dict, vid: int | None = None) -> dict:
    sname = (body.get("supplier_name") or "").strip()
    if not sname:
        raise ValueError("Supplier name is required")
    items = body.get("items") or []
    if not items:
        raise ValueError("Please add at least one item")

    b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
    s_state = body.get("supplier_state") or b_state
    interstate = s_state.strip().lower() != b_state.strip().lower()

    resolved_items = []
    for it in items:
        qty = int(it.get("qty") or 0)
        if qty <= 0:
            raise ValueError("Item quantity must be positive")
        pid = it.get("product_id") or None
        if pid is not None and str(pid).strip() == "":
            pid = None
        if pid is not None:
            pid = int(pid)
        sku = it.get("sku") or ""
        iname = (it.get("item_name") or "").strip()
        hsn = it.get("hsn_code") or ""
        unit = it.get("unit") or "Unit"
        if pid:
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            if prod:
                sku = sku or prod["sku"]
                iname = iname or prod["name"]
                hsn = hsn or prod["hsn_code"]
                unit = unit or prod["unit"]
        if not iname:
            raise ValueError("Item name is required")
        resolved_items.append({
            "product_id": pid,
            "sku": sku,
            "item_name": iname,
            "hsn_code": hsn,
            "unit": unit,
            "qty": qty,
            "unit_price": float(it.get("unit_price") or 0),
            "gst_rate": float(it.get("gst_rate") or 0),
            "discount_pct": float(it.get("discount_pct") or 0),
            "discount_amount": float(it.get("discount_amount") or 0),
        })

    totals = compute_voucher_totals(body, resolved_items, interstate)
    vdate = (body.get("voucher_date") or today_str()).strip()
    val_days = int(body.get("validity_days") if body.get("validity_days") is not None else (30 if vtype == "PURCHASE_ORDER" else 0))
    valid_until = (body.get("valid_until") or "").strip()
    if not valid_until and vtype == "PURCHASE_ORDER" and val_days > 0:
        try:
            valid_until = (datetime.strptime(vdate, "%Y-%m-%d") + timedelta(days=val_days)).strftime("%Y-%m-%d")
        except ValueError:
            valid_until = ""

    linked_id = body.get("linked_purchase_id") or None
    linked_no = (body.get("linked_purchase_number") or "").strip()
    if linked_id:
        linked_id = int(linked_id)
        pi = conn.execute("SELECT purchase_number FROM purchase_invoices WHERE id = ?", (linked_id,)).fetchone()
        if pi and not linked_no:
            linked_no = pi["purchase_number"]

    amt_rec = min(totals["grand"], max(0.0, round(float(body.get("amount_received") or 0), 2))) if vtype in ("PURCHASE_RETURN", "DEBIT_NOTE") else 0.0
    if vid is None:
        vnum = next_serial(conn, seq_key, prefix)
        pub_tok = secrets.token_urlsafe(12)
        cur = conn.execute(
            """INSERT INTO purchase_vouchers(
                   voucher_type, voucher_number, voucher_date, valid_until, validity_days, supplier_id, supplier_name,
                   supplier_phone, supplier_address, supplier_gstin, supplier_state, linked_purchase_id,
                   linked_purchase_number, subtotal, gst_total, cgst_total, sgst_total, igst_total, discount_mode,
                   discount_amount, additional_charges, additional_charge_label, additional_charge_gst_rate,
                   round_off, grand_total, amount_received, payment_mode, status, public_token, notes, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)""",
            (
                vtype, vnum, vdate, valid_until, val_days, body.get("supplier_id") or None, sname,
                body.get("supplier_phone") or "", body.get("supplier_address") or "",
                body.get("supplier_gstin") or "", s_state, linked_id, linked_no,
                totals["subtotal"], totals["gst_total"], totals["cgst"], totals["sgst"], totals["igst"],
                totals["discount_mode"], totals["discount_amount"], totals["additional"],
                (body.get("additional_charge_label") or "").strip(), totals["addl_gst_rate"],
                totals["round_off"], totals["grand"], amt_rec,
                (body.get("payment_mode") or "Bank Transfer").strip(), pub_tok, body.get("notes") or "", now_iso(),
            ),
        )
        vid = cur.lastrowid
        if vtype == "PURCHASE_RETURN":
            _apply_stock_for_purchase_return(conn, vnum, totals["parsed_items"], -1, "Purchase return")
    else:
        existing = conn.execute("SELECT * FROM purchase_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone()
        if not existing:
            raise ValueError("Voucher not found")
        vnum = existing["voucher_number"]
        pub_tok = existing["public_token"]
        old_items = rows_to_list(conn.execute("SELECT * FROM purchase_voucher_items WHERE voucher_id = ?", (vid,)).fetchall())
        if vtype == "PURCHASE_RETURN":
            _apply_stock_for_purchase_return(conn, vnum, old_items, 1, "Revert before editing")
            _apply_stock_for_purchase_return(conn, vnum, totals["parsed_items"], -1, "Edited purchase return")
        conn.execute(
            """UPDATE purchase_vouchers SET
                   voucher_date=?, valid_until=?, validity_days=?, supplier_id=?, supplier_name=?, supplier_phone=?,
                   supplier_address=?, supplier_gstin=?, supplier_state=?, linked_purchase_id=?, linked_purchase_number=?,
                   subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, discount_mode=?, discount_amount=?,
                   additional_charges=?, additional_charge_label=?, additional_charge_gst_rate=?, round_off=?, grand_total=?,
                   amount_received=?, payment_mode=?, notes=?
               WHERE id=?""",
            (
                vdate, valid_until, val_days, body.get("supplier_id") or None, sname, body.get("supplier_phone") or "",
                body.get("supplier_address") or "", body.get("supplier_gstin") or "", s_state, linked_id, linked_no,
                totals["subtotal"], totals["gst_total"], totals["cgst"], totals["sgst"], totals["igst"],
                totals["discount_mode"], totals["discount_amount"], totals["additional"],
                (body.get("additional_charge_label") or "").strip(), totals["addl_gst_rate"], totals["round_off"],
                totals["grand"], amt_rec, (body.get("payment_mode") or "Bank Transfer").strip(), body.get("notes") or "", vid,
            ),
        )
        conn.execute("DELETE FROM purchase_voucher_items WHERE voucher_id = ?", (vid,))

    conn.executemany(
        """INSERT INTO purchase_voucher_items(voucher_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        [(vid, it["product_id"], it["sku"], it["item_name"], it["hsn_code"], it["unit"], it["qty"], it["unit_price"], it["discount_pct"], it["discount_amount"], it["gst_rate"], it["gst_amount"], it["line_total"]) for it in totals["parsed_items"]],
    )
    return {"id": vid, "voucher_number": vnum, "public_token": pub_tok, "grand_total": totals["grand"]}


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    matched = _match_route(path)
    if not matched:
        return False
    _, vtype, seq_key, prefix, tail = matched
    if not authorize(handler, user, "purchases"):
        return True
    if len(tail) == 0:
        conn.execute("BEGIN IMMEDIATE")
        try:
            res = _save_purchase_voucher(conn, vtype, seq_key, prefix, body)
            conn.execute("COMMIT")
            handler.send_json(res, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if len(tail) == 2 and tail[0].isdigit() and tail[1] == "convert":
        if vtype != "PURCHASE_ORDER":
            handler.send_json({"error": "Only Purchase Orders can convert to Purchase Invoices"}, 400)
            return True
        vid = int(tail[0])
        conn.execute("BEGIN IMMEDIATE")
        try:
            v = row_to_dict(conn.execute("SELECT * FROM purchase_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone())
            if not v:
                raise ValueError("Purchase Order not found")
            if v["status"] == "CONVERTED":
                raise ValueError("Purchase Order already converted")
            vitems = rows_to_list(conn.execute("SELECT * FROM purchase_voucher_items WHERE voucher_id = ? ORDER BY id", (vid,)).fetchall())
            pid, pnum = create_purchase_in_tx(
                conn,
                {
                    "supplier_id": v["supplier_id"],
                    "supplier_name": v["supplier_name"],
                    "supplier_phone": v["supplier_phone"],
                    "supplier_gstin": v["supplier_gstin"],
                    "supplier_state": v["supplier_state"],
                    "supplier_address": v["supplier_address"],
                    "purchase_date": today_str(),
                    "discount_mode": v["discount_mode"],
                    "discount_amount": v["discount_amount"],
                    "additional_charges": v["additional_charges"],
                    "additional_charge_gst_rate": v["additional_charge_gst_rate"],
                    "round_off": v["round_off"],
                    "notes": v["notes"] or f"Converted from Purchase Order {v['voucher_number']}",
                    "items": vitems,
                },
            )
            conn.execute("UPDATE purchase_vouchers SET status = 'CONVERTED', converted_purchase_id = ? WHERE id = ?", (pid, vid))
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "purchase_id": pid, "purchase_number": pnum})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if len(tail) == 2 and tail[0].isdigit() and tail[1] == "status":
        vid = int(tail[0])
        st = (body.get("status") or "").strip().upper()
        if st not in ("OPEN", "CLOSED"):
            handler.send_json({"error": "Invalid status"}, 400)
            return True
        conn.execute("UPDATE purchase_vouchers SET status = ? WHERE id = ? AND voucher_type = ?", (st, vid, vtype))
        handler.send_json({"ok": True, "status": st})
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    matched = _match_route(path)
    if not matched or len(matched[4]) != 1 or not matched[4][0].isdigit():
        return False
    _, vtype, seq_key, prefix, tail = matched
    if not authorize(handler, user, "purchases"):
        return True
    vid = int(tail[0])
    conn.execute("BEGIN IMMEDIATE")
    try:
        res = _save_purchase_voucher(conn, vtype, seq_key, prefix, body, vid=vid)
        conn.execute("COMMIT")
        handler.send_json({"ok": True, **res})
    except ValueError as ve:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        handler.send_json({"error": str(ve)}, 400)
    return True


def handle_delete(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    matched = _match_route(path)
    if not matched or len(matched[4]) != 1 or not matched[4][0].isdigit():
        return False
    _, vtype, _, _, tail = matched
    if not authorize(handler, user, "purchases"):
        return True
    vid = int(tail[0])
    conn.execute("BEGIN IMMEDIATE")
    try:
        v = conn.execute("SELECT * FROM purchase_vouchers WHERE id = ? AND voucher_type = ?", (vid, vtype)).fetchone()
        if not v:
            handler.send_json({"error": "Voucher not found"}, 404)
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            return True
        if vtype == "PURCHASE_RETURN":
            old_items = rows_to_list(conn.execute("SELECT * FROM purchase_voucher_items WHERE voucher_id = ?", (vid,)).fetchall())
            _apply_stock_for_purchase_return(conn, v["voucher_number"], old_items, 1, "Deleted purchase return")
        conn.execute("DELETE FROM purchase_vouchers WHERE id = ?", (vid,))
        conn.execute("COMMIT")
        handler.send_json({"ok": True})
    except ValueError as ve:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        handler.send_json({"error": str(ve)}, 400)
    return True
