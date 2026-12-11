"""Sales invoice, quotation, and public link API handlers."""

from __future__ import annotations

import json
import secrets
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta

from vanyabill.auth import authorize
from vanyabill.db import next_invoice_number, next_serial, now_iso, row_to_dict, rows_to_list, today_str


def _default_due_date(conn: sqlite3.Connection, bill_date: str, provided_due: str | None = "") -> str:
    due = (provided_due or "").strip()
    if due:
        return due
    row = conn.execute("SELECT value FROM settings WHERE key = 'default_due_days'").fetchone()
    days = int(row["value"]) if row and str(row["value"]).strip().isdigit() else 7
    try:
        return (datetime.strptime(bill_date, "%Y-%m-%d") + timedelta(days=days)).strftime("%Y-%m-%d")
    except ValueError:
        return ""


def resolve_bill_type(body: dict) -> str:
    requested = (body.get("bill_type") or "").strip().upper()
    if requested in ("B2B", "B2C"):
        return requested
    gstin = (body.get("customer_gstin") or "").strip()
    return "B2B" if gstin else "B2C"


def compute_voucher_totals(body: dict, resolved_items: list[dict], is_interstate: bool) -> dict:
    """Shared GST, Before/After-Tax discount, taxable additional charges, and round-off engine."""
    discount_mode = (body.get("discount_mode") or "AFTER_TAX").strip().upper()
    if discount_mode not in ("BEFORE_TAX", "AFTER_TAX"):
        discount_mode = "AFTER_TAX"
    inv_discount = round(max(0.0, float(body.get("discount_amount") or 0)), 2)

    line_nets = []
    line_item_discs = []
    for it in resolved_items:
        qty = int(it["qty"])
        u_price = float(it["unit_price"])
        raw_sub = round(qty * u_price, 2)
        d_pct = max(0.0, min(100.0, float(it.get("discount_pct") or 0)))
        exp_disc = float(it.get("discount_amount") or 0)
        if exp_disc > 0:
            item_disc = round(min(raw_sub, exp_disc), 2)
        elif d_pct > 0:
            item_disc = round(raw_sub * d_pct / 100.0, 2)
        else:
            item_disc = 0.0
        line_item_discs.append((raw_sub, item_disc, d_pct))
        line_nets.append(max(0.0, round(raw_sub - item_disc, 2)))

    total_net = sum(line_nets)
    parsed_items = []
    subtotal = 0.0
    item_gst_sum = 0.0

    remaining_before_tax_disc = min(inv_discount, total_net) if discount_mode == "BEFORE_TAX" else 0.0
    for idx, it in enumerate(resolved_items):
        qty = int(it["qty"])
        u_price = float(it["unit_price"])
        gst_r = float(it.get("gst_rate") or 0)
        raw_sub, item_disc, disc_pct = line_item_discs[idx]
        net_before_inv_disc = line_nets[idx]
        if discount_mode == "BEFORE_TAX" and inv_discount > 0 and total_net > 0:
            if idx == len(resolved_items) - 1:
                inv_row_disc = round(remaining_before_tax_disc, 2)
            else:
                inv_row_disc = round(min(remaining_before_tax_disc, inv_discount * (net_before_inv_disc / total_net)), 2)
                remaining_before_tax_disc = round(remaining_before_tax_disc - inv_row_disc, 2)
            taxable = max(0.0, round(net_before_inv_disc - inv_row_disc, 2))
        else:
            taxable = net_before_inv_disc
        row_disc = item_disc
        if disc_pct <= 0 and raw_sub > 0 and row_disc > 0:
            disc_pct = round((row_disc / raw_sub) * 100.0, 2)

        line_gst = round(taxable * (gst_r / 100.0), 2)
        line_total = round(net_before_inv_disc + line_gst, 2)
        subtotal += net_before_inv_disc
        item_gst_sum += line_gst
        parsed_items.append({
            "product_id": it.get("product_id"),
            "sku": it.get("sku") or "",
            "item_name": it.get("item_name") or "",
            "hsn_code": it.get("hsn_code") or "",
            "unit": it.get("unit") or "Unit",
            "qty": qty,
            "unit_price": u_price,
            "discount_pct": disc_pct,
            "discount_amount": row_disc,
            "gst_rate": gst_r,
            "gst_amount": line_gst,
            "line_total": line_total,
        })

    deliv = round(float(body.get("delivery_cost") or 0), 2)
    label_cost = round(float(body.get("label_printing_cost") or 0), 2)
    additional = round(float(body.get("additional_charges") or 0), 2)
    addl_gst_rate = max(0.0, float(body.get("additional_charge_gst_rate") or 0))
    addl_gst = round(additional * (addl_gst_rate / 100.0), 2)

    subtotal = round(subtotal + (additional if addl_gst_rate > 0 else 0.0), 2)
    addl_post_tax = 0.0 if addl_gst_rate > 0 else additional
    gst_total = round(item_gst_sum + addl_gst, 2)
    igst = round(gst_total, 2) if is_interstate else 0.0
    cgst = round(gst_total / 2.0, 2) if not is_interstate else 0.0
    sgst = round(gst_total - cgst, 2) if not is_interstate else 0.0

    raw_grand = round(subtotal + gst_total + deliv + label_cost + addl_post_tax - inv_discount, 2)
    if body.get("auto_round_off"):
        round_off = round(round(raw_grand) - raw_grand, 2)
    else:
        round_off = round(float(body.get("round_off") or 0), 2)
    grand = max(0.0, round(raw_grand + round_off, 2))
    return {
        "parsed_items": parsed_items,
        "subtotal": subtotal,
        "gst_total": gst_total,
        "cgst": cgst,
        "sgst": sgst,
        "igst": igst,
        "deliv": deliv,
        "label_cost": label_cost,
        "additional": additional,
        "addl_gst_rate": addl_gst_rate,
        "discount_mode": discount_mode,
        "discount_amount": inv_discount,
        "round_off": round_off,
        "grand": grand,
    }


