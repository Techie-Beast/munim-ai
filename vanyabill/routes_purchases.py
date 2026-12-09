"""Purchase invoices, supplier payment out, and categorized expenses API handlers."""

from __future__ import annotations

import sqlite3

from vanyabill.db import next_serial, now_iso, rows_to_list, today_str


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path == "/api/purchases":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        rows = conn.execute("SELECT * FROM purchase_invoices ORDER BY purchase_date DESC, id DESC").fetchall()
        purchases = rows_to_list(rows)
        for p in purchases:
            p["items"] = rows_to_list(conn.execute("SELECT * FROM purchase_items WHERE purchase_id = ?", (p["id"],)).fetchall())
        handler.send_json({"purchases": purchases})
        return True

    if path == "/api/payments-out":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        rows = conn.execute(
            """SELECT po.*, pi.purchase_number
               FROM payments_out po
               LEFT JOIN purchase_invoices pi ON pi.id = po.purchase_id
               ORDER BY po.payment_date DESC, po.id DESC"""
        ).fetchall()
        handler.send_json({"payments_out": rows_to_list(rows)})
        return True

    if path == "/api/expenses":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        rows = conn.execute("SELECT * FROM expenses ORDER BY expense_date DESC, id DESC").fetchall()
        handler.send_json({"expenses": rows_to_list(rows)})
        return True

    return False


def _parse_purchase_payload(conn: sqlite3.Connection, body: dict):
    supplier_name = (body.get("supplier_name") or "").strip()
    if not supplier_name:
        raise ValueError("Supplier name is required")
    items = body.get("items") or []
    if not items:
        raise ValueError("Purchase invoice must contain at least one item")

    b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
    s_state = body.get("supplier_state") or b_state
    interstate = s_state.strip().lower() != b_state.strip().lower()

    subtotal = 0.0
    gst_total = 0.0
    parsed_items = []
    for it in items:
        qty = int(it.get("qty") or 0)
        if qty <= 0:
            raise ValueError("Item quantity must be positive")
        pid = it.get("product_id") or None
        if pid is not None and str(pid).strip() == "":
            pid = None
        if pid is not None:
            pid = int(pid)
        u_price = float(it.get("unit_price") or 0)
        gst_r = float(it.get("gst_rate") or 0)
        sku = it.get("sku") or ""
        iname = (it.get("item_name") or "").strip()
        hsn = it.get("hsn_code") or ""
        unit = it.get("unit") or "Unit"
        if pid:
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            if not prod:
                raise ValueError(f"Product {pid} not found")
            sku = prod["sku"]
            iname = iname or prod["name"]
            hsn = hsn or prod["hsn_code"]
            unit = unit or prod["unit"]
        if not iname:
            raise ValueError("Item name is required for every row")
        line_sub = round(qty * u_price, 2)
        line_gst = round(line_sub * (gst_r / 100.0), 2)
        subtotal += line_sub
        gst_total += line_gst
        parsed_items.append((pid, sku, iname, hsn, unit, qty, u_price, gst_r, line_gst, round(line_sub + line_gst, 2)))

    deliv = float(body.get("delivery_cost") or 0)
    other = float(body.get("other_charges") or 0)
    discount = float(body.get("discount_amount") or 0)
    igst = round(gst_total, 2) if interstate else 0.0
    cgst = round(gst_total / 2.0, 2) if not interstate else 0.0
    sgst = round(gst_total - cgst, 2) if not interstate else 0.0
    grand = round(max(0.0, subtotal + gst_total + deliv + other - discount), 2)
    amount_paid = float(body.get("amount_paid") or 0)
    if (body.get("payment_status") or "").upper() == "PAID" and amount_paid <= 0:
        amount_paid = grand
    amount_paid = min(grand, max(0.0, amount_paid))
    p_stat = "PAID" if amount_paid >= grand and grand > 0 else ("PARTIAL" if amount_paid > 0 else "UNPAID")
    return {
        "supplier_id": body.get("supplier_id") or None,
        "supplier_name": supplier_name,
        "supplier_phone": body.get("supplier_phone") or "",
        "supplier_gstin": body.get("supplier_gstin") or "",
        "supplier_state": s_state,
        "supplier_address": body.get("supplier_address") or "",
        "supplier_invoice_no": body.get("supplier_invoice_no") or "",
        "purchase_date": body.get("purchase_date") or today_str(),
        "due_date": body.get("due_date") or "",
        "subtotal": round(subtotal, 2),
        "gst_total": round(gst_total, 2),
        "cgst": cgst,
        "sgst": sgst,
        "igst": igst,
        "delivery_cost": round(deliv, 2),
        "other_charges": round(other, 2),
        "discount_amount": round(discount, 2),
        "grand_total": grand,
        "payment_status": p_stat,
        "amount_paid": round(amount_paid, 2),
        "payment_mode": body.get("payment_mode") or "Bank Transfer",
        "notes": body.get("notes") or "",
        "parsed_items": parsed_items,
    }


