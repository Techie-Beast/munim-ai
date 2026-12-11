"""Purchase invoices, supplier payment out, and categorized expenses API handlers."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta
import sqlite3

from vanyabill.auth import authorize
from vanyabill.db import next_serial, now_iso, rows_to_list, today_str
from vanyabill.routes_sales import compute_voucher_totals


def _recompute_purchase_settlement(conn: sqlite3.Connection, purchase_id: int) -> None:
    pi = conn.execute(
        "SELECT grand_total, amount_paid, settlement_discount FROM purchase_invoices WHERE id = ?",
        (purchase_id,),
    ).fetchone()
    if not pi:
        return
    grand = float(pi["grand_total"] or 0)
    paid = max(0.0, round(float(pi["amount_paid"] or 0), 2))
    disc = max(0.0, round(float(pi["settlement_discount"] or 0), 2))
    settled = paid + disc
    status = "PAID" if (settled >= grand - 0.01 and grand > 0) else ("PARTIAL" if settled > 0 else "UNPAID")
    conn.execute("UPDATE purchase_invoices SET payment_status = ? WHERE id = ?", (status, purchase_id))


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path == "/api/purchases":
        if not authorize(handler, user, "purchases", "reports"):
            return True
        rows = conn.execute("SELECT * FROM purchase_invoices ORDER BY purchase_date DESC, id DESC").fetchall()
        purchases = rows_to_list(rows)
        for p in purchases:
            p["items"] = rows_to_list(conn.execute("SELECT * FROM purchase_items WHERE purchase_id = ?", (p["id"],)).fetchall())
        handler.send_json({"purchases": purchases})
        return True

    if path == "/api/payments-out":
        if not authorize(handler, user, "purchases", "reports"):
            return True
        rows = rows_to_list(
            conn.execute(
                """SELECT po.*, pi.purchase_number
                   FROM payments_out po
                   LEFT JOIN purchase_invoices pi ON pi.id = po.purchase_id
                   ORDER BY po.payment_date DESC, po.id DESC"""
            ).fetchall()
        )
        alloc_map: dict[int, list[dict]] = defaultdict(list)
        for a in conn.execute("SELECT * FROM payment_out_allocations ORDER BY id").fetchall():
            d = dict(a)
            alloc_map[d["payment_out_id"]].append(d)
        for r in rows:
            r["allocations"] = alloc_map.get(r["id"], [])
        handler.send_json({"payments_out": rows})
        return True

    if path == "/api/expenses":
        if not authorize(handler, user, "expenses", "reports"):
            return True
        rows = rows_to_list(conn.execute("SELECT * FROM expenses ORDER BY expense_date DESC, id DESC").fetchall())
        item_map: dict[int, list[dict]] = defaultdict(list)
        for it in conn.execute("SELECT * FROM expense_items ORDER BY id").fetchall():
            d = dict(it)
            item_map[d["expense_id"]].append(d)
        for r in rows:
            r["items"] = item_map.get(r["id"], [])
        handler.send_json({"expenses": rows})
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

    resolved_items = []
    batch_meta: list[tuple[str, str, str]] = []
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
        resolved_items.append({
            "product_id": pid,
            "sku": sku,
            "item_name": iname,
            "hsn_code": hsn,
            "unit": unit,
            "qty": qty,
            "unit_price": u_price,
            "discount_pct": float(it.get("discount_pct") or 0),
            "discount_amount": float(it.get("discount_amount") or 0),
            "gst_rate": gst_r,
        })
        batch_meta.append((
            (it.get("batch_no") or "").strip(),
            (it.get("expiry_date") or "").strip(),
            (it.get("mfg_date") or "").strip(),
        ))

    addl = float(body.get("additional_charges") if body.get("additional_charges") is not None else (body.get("other_charges") or 0))
    calc_body = {
        "discount_mode": body.get("discount_mode") or "AFTER_TAX",
        "discount_amount": body.get("discount_amount") or 0,
        "delivery_cost": body.get("delivery_cost") or 0,
        "label_printing_cost": 0,
        "additional_charges": addl,
        "additional_charge_gst_rate": body.get("additional_charge_gst_rate") or 0,
        "auto_round_off": body.get("auto_round_off"),
        "round_off": body.get("round_off") or 0,
    }
    totals = compute_voucher_totals(calc_body, resolved_items, interstate)
    parsed_items = []
    for idx, parsed in enumerate(totals["parsed_items"]):
        bno, expd, mfgd = batch_meta[idx]
        parsed_items.append((
            parsed["product_id"], parsed["sku"], parsed["item_name"], parsed["hsn_code"], parsed["unit"],
            parsed["qty"], parsed["unit_price"], parsed["discount_pct"], parsed["discount_amount"],
            parsed["gst_rate"], parsed["gst_amount"], parsed["line_total"], bno, expd, mfgd,
        ))

    grand = totals["grand"]
    amount_paid = float(body.get("amount_paid") or 0)
    if (body.get("payment_status") or "").upper() == "PAID" and amount_paid <= 0:
        amount_paid = grand
    amount_paid = min(grand, max(0.0, amount_paid))
    p_stat = "PAID" if amount_paid >= grand and grand > 0 else ("PARTIAL" if amount_paid > 0 else "UNPAID")
    pdate = body.get("purchase_date") or today_str()
    terms = int(body.get("payment_terms_days") if body.get("payment_terms_days") is not None else 30)
    due_date = (body.get("due_date") or "").strip()
    if not due_date and pdate:
        try:
            due_date = (datetime.strptime(pdate, "%Y-%m-%d") + timedelta(days=terms)).strftime("%Y-%m-%d")
        except ValueError:
            due_date = ""
    return {
        "supplier_id": body.get("supplier_id") or None,
        "supplier_name": supplier_name,
        "supplier_phone": body.get("supplier_phone") or "",
        "supplier_gstin": body.get("supplier_gstin") or "",
        "supplier_state": s_state,
        "supplier_address": body.get("supplier_address") or "",
        "supplier_invoice_no": body.get("supplier_invoice_no") or "",
        "purchase_date": pdate,
        "due_date": due_date,
        "payment_terms_days": terms,
        "subtotal": totals["subtotal"],
        "gst_total": totals["gst_total"],
        "cgst": totals["cgst"],
        "sgst": totals["sgst"],
        "igst": totals["igst"],
        "delivery_cost": totals["deliv"],
        "other_charges": totals["additional"],
        "additional_charges": totals["additional"],
        "additional_charge_gst_rate": totals["addl_gst_rate"],
        "discount_mode": totals["discount_mode"],
        "discount_amount": totals["discount_amount"],
        "round_off": totals["round_off"],
        "grand_total": grand,
        "payment_status": p_stat,
        "amount_paid": round(amount_paid, 2),
        "payment_mode": body.get("payment_mode") or "Bank Transfer",
        "notes": body.get("notes") or "",
        "parsed_items": parsed_items,
    }


def create_purchase_in_tx(conn: sqlite3.Connection, body: dict) -> tuple[int, str]:
    data = _parse_purchase_payload(conn, body)
    pnum = next_serial(conn, "purchase_seq", "PI")
    now = now_iso()
    cur = conn.execute(
        """INSERT INTO purchase_invoices(purchase_number, supplier_invoice_no, supplier_id, supplier_name, supplier_phone, supplier_gstin, supplier_state, supplier_address, purchase_date, due_date, payment_terms_days, subtotal, gst_total, cgst_total, sgst_total, igst_total, delivery_cost, other_charges, additional_charges, additional_charge_gst_rate, discount_mode, discount_amount, round_off, grand_total, payment_status, amount_paid, payment_mode, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            pnum, data["supplier_invoice_no"], data["supplier_id"], data["supplier_name"],
            data["supplier_phone"], data["supplier_gstin"], data["supplier_state"], data["supplier_address"],
            data["purchase_date"], data["due_date"], data["payment_terms_days"], data["subtotal"], data["gst_total"],
            data["cgst"], data["sgst"], data["igst"], data["delivery_cost"],
            data["other_charges"], data["additional_charges"], data["additional_charge_gst_rate"],
            data["discount_mode"], data["discount_amount"], data["round_off"], data["grand_total"],
            data["payment_status"], data["amount_paid"], data["payment_mode"], data["notes"], now,
        ),
    )
    pid_row = cur.lastrowid
    for pid, sku, iname, hsn, unit, qty, up, dpct, damt, gr, lg, lt, bno, expd, mfgd in data["parsed_items"]:
        conn.execute(
            """INSERT INTO purchase_items(purchase_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total, batch_no, expiry_date, mfg_date)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (pid_row, pid, sku, iname, hsn, unit, qty, up, dpct, damt, gr, lg, lt, bno, expd, mfgd),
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
        p_cur = conn.execute(
            """INSERT INTO payments_out(payment_number, supplier_id, supplier_name, purchase_id, payment_date, amount, discount_amount, payment_mode, reference_no, notes, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)""",
            (pay_num, data["supplier_id"], data["supplier_name"], pid_row, data["purchase_date"], data["amount_paid"], data["payment_mode"], data["supplier_invoice_no"], f"Initial payment on {pnum}", now),
        )
        conn.execute(
            """INSERT INTO payment_out_allocations(payment_out_id, purchase_id, purchase_number, amount_applied, discount_applied, created_at)
               VALUES (?, ?, ?, ?, 0, ?)""",
            (p_cur.lastrowid, pid_row, pnum, data["amount_paid"], now),
        )
    return pid_row, pnum


def _parse_expense_payload(conn: sqlite3.Connection, body: dict) -> dict:
    category = (body.get("category") or "General").strip()
    with_gst = bool(body.get("with_gst"))
    pos = (body.get("place_of_supply") or body.get("state") or "Haryana").strip()
    itc_default = (body.get("itc_eligibility") or "ELIGIBLE").strip().upper()
    if itc_default not in ("ELIGIBLE", "INELIGIBLE", "INELIGIBLE_OTHERS"):
        itc_default = "ELIGIBLE"
    raw_items = body.get("items") or []
    parsed_items = []
    if raw_items:
        resolved = []
        item_itc: list[tuple[str, str]] = []
        for it in raw_items:
            iname = (it.get("item_name") or "").strip()
            if not iname:
                raise ValueError("Expense item name is required")
            qty = max(1, int(float(it.get("qty") or 1)))
            uprice = max(0.0, float(it.get("unit_price") or 0))
            gst_r = float(it.get("gst_rate") or 0) if with_gst else 0.0
            resolved.append({
                "product_id": None,
                "sku": "",
                "item_name": iname,
                "hsn_code": (it.get("hsn_code") or "").strip(),
                "unit": (it.get("unit") or "Unit").strip(),
                "qty": qty,
                "unit_price": uprice,
                "discount_pct": float(it.get("discount_pct") or 0),
                "discount_amount": float(it.get("discount_amount") or 0),
                "gst_rate": gst_r,
            })
            itype = (it.get("item_type") or "PRODUCT").upper()
            itc = (it.get("itc_eligibility") or itc_default).upper()
            item_itc.append((itype if itype in ("PRODUCT", "SERVICE") else "PRODUCT", itc if itc in ("ELIGIBLE", "INELIGIBLE", "INELIGIBLE_OTHERS") else "ELIGIBLE"))
        totals = compute_voucher_totals(body, resolved, False)
        subtotal = totals["subtotal"]
        gst_amount = totals["gst_total"]
        discount_amount = totals["discount_amount"]
        additional_charges = totals["additional"]
        total_amount = totals["grand"]
        gst_rate = round((gst_amount / subtotal) * 100.0, 2) if (with_gst and subtotal > 0) else 0.0
        for idx, p in enumerate(totals["parsed_items"]):
            itype, itc = item_itc[idx]
            parsed_items.append((p["item_name"], itype, p["hsn_code"], p["unit"], p["qty"], p["unit_price"], p["discount_pct"], p["discount_amount"], p["gst_rate"], p["gst_amount"], itc, p["line_total"]))
    else:
        gst_rate = float(body.get("gst_rate") or 0) if with_gst else 0.0
        subtotal = float(body.get("subtotal") or 0)
        total_req = float(body.get("total_amount") or 0)
        if subtotal <= 0 and total_req > 0:
            subtotal = round(total_req / (1 + gst_rate / 100.0), 2) if with_gst and gst_rate > 0 else round(total_req, 2)
        if subtotal <= 0:
            raise ValueError("Expense amount must be positive")
        discount_amount = round(float(body.get("discount_amount") or 0), 2)
        additional_charges = round(float(body.get("additional_charges") or 0), 2)
        gst_amount = round(subtotal * gst_rate / 100.0, 2) if with_gst else 0.0
        total_amount = round(max(0.0, subtotal + gst_amount + additional_charges - discount_amount), 2)
    p_stat = (body.get("payment_status") or "PAID").upper()
    if p_stat not in ("PAID", "UNPAID"):
        p_stat = "PAID"
    return {
        "expense_date": body.get("expense_date") or today_str(),
        "category": category,
        "party_name": (body.get("party_name") or "").strip(),
        "party_gstin": (body.get("party_gstin") or "").strip(),
        "original_invoice_no": (body.get("original_invoice_no") or "").strip(),
        "place_of_supply": pos,
        "with_gst": 1 if with_gst else 0,
        "subtotal": round(subtotal, 2),
        "gst_rate": gst_rate,
        "gst_amount": gst_amount,
        "discount_amount": discount_amount,
        "additional_charges": additional_charges,
        "itc_eligibility": itc_default,
        "total_amount": total_amount,
        "payment_mode": body.get("payment_mode") or "Cash",
        "payment_status": p_stat,
        "notes": body.get("notes") or "",
        "parsed_items": parsed_items,
    }


def create_expense_in_tx(conn: sqlite3.Connection, body: dict) -> tuple[int, str, float]:
    d = _parse_expense_payload(conn, body)
    exp_num = next_serial(conn, "expense_seq", "EXP")
    now = now_iso()
    cur = conn.execute(
        """INSERT INTO expenses(expense_number, expense_date, category, party_name, party_gstin, original_invoice_no, place_of_supply, with_gst, subtotal, gst_rate, gst_amount, discount_amount, additional_charges, itc_eligibility, total_amount, payment_mode, payment_status, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            exp_num, d["expense_date"], d["category"], d["party_name"], d["party_gstin"],
            d["original_invoice_no"], d["place_of_supply"], d["with_gst"], d["subtotal"], d["gst_rate"],
            d["gst_amount"], d["discount_amount"], d["additional_charges"], d["itc_eligibility"],
            d["total_amount"], d["payment_mode"], d["payment_status"], d["notes"], now,
        ),
    )
    eid = cur.lastrowid
    if d["parsed_items"]:
        conn.executemany(
            """INSERT INTO expense_items(expense_id, item_name, item_type, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, itc_eligibility, line_total)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            [(eid, *row) for row in d["parsed_items"]],
        )
    return eid, exp_num, d["total_amount"]


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/purchases":
        if not authorize(handler, user, "purchases"):
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            pid_row, pnum = create_purchase_in_tx(conn, body)
            conn.execute("COMMIT")
            handler.send_json({"id": pid_row, "purchase_number": pnum}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path == "/api/payments-out":
        if not authorize(handler, user, "purchases"):
            return True
        supplier_name = (body.get("supplier_name") or "").strip()
        amount = round(max(0.0, float(body.get("amount") or 0)), 2)
        discount = round(max(0.0, float(body.get("discount_amount") or 0)), 2)
        allocs = body.get("allocations") or []
        purchase_id = body.get("purchase_id") or None
        if purchase_id is not None and str(purchase_id).strip() == "":
            purchase_id = None
        if not supplier_name or (amount <= 0 and not allocs):
            handler.send_json({"error": "Supplier name and positive payment amount or allocations are required"}, 400)
            return True
        if purchase_id is not None and not allocs:
            allocs = [{"purchase_id": int(purchase_id), "amount_applied": amount, "discount_applied": discount}]
        conn.execute("BEGIN IMMEDIATE")
        try:
            pay_num = next_serial(conn, "payout_seq", "POUT")
            now = now_iso()
            mode = (body.get("payment_mode") or "Bank Transfer").strip() or "Bank Transfer"
            parsed_allocs = []
            sum_amt = 0.0
            sum_disc = 0.0
            for a in allocs:
                pid_row = int(a["purchase_id"])
                app_amt = round(max(0.0, float(a.get("amount_applied") or 0)), 2)
                app_disc = round(max(0.0, float(a.get("discount_applied") or 0)), 2)
                if app_amt <= 0 and app_disc <= 0:
                    continue
                pi = conn.execute("SELECT * FROM purchase_invoices WHERE id = ?", (pid_row,)).fetchone()
                if not pi:
                    raise ValueError("Linked purchase invoice not found")
                pending = max(0.0, float(pi["grand_total"] or 0) - float(pi["amount_paid"] or 0) - float(pi["settlement_discount"] or 0))
                if app_amt + app_disc > pending + 0.05:
                    raise ValueError(f"Settlement exceeds pending balance for {pi['purchase_number']}")
                conn.execute(
                    "UPDATE purchase_invoices SET amount_paid = amount_paid + ?, settlement_discount = COALESCE(settlement_discount, 0) + ?, payment_mode = ? WHERE id = ?",
                    (app_amt, app_disc, mode, pid_row),
                )
                _recompute_purchase_settlement(conn, pid_row)
                supplier_name = pi["supplier_name"]
                parsed_allocs.append((pid_row, pi["purchase_number"], app_amt, app_disc))
                sum_amt += app_amt
                sum_disc += app_disc
            eff_amt = amount if amount > 0 else round(sum_amt, 2)
            eff_disc = discount if discount > 0 else round(sum_disc, 2)
            first_pid = int(purchase_id) if purchase_id is not None else (parsed_allocs[0][0] if len(parsed_allocs) == 1 else None)
            cur = conn.execute(
                """INSERT INTO payments_out(payment_number, supplier_id, supplier_name, purchase_id, payment_date, amount, discount_amount, payment_mode, reference_no, notes, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    pay_num, body.get("supplier_id") or None, supplier_name, first_pid,
                    body.get("payment_date") or today_str(), round(eff_amt, 2), round(eff_disc, 2),
                    mode, body.get("reference_no") or "", body.get("notes") or "", now,
                ),
            )
            pout_id = cur.lastrowid
            for pid_row, pnum, app_amt, app_disc in parsed_allocs:
                conn.execute(
                    """INSERT INTO payment_out_allocations(payment_out_id, purchase_id, purchase_number, amount_applied, discount_applied, created_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (pout_id, pid_row, pnum, app_amt, app_disc, now),
                )
            conn.execute("COMMIT")
            handler.send_json({"id": pout_id, "payment_number": pay_num}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path == "/api/expenses":
        if not authorize(handler, user, "expenses"):
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            eid, exp_num, total_amount = create_expense_in_tx(conn, body)
            conn.execute("COMMIT")
            handler.send_json({"id": eid, "expense_number": exp_num, "total_amount": total_amount}, 201)
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path.startswith("/api/purchases/") and path.endswith("/payment"):
        if not authorize(handler, user, "purchases"):
            return True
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
        if not authorize(handler, user, "purchases"):
            return True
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
            for pid, sku, iname, hsn, unit, qty, up, dpct, damt, gr, lg, lt, bno, expd, mfgd in data["parsed_items"]:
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
                """UPDATE purchase_invoices SET supplier_invoice_no=?, supplier_id=?, supplier_name=?, supplier_phone=?, supplier_gstin=?, supplier_state=?, supplier_address=?, purchase_date=?, due_date=?, payment_terms_days=?, subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, delivery_cost=?, other_charges=?, additional_charges=?, additional_charge_gst_rate=?, discount_mode=?, discount_amount=?, round_off=?, grand_total=?, payment_status=?, amount_paid=?, payment_mode=?, notes=? WHERE id=?""",
                (
                    data["supplier_invoice_no"], data["supplier_id"], data["supplier_name"], data["supplier_phone"],
                    data["supplier_gstin"], data["supplier_state"], data["supplier_address"], data["purchase_date"],
                    data["due_date"], data["payment_terms_days"], data["subtotal"], data["gst_total"], data["cgst"], data["sgst"], data["igst"],
                    data["delivery_cost"], data["other_charges"], data["additional_charges"], data["additional_charge_gst_rate"],
                    data["discount_mode"], data["discount_amount"], data["round_off"], data["grand_total"],
                    data["payment_status"], data["amount_paid"], data["payment_mode"], data["notes"], pid_row,
                ),
            )
            conn.execute("DELETE FROM purchase_items WHERE purchase_id = ?", (pid_row,))
            conn.executemany(
                """INSERT INTO purchase_items(purchase_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total, batch_no, expiry_date, mfg_date)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(pid_row, *it) for it in data["parsed_items"]],
            )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "id": pid_row, "purchase_number": existing["purchase_number"]})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path.startswith("/api/expenses/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "expenses"):
            return True
        eid = int(path.split("/")[3])
        if not conn.execute("SELECT 1 FROM expenses WHERE id = ?", (eid,)).fetchone():
            handler.send_json({"error": "Expense not found"}, 404)
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            d = _parse_expense_payload(conn, body)
            conn.execute(
                """UPDATE expenses SET expense_date=?, category=?, party_name=?, party_gstin=?, original_invoice_no=?, place_of_supply=?, with_gst=?, subtotal=?, gst_rate=?, gst_amount=?, discount_amount=?, additional_charges=?, itc_eligibility=?, total_amount=?, payment_mode=?, payment_status=?, notes=? WHERE id=?""",
                (
                    d["expense_date"], d["category"], d["party_name"], d["party_gstin"],
                    d["original_invoice_no"], d["place_of_supply"], d["with_gst"], d["subtotal"], d["gst_rate"],
                    d["gst_amount"], d["discount_amount"], d["additional_charges"], d["itc_eligibility"],
                    d["total_amount"], d["payment_mode"], d["payment_status"], d["notes"], eid,
                ),
            )
            conn.execute("DELETE FROM expense_items WHERE expense_id = ?", (eid,))
            if d["parsed_items"]:
                conn.executemany(
                    """INSERT INTO expense_items(expense_id, item_name, item_type, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, itc_eligibility, line_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    [(eid, *row) for row in d["parsed_items"]],
                )
            conn.execute("COMMIT")
            handler.send_json({"ok": True})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    return False


def handle_delete(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path.startswith("/api/payments-out/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "purchases"):
            return True
        pout_id = int(path.split("/")[3])
        conn.execute("BEGIN IMMEDIATE")
        try:
            allocs = conn.execute("SELECT * FROM payment_out_allocations WHERE payment_out_id = ?", (pout_id,)).fetchall()
            for a in allocs:
                conn.execute(
                    "UPDATE purchase_invoices SET amount_paid = MAX(0, amount_paid - ?), settlement_discount = MAX(0, COALESCE(settlement_discount, 0) - ?) WHERE id = ?",
                    (a["amount_applied"], a["discount_applied"], a["purchase_id"]),
                )
                _recompute_purchase_settlement(conn, a["purchase_id"])
            conn.execute("DELETE FROM payments_out WHERE id = ?", (pout_id,))
            conn.execute("COMMIT")
            handler.send_json({"ok": True})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    if path.startswith("/api/expenses/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "expenses"):
            return True
        eid = int(path.split("/")[3])
        conn.execute("DELETE FROM expenses WHERE id = ?", (eid,))
        handler.send_json({"ok": True})
        return True
    return False