def _resolve_split_payments(body: dict, grand: float) -> tuple[float, str, str]:
    breakdown = body.get("payment_breakdown")
    if isinstance(breakdown, list) and breakdown:
        clean_rows = []
        total_rec = 0.0
        modes = []
        for row in breakdown:
            amt = max(0.0, float(row.get("amount") or 0))
            mode = (row.get("mode") or "Cash").strip() or "Cash"
            if amt > 0:
                clean_rows.append({"mode": mode, "amount": round(amt, 2)})
                total_rec += amt
                if mode not in modes:
                    modes.append(mode)
        if clean_rows:
            capped = min(grand, round(total_rec, 2))
            return capped, " + ".join(modes), json.dumps(clean_rows)
    p_stat = body.get("payment_status") or "UNPAID"
    amount_received = float(body.get("amount_received") or 0)
    if p_stat == "PAID" and amount_received <= 0:
        amount_received = grand
    capped = min(grand, max(0.0, round(amount_received, 2)))
    return capped, (body.get("payment_mode") or "Cash"), ""


def _record_payment_in_for_bill(
    conn: sqlite3.Connection,
    bill_id: int,
    bill_number: str,
    payment_date: str,
    customer_id: int | None,
    customer_name: str,
    customer_phone: str,
    amount_delta: float,
    discount_delta: float,
    payment_mode: str,
    note: str = "",
) -> tuple[int | None, str]:
    amt = round(max(0.0, float(amount_delta or 0)), 2)
    disc = round(max(0.0, float(discount_delta or 0)), 2)
    if amt <= 0 and disc <= 0:
        return None, ""
    pay_num = next_serial(conn, "payin_seq", "PAYIN")
    now = now_iso()
    tot_settled = round(amt + disc, 2)
    mode = (payment_mode or "Cash").strip() or "Cash"
    cur = conn.execute(
        """INSERT INTO payments_in(
               payment_number, customer_id, customer_name, customer_phone, payment_date,
               amount_received, discount_amount, total_settled, payment_mode, reference_no, notes, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (pay_num, customer_id, customer_name, customer_phone or "", payment_date or today_str(), amt, disc, tot_settled, mode, bill_number, note or f"Payment against {bill_number}", now),
    )
    pid = cur.lastrowid
    conn.execute(
        """INSERT INTO payment_in_allocations(payment_in_id, bill_id, bill_number, amount_applied, discount_applied, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (pid, bill_id, bill_number, amt, disc, now),
    )
    return pid, pay_num


def create_bill_in_tx(conn: sqlite3.Connection, body: dict) -> tuple[int, str, str]:
    bill_type = resolve_bill_type(body)
    items = body.get("items") or []
    if not items:
        raise ValueError("Bill must contain at least one item")
    cname = (body.get("customer_name") or "").strip()
    if not cname:
        raise ValueError("Customer name is required")
    gstin = (body.get("customer_gstin") or "").strip().upper()
    if bill_type == "B2B" and not gstin:
        raise ValueError("Customer GSTIN is required when marking a bill as B2B")

    b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
    c_state = body.get("customer_state") or b_state
    is_interstate = c_state.strip().lower() != b_state.strip().lower()

    bill_num = next_invoice_number(conn)
    pub_tok = secrets.token_urlsafe(12)
    otp = body.get("delivery_otp") or f"{secrets.randbelow(900000) + 100000}"

    resolved_items = []
    now = now_iso()

    for it in items:
        qty = int(it["qty"])
        if qty <= 0:
            raise ValueError("Item quantity must be positive")
        pid = it.get("product_id")
        u_price = float(it["unit_price"])
        gst_r = float(it.get("gst_rate") or 0)
        sku = it.get("sku") or ""
        iname = it.get("item_name") or ""
        hsn = it.get("hsn_code") or ""
        unit = it.get("unit") or "Unit"

        if pid and not it.get("skip_stock_deduct"):
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (int(pid),)).fetchone()
            if not prod:
                raise ValueError(f"Product {pid} not found")
            avail = prod["stock_qty"] - prod["reserved_qty"]
            if avail < qty:
                raise ValueError(
                    f"Insufficient available stock for {prod['name']} (Available: {avail}, Requested: {qty}). "
                    "Use '+ Quick Add Stock' on the invoice to add stock on the fly!"
                )
            new_stock = prod["stock_qty"] - qty
            conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
            conn.execute(
                """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                   VALUES (?, 'SALE', ?, 0, ?, ?, 'BILL', ?, ?, ?)""",
                (prod["id"], -qty, new_stock, prod["reserved_qty"], bill_num, f"{bill_type} Invoice {bill_num}", now),
            )
            sku = prod["sku"]
            iname = iname or prod["name"]
            hsn = hsn or prod["hsn_code"]
            unit = unit or prod["unit"]

        resolved_items.append({
            "product_id": pid,
            "sku": sku,
            "item_name": iname,
            "hsn_code": hsn,
            "unit": unit,
            "qty": qty,
            "unit_price": u_price,
            "gst_rate": gst_r,
            "discount_pct": it.get("discount_pct") or 0,
            "discount_amount": it.get("discount_amount") or 0,
        })

    totals = compute_voucher_totals(body, resolved_items, is_interstate)
    grand = totals["grand"]
    if body.get("previous_balance") is not None:
        prev_bal = round(float(body.get("previous_balance") or 0), 2)
    else:
        prev_bal = round(
            conn.execute(
                """SELECT COALESCE(SUM(MAX(0, grand_total - amount_received - COALESCE(settlement_discount, 0))), 0)
                   FROM bills
                   WHERE LOWER(customer_name) = LOWER(?)
                     AND payment_status != 'PAID'
                     AND COALESCE(status, 'ACTIVE') != 'CANCELLED'""",
                (cname,),
            ).fetchone()[0],
            2,
        )
    amount_received, pay_mode, breakdown_json = _resolve_split_payments(body, grand)
    if amount_received >= grand and grand > 0:
        p_stat = "PAID"
    elif amount_received > 0:
        p_stat = "PARTIAL"
    else:
        p_stat = "UNPAID"
    tot_bal = round(prev_bal + max(0.0, grand - amount_received), 2)

    bill_date = body.get("bill_date") or today_str()
    due_date = _default_due_date(conn, bill_date, body.get("due_date"))
    terms_days = int(body.get("payment_terms_days") if body.get("payment_terms_days") is not None else 7)
    repeat_json = json.dumps(body["repeat_config"]) if isinstance(body.get("repeat_config"), dict) else (body.get("repeat_config_json") or "")

    cur = conn.execute(
        """INSERT INTO bills(bill_number, bill_type, customer_id, customer_name, customer_phone, customer_email, customer_address, customer_gstin, customer_state, bill_date, due_date, payment_terms_days, subtotal, gst_total, cgst_total, sgst_total, igst_total, delivery_cost, label_printing_cost, discount_mode, discount_amount, additional_charges, additional_charge_label, additional_charge_gst_rate, round_off, grand_total, previous_balance, total_balance, payment_status, amount_received, payment_mode, payment_breakdown_json, repeat_config_json, status, is_historical, delivery_status, delivery_otp, notes, public_token, order_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, 'PENDING', ?, ?, ?, ?, ?)""",
        (
            bill_num,
            bill_type,
            body.get("customer_id"),
            cname,
            body.get("customer_phone") or "",
            body.get("customer_email") or "",
            body.get("customer_address") or "",
            body.get("customer_gstin") or "",
            c_state,
            bill_date,
            due_date,
            terms_days,
            totals["subtotal"],
            totals["gst_total"],
            totals["cgst"],
            totals["sgst"],
            totals["igst"],
            totals["deliv"],
            totals["label_cost"],
            totals["discount_mode"],
            totals["discount_amount"],
            totals["additional"],
            body.get("additional_charge_label") or "",
            totals["addl_gst_rate"],
            totals["round_off"],
            grand,
            prev_bal,
            tot_bal,
            p_stat,
            amount_received,
            pay_mode,
            breakdown_json,
            repeat_json,
            otp,
            body.get("notes") or "",
            pub_tok,
            body.get("order_id"),
            now,
        ),
    )
    bid = cur.lastrowid
    for it in totals["parsed_items"]:
        conn.execute(
            """INSERT INTO bill_items(bill_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (bid, it["product_id"], it["sku"], it["item_name"], it["hsn_code"], it["unit"], it["qty"], it["unit_price"], it["discount_pct"], it["discount_amount"], it["gst_rate"], it["gst_amount"], it["line_total"]),
        )
    if amount_received > 0:
        _record_payment_in_for_bill(
            conn, bid, bill_num, bill_date, body.get("customer_id"), cname,
            body.get("customer_phone") or "", amount_received, 0.0, pay_mode,
            f"Payment received on invoice {bill_num}",
        )
    return bid, bill_num, pub_tok


def create_bill(conn: sqlite3.Connection, body: dict) -> tuple[int, str, str]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        res = create_bill_in_tx(conn, body)
        conn.execute("COMMIT")
        return res
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise


def handle_public_get(handler, conn: sqlite3.Connection, path: str) -> bool:
    if path.startswith("/api/public/bills/"):
        token = path.split("/")[-1]
        bill = row_to_dict(conn.execute("SELECT * FROM bills WHERE public_token = ?", (token,)).fetchone())
        if not bill:
            handler.send_json({"error": "Bill not found"}, 404)
            return True
        bill.pop("delivery_otp", None)
        bill["items"] = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ?", (bill["id"],)).fetchall())
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        settings.pop("gemini_api_key", None)
        handler.send_json({"bill": bill, "business": settings})
        return True

    if path.startswith("/api/public/quotations/"):
        token = path.split("/")[-1]
        quote = row_to_dict(conn.execute("SELECT * FROM quotations WHERE public_token = ?", (token,)).fetchone())
        if not quote:
            handler.send_json({"error": "Quotation not found"}, 404)
            return True
        quote["items"] = rows_to_list(conn.execute("SELECT * FROM quotation_items WHERE quotation_id = ?", (quote["id"],)).fetchall())
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        settings.pop("gemini_api_key", None)
        handler.send_json({"quotation": quote, "business": settings})
        return True

    return False


def handle_public_post(handler, conn: sqlite3.Connection, path: str) -> bool:
    if path.startswith("/api/public/bills/") and path.endswith("/confirm-delivery"):
        token = path.split("/")[-2]
        conn.execute("BEGIN IMMEDIATE")
        try:
            bill = conn.execute("SELECT id, order_id, delivery_status FROM bills WHERE public_token = ?", (token,)).fetchone()
            if not bill:
                conn.execute("ROLLBACK")
                handler.send_json({"error": "Bill not found"}, 404)
                return True
            if bill["delivery_status"] == "DELIVERED":
                conn.execute("COMMIT")
                handler.send_json({"ok": True, "already_delivered": True})
                return True
            now = now_iso()
            conn.execute(
                "UPDATE bills SET delivery_status='DELIVERED', delivery_confirmation_method='CUSTOMER_LINK', delivered_at=? WHERE id=?",
                (now, bill["id"]),
            )
            if bill["order_id"]:
                conn.execute(
                    "UPDATE client_orders SET delivery_status='DELIVERED', delivery_confirmation_method='CUSTOMER_LINK', delivered_at=?, updated_at=? WHERE id=?",
                    (now, now, bill["order_id"]),
                )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "delivered_at": now})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 500)
        return True
    return False


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/bills":
        if not authorize(handler, user, "view_sales"):
            return True
        btype = qs.get("type", [""])[0]
        if btype in ("B2B", "B2C"):
            rows = conn.execute(
                "SELECT * FROM bills WHERE bill_type = ? ORDER BY bill_date DESC, id DESC",
                (btype,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM bills ORDER BY bill_date DESC, id DESC").fetchall()
        bills = rows_to_list(rows)
        items_by_bill: dict[int, list[dict]] = defaultdict(list)
        for item_row in conn.execute("SELECT * FROM bill_items ORDER BY id").fetchall():
            item_dict = dict(item_row)
            items_by_bill[item_dict["bill_id"]].append(item_dict)
        for b in bills:
            b["items"] = items_by_bill.get(b["id"], [])

        # Fallback only for any un-promoted historical summaries (never emit external URLs)
        unpromoted = conn.execute(
            """SELECT s.* FROM imported_sales_summaries s
               WHERE s.id NOT IN (SELECT source_summary_id FROM bills WHERE source_summary_id IS NOT NULL)
                 AND s.invoice_number NOT IN (SELECT bill_number FROM bills)"""
        ).fetchall()
        if unpromoted:
            detail_map = {
                r["summary_id"]: r["details_json"]
                for r in conn.execute("SELECT summary_id, details_json FROM imported_sales_invoice_details").fetchall()
            }
            for row in unpromoted:
                amount = round(float(row["amount"] or 0), 2)
                remaining = round(max(0, float(row["remaining_amount"] or 0)), 2)
                received = round(max(0, amount - remaining), 2)
                pstatus = "PAID" if row["invoice_status"].strip().lower() == "paid" else ("PARTIAL" if received > 0 else "UNPAID")
                invoice_details = {}
                raw_json = detail_map.get(row["id"])
                if raw_json:
                    try:
                        invoice_details = json.loads(raw_json or "{}")
                    except (TypeError, json.JSONDecodeError):
                        invoice_details = {}
                buyer_gstin = (invoice_details.get("buyer") or {}).get("gstin") or ""
                bills.append({
                    "id": -int(row["id"]),
                    "bill_number": row["invoice_number"],
                    "bill_type": "B2B" if buyer_gstin else "B2C",
                    "customer_name": row["contact_name"],
                    "customer_gstin": buyer_gstin,
                    "bill_date": row["invoice_date"],
                    "due_date": _default_due_date(conn, row["invoice_date"], row["due_date"]),
                    "grand_total": amount,
                    "amount_received": received,
                    "payment_status": pstatus,
                    "payment_mode": row["payment_type"] or "",
                    "status": "ACTIVE",
                    "is_historical": 1,
                    "delivery_status": "DELIVERED",
                    "items": invoice_details.get("items") or [],
                })
        handler.send_json({"bills": bills})
        return True

    if path.startswith("/api/bills/") and path.endswith("/profit") and len(path.strip("/").split("/")) == 4:
        if not authorize(handler, user, "view_sales", "reports"):
            return True
        bid = int(path.split("/")[3])
        bill = row_to_dict(conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone())
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        items = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id", (bid,)).fetchall())
        cost_rows = []
        total_cost = 0.0
        for it in items:
            unit_cost = 0.0
            if it.get("product_id"):
                prow = conn.execute(
                    "SELECT unit_price FROM purchase_items WHERE product_id = ? ORDER BY id DESC LIMIT 1",
                    (int(it["product_id"]),),
                ).fetchone()
                if prow:
                    unit_cost = float(prow["unit_price"] or 0)
                if unit_cost <= 0:
                    prod_row = conn.execute("SELECT purchase_price FROM products WHERE id = ?", (int(it["product_id"]),)).fetchone()
                    if prod_row:
                        unit_cost = float(prod_row["purchase_price"] or 0)
            if unit_cost <= 0 and it.get("item_name"):
                prow = conn.execute(
                    "SELECT unit_price FROM purchase_items WHERE LOWER(item_name) = LOWER(?) ORDER BY id DESC LIMIT 1",
                    (it["item_name"],),
                ).fetchone()
                if prow:
                    unit_cost = float(prow["unit_price"] or 0)
            qty = int(it["qty"] or 0)
            line_sales = round(float(it.get("line_total") or (qty * float(it.get("unit_price") or 0))), 2)
            line_cost = round(qty * unit_cost, 2)
            line_profit = round(line_sales - line_cost, 2)
            total_cost = round(total_cost + line_cost, 2)
            cost_rows.append({
                "item_name": it["item_name"],
                "qty": qty,
                "purchase_price": round(unit_cost, 2),
                "total_cost": line_cost,
                "line_sales": line_sales,
                "line_cogs": line_cost,
                "line_profit": line_profit,
            })
        sales_amount = round(float(bill["grand_total"] or 0), 2)
        operating_costs = round(float(bill.get("delivery_cost") or 0) + float(bill.get("label_printing_cost") or 0), 2)
        tax_payable = round(float(bill.get("gst_total") or 0), 2)
        sales_excl_addn = round(max(0.0, sales_amount - float(bill.get("additional_charges") or 0) - operating_costs), 2)
        net_profit = round(sales_amount - total_cost - operating_costs - tax_payable, 2)
        margin_pct = round((net_profit / sales_amount) * 100.0, 1) if sales_amount > 0 else 0.0
        handler.send_json({
            "bill_id": bid,
            "bill_number": bill["bill_number"],
            "sales_amount": sales_amount,
            "cogs_amount": total_cost,
            "operating_costs": operating_costs,
            "margin_pct": margin_pct,
            "sales_excl_addn_charges": sales_excl_addn,
            "total_cost": total_cost,
            "tax_payable": tax_payable,
            "net_profit": net_profit,
            "items": cost_rows,
        })
        return True

    if path.startswith("/api/bills/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "view_sales"):
            return True
        bid = int(path.split("/")[3])
        bill = row_to_dict(conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone())
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        bill["items"] = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id", (bid,)).fetchall())
        handler.send_json({"bill": bill})
        return True

    if path == "/api/quotations":
        if not authorize(handler, user, "sales"):
            return True
        if not authorize(handler, user, "view_sales"):
            return True
        rows = conn.execute("SELECT * FROM quotations ORDER BY id DESC").fetchall()
        quotes = rows_to_list(rows)
        qitems_by_id: dict[int, list[dict]] = defaultdict(list)
        for qitem in conn.execute("SELECT * FROM quotation_items ORDER BY id").fetchall():
            qd = dict(qitem)
            qitems_by_id[qd["quotation_id"]].append(qd)
        for q in quotes:
            q["items"] = qitems_by_id.get(q["id"], [])
        handler.send_json({"quotations": quotes})
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/bills":
        if not authorize(handler, user, "sales"):
            return True
        bill_id, bill_number, public_token = create_bill(conn, body)
        handler.send_json({"id": bill_id, "bill_number": bill_number, "public_token": public_token}, 201)
        return True

    if path.startswith("/api/bills/") and path.endswith("/duplicate"):
        if not authorize(handler, user, "sales"):
            return True
        bid = int(path.split("/")[3])
        bill = row_to_dict(conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone())
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        items = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id", (bid,)).fetchall())
        if not items:
            handler.send_json({"error": "Cannot duplicate an empty invoice"}, 400)
            return True
        try:
            new_id, new_num, new_tok = create_bill(
                conn,
                {
                    "bill_type": bill["bill_type"],
                    "customer_id": bill["customer_id"],
                    "customer_name": bill["customer_name"],
                    "customer_phone": bill["customer_phone"],
                    "customer_email": bill["customer_email"],
                    "customer_address": bill["customer_address"],
                    "customer_gstin": bill["customer_gstin"],
                    "customer_state": bill["customer_state"],
                    "bill_date": today_str(),
                    "due_date": "",
                    "delivery_cost": bill["delivery_cost"],
                    "label_printing_cost": bill["label_printing_cost"],
                    "additional_charges": bill.get("additional_charges") or 0,
                    "discount_amount": bill["discount_amount"],
                    "round_off": bill.get("round_off") or 0,
                    "payment_status": "UNPAID",
                    "amount_received": 0,
                    "payment_mode": bill["payment_mode"] or "Cash",
                    "notes": bill["notes"] or f"Duplicated from {bill['bill_number']}",
                    "items": [
                        {
                            "product_id": it["product_id"],
                            "sku": it["sku"],
                            "item_name": it["item_name"],
                            "hsn_code": it["hsn_code"],
                            "unit": it["unit"],
                            "qty": it["qty"],
                            "unit_price": it["unit_price"],
                            "gst_rate": it["gst_rate"],
                        }
                        for it in items
                    ],
                },
            )
            handler.send_json({"id": new_id, "bill_number": new_num, "public_token": new_tok}, 201)
        except ValueError as ve:
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path.startswith("/api/bills/") and path.endswith("/cancel"):
        if not authorize(handler, user, "sales"):
            return True
        bid = int(path.split("/")[3])
        bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        if (bill["status"] or "ACTIVE") == "CANCELLED":
            handler.send_json({"error": "Invoice is already cancelled"}, 400)
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            now = now_iso()
            conn.execute("UPDATE bills SET status = 'CANCELLED' WHERE id = ?", (bid,))
            if not bill["is_historical"]:
                items = conn.execute("SELECT product_id, qty FROM bill_items WHERE bill_id = ?", (bid,)).fetchall()
                for it in items:
                    if not it["product_id"]:
                        continue
                    prod = conn.execute("SELECT * FROM products WHERE id = ?", (it["product_id"],)).fetchone()
                    if not prod:
                        continue
                    new_stock = int(prod["stock_qty"]) + int(it["qty"])
                    conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
                    conn.execute(
                        """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                           VALUES (?, 'INVOICE_EDIT_RESTORE', ?, 0, ?, ?, 'BILL', ?, ?, ?)""",
                        (prod["id"], int(it["qty"]), new_stock, prod["reserved_qty"], bill["bill_number"], f"Cancelled invoice {bill['bill_number']}", now),
                    )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "status": "CANCELLED"})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 500)
        return True

    if path.startswith("/api/bills/") and path.endswith("/confirm-delivery"):
        if not authorize(handler, user, "sales"):
            return True
        bid = int(path.split("/")[3])
        method = body.get("method") or "OTP"
        bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
        if not bill:
            handler.send_json({"error": "Bill not found"}, 404)
            return True
        if method == "OTP":
            entered_otp = (body.get("otp") or "").strip()
            if entered_otp != bill["delivery_otp"]:
                handler.send_json({"error": "Invalid Delivery OTP"}, 400)
                return True
        elif method == "PAPER_BILL":
            if not (body.get("delivery_boy_name") or "").strip():
                handler.send_json({"error": "Delivery boy name is required for paper bill confirmation"}, 400)
                return True
        else:
            handler.send_json({"error": "Invalid confirmation method"}, 400)
            return True

        now = now_iso()
        conn.execute(
            """UPDATE bills SET delivery_status = 'DELIVERED', delivery_confirmation_method = ?, delivery_boy_name = ?, paper_bill_ref = ?, delivered_at = ? WHERE id = ?""",
            (method, body.get("delivery_boy_name") or "", body.get("paper_bill_ref") or "", now, bid),
        )
        if bill["order_id"]:
            conn.execute(
                """UPDATE client_orders SET delivery_status = 'DELIVERED', delivery_confirmation_method = ?, delivery_boy_name = ?, paper_bill_ref = ?, delivered_at = ?, updated_at = ? WHERE id = ?""",
                (method, body.get("delivery_boy_name") or "", body.get("paper_bill_ref") or "", now, now, bill["order_id"]),
            )
        handler.send_json({"ok": True, "delivered_at": now})
        return True

    if path == "/api/quotations":
        if not authorize(handler, user, "sales"):
            return True
        items = body.get("items") or []
        if not items or not (body.get("customer_name") or "").strip():
            handler.send_json({"error": "Customer name and at least one item are required"}, 400)
            return True
        conn.execute("BEGIN IMMEDIATE")
        try:
            qnum = next_serial(conn, "quote_seq", "QT")
            pub_tok = secrets.token_urlsafe(12)
            b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
            c_state = body.get("customer_state") or b_state
            is_inter = c_state.strip().lower() != b_state.strip().lower()
            resolved = [{
                "product_id": it.get("product_id"),
                "sku": it.get("sku") or "",
                "item_name": it.get("item_name") or "",
                "hsn_code": it.get("hsn_code") or "",
                "unit": it.get("unit") or "Carton",
                "qty": int(it["qty"]),
                "unit_price": float(it["unit_price"]),
                "gst_rate": float(it.get("gst_rate") or 0),
                "discount_pct": float(it.get("discount_pct") or 0),
                "discount_amount": float(it.get("discount_amount") or 0),
            } for it in items]
            totals = compute_voucher_totals(body, resolved, is_inter)
            qtype = resolve_bill_type({"bill_type": body.get("quote_type"), "customer_gstin": body.get("customer_gstin")})
            qdate = body.get("quote_date") or today_str()
            val_days = int(body.get("validity_days") if body.get("validity_days") is not None else 30)
            valid_until = (body.get("valid_until") or "").strip()
            if not valid_until and qdate:
                try:
                    valid_until = (datetime.strptime(qdate, "%Y-%m-%d") + timedelta(days=val_days)).strftime("%Y-%m-%d")
                except ValueError:
                    valid_until = ""
            cur = conn.execute(
                """INSERT INTO quotations(quote_number, customer_id, customer_name, customer_company, customer_phone, customer_email, customer_address, customer_gstin, customer_state, quote_type, quote_date, valid_until, validity_days, subtotal, gst_total, delivery_cost, label_printing_cost, discount_mode, discount_amount, additional_charges, round_off, grand_total, status, notes, public_token, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)""",
                (
                    qnum,
                    body.get("customer_id"),
                    body["customer_name"].strip(),
                    body.get("customer_company") or "",
                    body.get("customer_phone") or "",
                    body.get("customer_email") or "",
                    body.get("customer_address") or "",
                    body.get("customer_gstin") or "",
                    c_state,
                    qtype,
                    qdate,
                    valid_until,
                    val_days,
                    totals["subtotal"],
                    totals["gst_total"],
                    totals["deliv"],
                    totals["label_cost"],
                    totals["discount_mode"],
                    totals["discount_amount"],
                    totals["additional"],
                    totals["round_off"],
                    totals["grand"],
                    body.get("notes") or "",
                    pub_tok,
                    now_iso(),
                ),
            )
            qid = cur.lastrowid
            for it in totals["parsed_items"]:
                conn.execute(
                    """INSERT INTO quotation_items(quotation_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (qid, it["product_id"], it["sku"], it["item_name"], it["hsn_code"], it["unit"], it["qty"], it["unit_price"], it["discount_pct"], it["discount_amount"], it["gst_rate"], it["gst_amount"], it["line_total"]),
                )
            conn.execute("COMMIT")
            handler.send_json({"id": qid, "quote_number": qnum, "public_token": pub_tok}, 201)
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    if path.startswith("/api/quotations/") and path.endswith("/status"):
        if not authorize(handler, user, "sales"):
            return True
        qid = int(path.split("/")[3])
        new_stat = (body.get("status") or "").strip().upper()
        if new_stat not in ("OPEN", "CLOSED", "SENT"):
            handler.send_json({"error": "Invalid quotation status"}, 400)
            return True
        conn.execute("UPDATE quotations SET status = ? WHERE id = ?", (new_stat, qid))
        handler.send_json({"ok": True, "status": new_stat})
        return True

    if path.startswith("/api/quotations/") and path.endswith("/convert"):
        if not authorize(handler, user, "sales"):
            return True
        qid = int(path.split("/")[3])
        quote = row_to_dict(conn.execute("SELECT * FROM quotations WHERE id = ?", (qid,)).fetchone())
        if not quote:
            handler.send_json({"error": "Quotation not found"}, 404)
            return True
        qitems = rows_to_list(conn.execute("SELECT * FROM quotation_items WHERE quotation_id = ?", (qid,)).fetchall())
        bill_id, bill_number, pub_tok = create_bill(
            conn,
            {
                "bill_type": quote["quote_type"],
                "customer_name": quote["customer_company"] or quote["customer_name"],
                "customer_phone": quote["customer_phone"],
                "customer_email": quote["customer_email"],
                "customer_address": quote["customer_address"],
                "customer_gstin": quote["customer_gstin"],
                "delivery_cost": quote["delivery_cost"],
                "label_printing_cost": quote["label_printing_cost"],
                "notes": f"Converted from Quotation {quote['quote_number']}",
                "items": qitems,
            },
        )
        conn.execute("UPDATE quotations SET status = 'CONVERTED', converted_bill_id = ? WHERE id = ?", (bill_id, qid))
        handler.send_json({"bill_id": bill_id, "bill_number": bill_number, "public_token": pub_tok})
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path.startswith("/api/bills/") and path.endswith("/payment"):
        if not authorize(handler, user, "sales"):
            return True
        bid = int(path.split("/")[3])
        bill = conn.execute(
            "SELECT bill_number, customer_id, customer_name, customer_phone, grand_total, amount_received, settlement_discount, previous_balance, status FROM bills WHERE id = ?",
            (bid,),
        ).fetchone()
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        if (bill["status"] or "ACTIVE") == "CANCELLED":
            handler.send_json({"error": "Cannot record payment on a cancelled invoice"}, 400)
            return True
        grand = float(bill["grand_total"] or 0)
        prev_received = float(bill["amount_received"] or 0)
        prev_disc = float(bill["settlement_discount"] or 0)
        disc = max(0.0, round(float(body.get("discount_amount") if body.get("discount_amount") is not None else prev_disc), 2))
        status = body.get("payment_status") or "PAID"
        if body.get("amount_received") is not None:
            received = min(max(0.0, grand - disc), max(0.0, round(float(body.get("amount_received") or 0), 2)))
        elif status == "PAID":
            received = max(0.0, round(grand - disc, 2))
        else:
            received = prev_received
        settled_tot = received + disc
        status = "PAID" if settled_tot >= grand - 0.01 and grand > 0 else "PARTIAL" if settled_tot > 0 else "UNPAID"
        delta_rec = round(max(0.0, received - prev_received), 2)
        delta_disc = round(max(0.0, disc - prev_disc), 2)
        mode = (body.get("payment_mode") or "Cash").strip() or "Cash"
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute(
                "UPDATE bills SET payment_status = ?, amount_received = ?, settlement_discount = ?, total_balance = previous_balance + MAX(0, grand_total - ? - ?), payment_mode = ? WHERE id = ?",
                (status, received, disc, received, disc, mode, bid),
            )
            pay_id, pay_num = _record_payment_in_for_bill(
                conn, bid, bill["bill_number"], body.get("payment_date") or today_str(),
                bill["customer_id"], bill["customer_name"], bill["customer_phone"] or "",
                delta_rec, delta_disc, mode, body.get("notes") or f"Payment against {bill['bill_number']}",
            )
            conn.execute("COMMIT")
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
            return True
        handler.send_json({"ok": True, "payment_status": status, "amount_received": round(received, 2), "settlement_discount": disc, "payment_in_id": pay_id, "payment_number": pay_num})
        return True

    if path.startswith("/api/bills/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "sales"):
            return True
        bid = int(path.split("/")[3])
        bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
        if not bill:
            handler.send_json({"error": "Invoice not found"}, 404)
            return True
        if (bill["status"] or "ACTIVE") == "CANCELLED":
            handler.send_json({"error": "Cannot edit a cancelled invoice"}, 400)
            return True
        items = body.get("items") or []
        if not items:
            handler.send_json({"error": "Invoice must contain at least one item"}, 400)
            return True
        cname = (body.get("customer_name") or "").strip()
        if not cname:
            handler.send_json({"error": "Customer name is required"}, 400)
            return True
        bill_type = resolve_bill_type({"bill_type": body.get("bill_type"), "customer_gstin": body.get("customer_gstin")})
        gstin = (body.get("customer_gstin") or "").strip().upper()
        if bill_type == "B2B" and not gstin:
            handler.send_json({"error": "Customer GSTIN is required when marking a bill as B2B"}, 400)
            return True
        try:
            conn.execute("BEGIN IMMEDIATE")
            old_items = conn.execute("SELECT product_id, qty FROM bill_items WHERE bill_id = ?", (bid,)).fetchall()
            now = now_iso()
            for old_item in old_items:
                if not old_item["product_id"]:
                    continue
                product = conn.execute("SELECT * FROM products WHERE id = ?", (old_item["product_id"],)).fetchone()
                if not product:
                    continue
                new_stock = int(product["stock_qty"]) + int(old_item["qty"])
                conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, product["id"]))
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'INVOICE_EDIT_RESTORE', ?, 0, ?, ?, 'BILL', ?, ?, ?)""",
                    (product["id"], int(old_item["qty"]), new_stock, product["reserved_qty"], bill["bill_number"], f"Restored before editing {bill['bill_number']}", now),
                )

            resolved_edit_items = []
            for item in items:
                qty = int(item.get("qty") or 0)
                if qty <= 0:
                    raise ValueError("Item quantity must be positive")
                price = float(item.get("unit_price") or 0)
                gst_rate = float(item.get("gst_rate") or 0)
                product_id = item.get("product_id")
                sku = item.get("sku") or ""
                item_name = item.get("item_name") or ""
                hsn_code = item.get("hsn_code") or ""
                unit = item.get("unit") or "Unit"
                if product_id:
                    product = conn.execute("SELECT * FROM products WHERE id = ?", (int(product_id),)).fetchone()
                    if not product:
                        raise ValueError(f"Product {product_id} not found")
                    available = int(product["stock_qty"]) - int(product["reserved_qty"])
                    if available < qty:
                        raise ValueError(f"Insufficient available stock for {product['name']} (Available: {available}, Requested: {qty})")
                    new_stock = int(product["stock_qty"]) - qty
                    conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, product["id"]))
                    conn.execute(
                        """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                           VALUES (?, 'INVOICE_EDIT_SALE', ?, 0, ?, ?, 'BILL', ?, ?, ?)""",
                        (product["id"], -qty, new_stock, product["reserved_qty"], bill["bill_number"], f"Applied edited invoice {bill['bill_number']}", now),
                    )
                    sku = product["sku"]
                    item_name = item_name or product["name"]
                    hsn_code = hsn_code or product["hsn_code"]
                    unit = unit or product["unit"]
                resolved_edit_items.append({
                    "product_id": product_id,
                    "sku": sku,
                    "item_name": item_name,
                    "hsn_code": hsn_code,
                    "unit": unit,
                    "qty": qty,
                    "unit_price": price,
                    "gst_rate": gst_rate,
                    "discount_pct": float(item.get("discount_pct") or 0),
                    "discount_amount": float(item.get("discount_amount") or 0),
                })

            business_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
            customer_state = body.get("customer_state") or business_state
            interstate = customer_state.strip().lower() != business_state.strip().lower()
            totals = compute_voucher_totals(body, resolved_edit_items, interstate)
            grand = totals["grand"]
            received, pay_mode, breakdown_json = _resolve_split_payments(body, grand)
            payment_status = "PAID" if received >= grand and grand > 0 else "PARTIAL" if received > 0 else "UNPAID"
            previous_balance = round(conn.execute(
                "SELECT COALESCE(SUM(MAX(0, grand_total - amount_received - COALESCE(settlement_discount, 0))), 0) FROM bills WHERE id != ? AND LOWER(customer_name) = LOWER(?) AND payment_status != 'PAID' AND COALESCE(status, 'ACTIVE') != 'CANCELLED'",
                (bid, cname),
            ).fetchone()[0], 2)
            bill_date = body.get("bill_date") or bill["bill_date"]
            due_date = _default_due_date(conn, bill_date, body.get("due_date"))
            terms_days = int(body.get("payment_terms_days") if body.get("payment_terms_days") is not None else (bill["payment_terms_days"] or 7))
            conn.execute(
                """UPDATE bills SET bill_type=?, customer_id=?, customer_name=?, customer_phone=?, customer_address=?, customer_gstin=?, customer_state=?, bill_date=?, due_date=?, payment_terms_days=?, subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, delivery_cost=?, label_printing_cost=?, discount_mode=?, discount_amount=?, additional_charges=?, additional_charge_label=?, additional_charge_gst_rate=?, round_off=?, grand_total=?, previous_balance=?, total_balance=?, payment_status=?, amount_received=?, payment_mode=?, payment_breakdown_json=?, notes=? WHERE id=?""",
                (bill_type, body.get("customer_id"), cname, body.get("customer_phone") or "", body.get("customer_address") or "", body.get("customer_gstin") or "", customer_state, bill_date, due_date, terms_days, totals["subtotal"], totals["gst_total"], totals["cgst"], totals["sgst"], totals["igst"], totals["deliv"], totals["label_cost"], totals["discount_mode"], totals["discount_amount"], totals["additional"], body.get("additional_charge_label") or "", totals["addl_gst_rate"], totals["round_off"], grand, previous_balance, round(previous_balance + max(0, grand - received), 2), payment_status, received, pay_mode, breakdown_json, body.get("notes") or "", bid),
            )
            conn.execute("DELETE FROM bill_items WHERE bill_id = ?", (bid,))
            conn.executemany(
                """INSERT INTO bill_items(bill_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, discount_pct, discount_amount, gst_rate, gst_amount, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(bid, it["product_id"], it["sku"], it["item_name"], it["hsn_code"], it["unit"], it["qty"], it["unit_price"], it["discount_pct"], it["discount_amount"], it["gst_rate"], it["gst_amount"], it["line_total"]) for it in totals["parsed_items"]],
            )
            old_received = round(float(bill["amount_received"] or 0), 2)
            if received > old_received + 0.01:
                _record_payment_in_for_bill(
                    conn, bid, bill["bill_number"], bill_date, body.get("customer_id"), cname,
                    body.get("customer_phone") or "", round(received - old_received, 2), 0.0, pay_mode,
                    f"Payment updated on invoice {bill['bill_number']}",
                )
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "id": bid, "bill_number": bill["bill_number"]})
        except ValueError as error:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(error)}, 400)
        except Exception:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": "Unable to update invoice"}, 500)
        return True

    return False