def handle_post(handler, conn: sqlite3.Connection, path: str, body: dict) -> bool:
    if path == "/api/purchases":
        conn.execute("BEGIN IMMEDIATE")
        try:
            data = _parse_purchase_payload(conn, body)
            pnum = next_serial(conn, "purchase_seq", "PI")
            now = now_iso()
            cur = conn.execute(
                """INSERT INTO purchase_invoices(purchase_number, supplier_invoice_no, supplier_id, supplier_name, supplier_phone, supplier_gstin, supplier_state, supplier_address, purchase_date, due_date, subtotal, gst_total, cgst_total, sgst_total, igst_total, delivery_cost, other_charges, discount_amount, grand_total, payment_status, amount_paid, payment_mode, notes, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    pnum,
                    data["supplier_invoice_no"],
                    data["supplier_id"],
                    data["supplier_name"],
                    data["supplier_phone"],
                    data["supplier_gstin"],
                    data["supplier_state"],
                    data["supplier_address"],
                    data["purchase_date"],
                    data["due_date"],
                    data["subtotal"],
                    data["gst_total"],
                    data["cgst"],
                    data["sgst"],
                    data["igst"],
                    data["delivery_cost"],
                    data["other_charges"],
                    data["discount_amount"],
                    data["grand_total"],
                    data["payment_status"],
                    data["amount_paid"],
                    data["payment_mode"],
                    data["notes"],
                    now,
                ),
            )
            pid_row = cur.lastrowid
            for pid, sku, iname, hsn, unit, qty, up, gr, lg, lt in data["parsed_items"]:
                conn.execute(
                    """INSERT INTO purchase_items(purchase_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, gst_rate, gst_amount, line_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (pid_row, pid, sku, iname, hsn, unit, qty, up, gr, lg, lt),
                )
                if pid:
                    prod = conn.execute("SELECT stock_qty, reserved_qty FROM products WHERE id = ?", (pid,)).fetchone()
                    new_stock = int(prod["stock_qty"]) + qty
                    conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, pid))
                    conn.execute(
                        """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                           VALUES (?, 'PURCHASE', ?, 0, ?, ?, 'PURCHASE', ?, ?, ?)""",
                        (pid, qty, new_stock, prod["reserved_qty"], pnum, f"Purchase {pnum} from {data['supplier_name']}", now),
                    )
            if data["amount_paid"] > 0:
                pay_num = next_serial(conn, "payout_seq", "POUT")
                conn.execute(
                    """INSERT INTO payments_out(payment_number, supplier_id, supplier_name, purchase_id, payment_date, amount, discount_amount, payment_mode, reference_no, notes, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)""",
                    (pay_num, data["supplier_id"], data["supplier_name"], pid_row, data["purchase_date"], data["amount_paid"], data["payment_mode"], data["supplier_invoice_no"], f"Initial payment on {pnum}", now),
                )
            conn.execute("COMMIT")
            handler.send_json({"id": pid_row, "purchase_number": pnum}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path == "/api/payments-out":
        supplier_name = (body.get("supplier_name") or "").strip()
        amount = float(body.get("amount") or 0)
        discount = float(body.get("discount_amount") or 0)
        if not supplier_name or amount <= 0:
            handler.send_json({"error": "Supplier name and positive payment amount are required"}, 400)
            return True
        purchase_id = body.get("purchase_id") or None
        if purchase_id is not None and str(purchase_id).strip() == "":
            purchase_id = None
        conn.execute("BEGIN IMMEDIATE")
        try:
            pay_num = next_serial(conn, "payout_seq", "POUT")
            now = now_iso()
            if purchase_id is not None:
                purchase_id = int(purchase_id)
                pi = conn.execute("SELECT * FROM purchase_invoices WHERE id = ?", (purchase_id,)).fetchone()
                if not pi:
                    raise ValueError("Linked purchase invoice not found")
                new_paid = min(float(pi["grand_total"]), round(float(pi["amount_paid"] or 0) + amount + discount, 2))
                new_status = "PAID" if new_paid >= float(pi["grand_total"]) else ("PARTIAL" if new_paid > 0 else "UNPAID")
                conn.execute(
                    "UPDATE purchase_invoices SET amount_paid = ?, payment_status = ?, payment_mode = ? WHERE id = ?",
                    (new_paid, new_status, body.get("payment_mode") or pi["payment_mode"] or "Bank Transfer", purchase_id),
                )
                supplier_name = pi["supplier_name"]
            cur = conn.execute(
                """INSERT INTO payments_out(payment_number, supplier_id, supplier_name, purchase_id, payment_date, amount, discount_amount, payment_mode, reference_no, notes, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    pay_num,
                    body.get("supplier_id") or None,
                    supplier_name,
                    purchase_id,
                    body.get("payment_date") or today_str(),
                    round(amount, 2),
                    round(discount, 2),
                    body.get("payment_mode") or "Bank Transfer",
                    body.get("reference_no") or "",
                    body.get("notes") or "",
                    now,
                ),
            )
            conn.execute("COMMIT")
            handler.send_json({"id": cur.lastrowid, "payment_number": pay_num}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path == "/api/expenses":
        category = (body.get("category") or "General").strip()
        with_gst = bool(body.get("with_gst"))
        gst_rate = float(body.get("gst_rate") or 0) if with_gst else 0.0
        subtotal = float(body.get("subtotal") or 0)
        total_req = float(body.get("total_amount") or 0)
        if subtotal <= 0 and total_req > 0:
            subtotal = round(total_req / (1 + gst_rate / 100.0), 2) if with_gst and gst_rate > 0 else round(total_req, 2)
        if subtotal <= 0:
            handler.send_json({"error": "Expense amount must be positive"}, 400)
            return True
        gst_amount = round(subtotal * gst_rate / 100.0, 2) if with_gst else 0.0
        total_amount = round(subtotal + gst_amount, 2)
        p_stat = (body.get("payment_status") or "PAID").upper()
        if p_stat not in ("PAID", "UNPAID"):
            p_stat = "PAID"
        conn.execute("BEGIN IMMEDIATE")
        try:
            exp_num = next_serial(conn, "expense_seq", "EXP")
            now = now_iso()
            cur = conn.execute(
                """INSERT INTO expenses(expense_number, expense_date, category, party_name, party_gstin, original_invoice_no, with_gst, subtotal, gst_rate, gst_amount, total_amount, payment_mode, payment_status, notes, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    exp_num,
                    body.get("expense_date") or today_str(),
                    category,
                    (body.get("party_name") or "").strip(),
                    (body.get("party_gstin") or "").strip(),
                    (body.get("original_invoice_no") or "").strip(),
                    1 if with_gst else 0,
                    round(subtotal, 2),
                    gst_rate,
                    gst_amount,
                    total_amount,
                    body.get("payment_mode") or "Cash",
                    p_stat,
                    body.get("notes") or "",
                    now,
                ),
            )
            conn.execute("COMMIT")
            handler.send_json({"id": cur.lastrowid, "expense_number": exp_num, "total_amount": total_amount}, 201)
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, path: str, body: dict) -> bool:
    if path.startswith("/api/purchases/") and path.endswith("/payment"):
        pid_row = int(path.split("/")[3])
        pi = conn.execute("SELECT * FROM purchase_invoices WHERE id = ?", (pid_row,)).fetchone()
        if not pi:
            handler.send_json({"error": "Purchase invoice not found"}, 404)
            return True
        amt_paid = float(body.get("amount_paid") if body.get("amount_paid") is not None else pi["grand_total"])
        amt_paid = min(float(pi["grand_total"]), max(0.0, round(amt_paid, 2)))
        delta = round(amt_paid - float(pi["amount_paid"] or 0), 2)
        status = "PAID" if amt_paid >= float(pi["grand_total"]) else ("PARTIAL" if amt_paid > 0 else "UNPAID")
        mode = body.get("payment_mode") or pi["payment_mode"] or "Bank Transfer"
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute("UPDATE purchase_invoices SET amount_paid = ?, payment_status = ?, payment_mode = ? WHERE id = ?", (amt_paid, status, mode, pid_row))
            if delta > 0:
                pay_num = next_serial(conn, "payout_seq", "POUT")
                conn.execute(
                    """INSERT INTO payments_out(payment_number, supplier_id, supplier_name, purchase_id, payment_date, amount, discount_amount, payment_mode, reference_no, notes, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)""",
                    (pay_num, pi["supplier_id"], pi["supplier_name"], pid_row, today_str(), delta, mode, pi["supplier_invoice_no"], f"Payment on {pi['purchase_number']}", now_iso()),
                )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "payment_status": status, "amount_paid": amt_paid})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    if path.startswith("/api/purchases/") and len(path.strip("/").split("/")) == 3:
        pid_row = int(path.split("/")[3])
        existing = conn.execute("SELECT * FROM purchase_invoices WHERE id = ?", (pid_row,)).fetchone()
        if not existing:
            handler.send_json({"error": "Purchase invoice not found"}, 404)
            return True
        try:
            conn.execute("BEGIN IMMEDIATE")
            now = now_iso()
            old_items = conn.execute("SELECT product_id, qty FROM purchase_items WHERE purchase_id = ?", (pid_row,)).fetchall()
            for old_it in old_items:
                if not old_it["product_id"]:
                    continue
                prod = conn.execute("SELECT * FROM products WHERE id = ?", (old_it["product_id"],)).fetchone()
                if not prod:
                    continue
                new_stock = int(prod["stock_qty"]) - int(old_it["qty"])
                if new_stock < int(prod["reserved_qty"]):
                    raise ValueError(f"Cannot reduce {prod['name']} below reserved qty ({prod['reserved_qty']})")
                conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'PURCHASE_EDIT', ?, 0, ?, ?, 'PURCHASE', ?, ?, ?)""",
                    (prod["id"], -int(old_it["qty"]), new_stock, prod["reserved_qty"], existing["purchase_number"], f"Reverted before editing {existing['purchase_number']}", now),
                )

            data = _parse_purchase_payload(conn, body)
            for pid, sku, iname, hsn, unit, qty, up, gr, lg, lt in data["parsed_items"]:
                if pid:
                    prod = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
                    new_stock = int(prod["stock_qty"]) + qty
                    conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, pid))
                    conn.execute(
                        """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                           VALUES (?, 'PURCHASE_EDIT', ?, 0, ?, ?, 'PURCHASE', ?, ?, ?)""",
                        (pid, qty, new_stock, prod["reserved_qty"], existing["purchase_number"], f"Applied edited purchase {existing['purchase_number']}", now),
                    )
            conn.execute(
                """UPDATE purchase_invoices SET supplier_invoice_no=?, supplier_id=?, supplier_name=?, supplier_phone=?, supplier_gstin=?, supplier_state=?, supplier_address=?, purchase_date=?, due_date=?, subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, delivery_cost=?, other_charges=?, discount_amount=?, grand_total=?, payment_status=?, amount_paid=?, payment_mode=?, notes=? WHERE id=?""",
                (
                    data["supplier_invoice_no"], data["supplier_id"], data["supplier_name"], data["supplier_phone"],
                    data["supplier_gstin"], data["supplier_state"], data["supplier_address"], data["purchase_date"],
                    data["due_date"], data["subtotal"], data["gst_total"], data["cgst"], data["sgst"], data["igst"],
                    data["delivery_cost"], data["other_charges"], data["discount_amount"], data["grand_total"],
                    data["payment_status"], data["amount_paid"], data["payment_mode"], data["notes"], pid_row,
                ),
            )
            conn.execute("DELETE FROM purchase_items WHERE purchase_id = ?", (pid_row,))
            conn.executemany(
                """INSERT INTO purchase_items(purchase_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, gst_rate, gst_amount, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(pid_row, *it) for it in data["parsed_items"]],
            )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "id": pid_row, "purchase_number": existing["purchase_number"]})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    return False


def handle_delete(handler, conn: sqlite3.Connection, path: str) -> bool:
    if path.startswith("/api/expenses/") and len(path.strip("/").split("/")) == 3:
        eid = int(path.split("/")[3])
        conn.execute("DELETE FROM expenses WHERE id = ?", (eid,))
        handler.send_json({"ok": True})
        return True
    return False
