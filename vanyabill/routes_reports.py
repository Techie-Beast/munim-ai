"""Dashboard, reports, manufacturer costs, and settings API handlers."""

from __future__ import annotations

import csv
import io
import json
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta

from vanyabill.auth import authorize, has_permission
from vanyabill.db import now_iso, rows_to_list, today_str

ALLOWED_SETTINGS = {
    "business_name", "brand_name", "business_address", "business_city", "business_pincode",
    "business_phone", "business_email", "business_gstin", "business_pan", "business_state",
    "gst_registered", "business_type", "industry_type", "registration_type",
    "enable_einvoicing", "enable_tds", "enable_tcs", "signature_data",
    "bank_account_name", "bank_ifsc", "bank_account_no", "bank_name", "upi_id", "terms_conditions",
    "invoice_prefix", "default_due_days", "show_roadmap_modules", "gemini_api_key",
    "invoice_theme", "invoice_theme_color", "invoice_print_options_json",
    "thermal_template", "thermal_paper_size", "barcode_label_size",
    "reminder_config_json", "ca_sharing_json", "pos_settings_json",
}


def resolve_date_range(period: str, start_date: str, end_date: str) -> tuple[str, str]:
    today = datetime.now().date()
    if period == "all":
        return "2000-01-01", "2099-12-31"
    if period == "custom" and start_date and end_date:
        return start_date, end_date
    if period == "weekly":
        return (today - timedelta(days=6)).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")
    if period == "monthly":
        return today.replace(day=1).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")
    if period == "quarterly":
        q_month = ((today.month - 1) // 3) * 3 + 1
        return today.replace(month=q_month, day=1).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")
    if period == "half_yearly":
        return (today - timedelta(days=182)).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")
    if period == "yearly":
        return today.replace(month=1, day=1).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")
    return (today - timedelta(days=30)).strftime("%Y-%m-%d"), today.strftime("%Y-%m-%d")


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/settings":
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        settings["ai_scan_enabled"] = "1" if (settings.get("gemini_api_key") or "").strip() else "0"
        if not has_permission(user, "settings"):
            settings.pop("gemini_api_key", None)
        handler.send_json({"settings": settings})
        return True

    if path == "/api/manufacturer-costs":
        if not authorize(handler, user, "expenses", "reports"):
            return True
        rows = conn.execute("SELECT * FROM manufacturer_costs ORDER BY id DESC").fetchall()
        handler.send_json({"costs": rows_to_list(rows)})
        return True

    if path == "/api/reports":
        if not authorize(handler, user, "reports"):
            return True
        period = qs.get("period", ["monthly"])[0]
        start_date = qs.get("start_date", [""])[0]
        end_date = qs.get("end_date", [""])[0]
        btype = qs.get("type", ["ALL"])[0]
        export_fmt = qs.get("export", [""])[0]

        start_dt, end_dt = resolve_date_range(period, start_date, end_date)
        where = ["bill_date >= ? AND bill_date <= ?", "COALESCE(status, 'ACTIVE') != 'CANCELLED'"]
        params: list = [start_dt, end_dt]
        if btype in ("B2B", "B2C"):
            where.append("bill_type = ?")
            params.append(btype)
        where_sql = " AND ".join(where)

        bills = rows_to_list(conn.execute(f"SELECT * FROM bills WHERE {where_sql} ORDER BY bill_date DESC, id DESC", params).fetchall())
        b2b_total = sum(b["grand_total"] for b in bills if b["bill_type"] == "B2B")
        b2c_total = sum(b["grand_total"] for b in bills if b["bill_type"] == "B2C")
        gst_total = sum(b["gst_total"] for b in bills)
        label_billed = sum(b["label_printing_cost"] for b in bills)
        delivery_total = sum(b["delivery_cost"] for b in bills)

        ledger = rows_to_list(
            conn.execute(
                """SELECT l.change_type, p.sku, p.name, SUM(ABS(l.qty_delta)) AS total_qty
                   FROM stock_ledger l JOIN products p ON l.product_id = p.id
                   WHERE substr(l.created_at, 1, 10) >= ? AND substr(l.created_at, 1, 10) <= ?
                   GROUP BY l.change_type, p.id ORDER BY total_qty DESC""",
                (start_dt, end_dt),
            ).fetchall()
        )
        mfg_costs = rows_to_list(
            conn.execute(
                "SELECT * FROM manufacturer_costs WHERE cost_date >= ? AND cost_date <= ?",
                (start_dt, end_dt),
            ).fetchall()
        )
        mfg_total = sum(c["amount"] for c in mfg_costs)
        purchases = rows_to_list(
            conn.execute(
                "SELECT * FROM purchase_invoices WHERE purchase_date >= ? AND purchase_date <= ? ORDER BY purchase_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )
        purchases_total = sum(p["grand_total"] for p in purchases)
        purchase_gst_itc = sum(p["gst_total"] for p in purchases)
        expenses = rows_to_list(
            conn.execute(
                "SELECT * FROM expenses WHERE expense_date >= ? AND expense_date <= ? ORDER BY expense_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )
        expenses_total = sum(e["total_amount"] for e in expenses)
        expense_gst_itc = sum(e["gst_amount"] for e in expenses)

        if export_fmt == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["Bill Number", "Type", "Date", "Customer", "GSTIN", "Subtotal", "GST", "Delivery", "Label Cost", "Grand Total", "Payment Status", "Delivery Status"])
            for b in bills:
                writer.writerow([b["bill_number"], b["bill_type"], b["bill_date"], b["customer_name"], b["customer_gstin"], b["subtotal"], b["gst_total"], b["delivery_cost"], b["label_printing_cost"], b["grand_total"], b["payment_status"], b["delivery_status"]])
            handler.send_csv(f"vanyabill_sales_{start_dt}_to_{end_dt}.csv", buf.getvalue())
            return True

        if export_fmt == "purchases_csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["Purchase Number", "Date", "Supplier", "Supplier Bill #", "GSTIN", "Subtotal", "Input GST", "Grand Total", "Amount Paid", "Status"])
            for p in purchases:
                writer.writerow([p["purchase_number"], p["purchase_date"], p["supplier_name"], p["supplier_invoice_no"], p["supplier_gstin"], p["subtotal"], p["gst_total"], p["grand_total"], p["amount_paid"], p["payment_status"]])
            handler.send_csv(f"vanyabill_purchases_{start_dt}_to_{end_dt}.csv", buf.getvalue())
            return True

        if export_fmt == "expenses_csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["Expense Number", "Date", "Category", "Party", "Ref #", "With GST", "Subtotal", "GST", "Total", "Payment Mode", "Status"])
            for e in expenses:
                writer.writerow([e["expense_number"], e["expense_date"], e["category"], e["party_name"], e["original_invoice_no"], "Yes" if e["with_gst"] else "No", e["subtotal"], e["gst_amount"], e["total_amount"], e["payment_mode"], e["payment_status"]])
            handler.send_csv(f"vanyabill_expenses_{start_dt}_to_{end_dt}.csv", buf.getvalue())
            return True

        historical_bills = [b for b in bills if b.get("is_historical")]
        collected_total = sum(float(b.get("amount_received") or 0) for b in bills)
        pending_total = sum(max(0.0, float(b.get("grand_total") or 0) - float(b.get("amount_received") or 0)) for b in bills)

        sales_vouchers = rows_to_list(
            conn.execute(
                "SELECT * FROM sales_vouchers WHERE voucher_date >= ? AND voucher_date <= ? ORDER BY voucher_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )
        purchase_vouchers = rows_to_list(
            conn.execute(
                "SELECT * FROM purchase_vouchers WHERE voucher_date >= ? AND voucher_date <= ? ORDER BY voucher_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )
        payments_in = rows_to_list(
            conn.execute(
                "SELECT * FROM payments_in WHERE payment_date >= ? AND payment_date <= ? ORDER BY payment_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )
        payments_out = rows_to_list(
            conn.execute(
                "SELECT * FROM payments_out WHERE payment_date >= ? AND payment_date <= ? ORDER BY payment_date DESC, id DESC",
                (start_dt, end_dt),
            ).fetchall()
        )

        # HSN-wise summary across period bills
        hsn_buckets: dict[str, dict] = {}
        bill_cogs: dict[int, float] = defaultdict(float)
        if bills:
            bill_ids = [b["id"] for b in bills]
            b_items = rows_to_list(
                conn.execute(
                    f"""SELECT bi.*, COALESCE(NULLIF(p.purchase_price, 0), p.b2b_price, p.b2c_price, 0) AS ref_cost
                        FROM bill_items bi LEFT JOIN products p ON p.id = bi.product_id
                        WHERE bi.bill_id IN ({','.join(['?'] * len(bill_ids))})""",
                    bill_ids,
                ).fetchall()
            )
            bill_map = {int(b["id"]): b for b in bills}
            for bi in b_items:
                bid = int(bi["bill_id"])
                bill_cogs[bid] += round(float(bi.get("ref_cost") or 0) * float(bi.get("qty") or 0), 2)
                b_parent = bill_map.get(bid, {})
                hsn = (bi.get("hsn_code") or "UNCLASSIFIED").strip() or "UNCLASSIFIED"
                rate = round(float(bi.get("gst_rate") or 0), 2)
                key = f"{hsn}|{rate}"
                bucket = hsn_buckets.setdefault(key, {"hsn_code": hsn, "description": bi.get("item_name") or "", "gst_rate": rate, "qty": 0, "taxable": 0.0, "cgst": 0.0, "sgst": 0.0, "igst": 0.0, "total": 0.0})
                qty = float(bi.get("qty") or 0)
                gst_amt = round(float(bi.get("gst_amount") or 0), 2)
                taxable = round(float(bi.get("line_total") or 0) - gst_amt, 2)
                is_inter = float(b_parent.get("igst_total") or 0) > 0
                bucket["qty"] += qty
                bucket["taxable"] += taxable
                bucket["cgst"] += 0.0 if is_inter else round(gst_amt / 2.0, 2)
                bucket["sgst"] += 0.0 if is_inter else round(gst_amt - gst_amt / 2.0, 2)
                bucket["igst"] += gst_amt if is_inter else 0.0
                bucket["total"] += round(float(bi.get("line_total") or 0), 2)

        sales_ret_cn = [v for v in sales_vouchers if v["voucher_type"] in ("SALES_RETURN", "CREDIT_NOTE")]
        purch_ret_dn = [v for v in purchase_vouchers if v["voucher_type"] in ("PURCHASE_RETURN", "DEBIT_NOTE")]

        if export_fmt == "gstr1_json":
            gstr1_payload = {
                "gstin": (conn.execute("SELECT value FROM settings WHERE key='business_gstin'").fetchone() or {"value": ""})["value"],
                "period": f"{start_dt}_to_{end_dt}",
                "b2b": [
                    {"ctin": b["customer_gstin"], "inum": b["bill_number"], "idt": b["bill_date"], "val": round(b["grand_total"], 2), "pos": b["customer_state"], "txval": round(b["subtotal"], 2), "igst": round(b.get("igst_total") or 0, 2), "cgst": round(b.get("cgst_total") or 0, 2), "sgst": round(b.get("sgst_total") or 0, 2)}
                    for b in bills if b["bill_type"] == "B2B" and (b.get("customer_gstin") or "").strip()
                ],
                "b2c": [{"inum": b["bill_number"], "idt": b["bill_date"], "pos": b["customer_state"], "txval": round(b["subtotal"], 2), "gst": round(b["gst_total"], 2), "val": round(b["grand_total"], 2)} for b in bills if b["bill_type"] != "B2B"],
                "cdnr": [{"nt_num": v["voucher_number"], "nt_dt": v["voucher_date"], "party": v["customer_name"], "ctin": v.get("customer_gstin") or "", "val": round(v["grand_total"], 2), "gst": round(v["gst_total"], 2)} for v in sales_ret_cn],
                "hsn": list(hsn_buckets.values()),
            }
            body_bytes = json.dumps(gstr1_payload, indent=2).encode("utf-8")
            handler.send_response(200)
            handler.send_header("Content-Type", "application/json; charset=utf-8")
            handler.send_header("Content-Disposition", f'attachment; filename="gstr1_{start_dt}_to_{end_dt}.json"')
            handler.send_header("Content-Length", str(len(body_bytes)))
            handler.end_headers()
            handler.wfile.write(body_bytes)
            return True

        sr_total = round(sum(float(v["grand_total"] or 0) for v in sales_ret_cn), 2)
        sr_gst = round(sum(float(v["gst_total"] or 0) for v in sales_ret_cn), 2)
        pr_total = round(sum(float(v["grand_total"] or 0) for v in purch_ret_dn), 2)
        pr_gst = round(sum(float(v["gst_total"] or 0) for v in purch_ret_dn), 2)
        elig_exp_itc = round(sum(float(e["gst_amount"] or 0) for e in expenses if (e.get("itc_eligibility") or "ELIGIBLE") == "ELIGIBLE"), 2)
        inelig_exp_itc = round(sum(float(e["gst_amount"] or 0) for e in expenses if (e.get("itc_eligibility") or "ELIGIBLE") != "ELIGIBLE"), 2)

        closing_stock_val = round(conn.execute("SELECT COALESCE(SUM(MAX(0, stock_qty) * CASE WHEN purchase_price > 0 THEN purchase_price ELSE b2c_price END), 0) FROM products").fetchone()[0], 2)
        total_sales_gross = round(b2b_total + b2c_total, 2)
        net_tax_payable = round(max(0.0, gst_total - sr_gst), 2)
        net_tax_receivable = round(purchase_gst_itc + elig_exp_itc - pr_gst, 2)
        gross_profit = round((total_sales_gross - sr_total) - (purchases_total - pr_total) - net_tax_payable + net_tax_receivable, 2)
        net_profit = round(gross_profit - expenses_total, 2)

        exp_by_cat: dict[str, float] = defaultdict(float)
        for e in expenses:
            exp_by_cat[e["category"]] += round(float(e["total_amount"] or 0), 2)

        from vanyabill.routes_finance import compute_cash_bank_snapshot
        cb_snap = compute_cash_bank_snapshot(conn)
        cash_in_hand = round(sum(a["current_balance"] for a in cb_snap["accounts"] if a["account_type"] == "CASH"), 2)
        cash_in_bank = round(sum(a["current_balance"] for a in cb_snap["accounts"] if a["account_type"] == "BANK"), 2)
        all_recv = round(conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_received - COALESCE(settlement_discount, 0))), 0) FROM bills WHERE COALESCE(status, 'ACTIVE') != 'CANCELLED'").fetchone()[0], 2)
        all_pay = round(conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_paid - COALESCE(settlement_discount, 0))), 0) FROM purchase_invoices").fetchone()[0], 2)

        daybook = []
        for b in bills:
            daybook.append({"date": b["bill_date"], "party_name": b["customer_name"], "txn_type": "Sales Invoice", "txn_no": b["bill_number"], "total_amount": b["grand_total"], "money_in": b["amount_received"], "money_out": 0.0, "balance": max(0.0, round(b["grand_total"] - b["amount_received"], 2))})
        for pi in payments_in:
            daybook.append({"date": pi["payment_date"], "party_name": pi["customer_name"], "txn_type": "Payment In", "txn_no": pi["payment_number"], "total_amount": pi["amount_received"], "money_in": pi["amount_received"], "money_out": 0.0, "balance": 0.0})
        for sv in sales_vouchers:
            daybook.append({"date": sv["voucher_date"], "party_name": sv["customer_name"], "txn_type": sv["voucher_type"].replace("_", " ").title(), "txn_no": sv["voucher_number"], "total_amount": sv["grand_total"], "money_in": 0.0, "money_out": 0.0, "balance": sv["grand_total"]})
        for p in purchases:
            daybook.append({"date": p["purchase_date"], "party_name": p["supplier_name"], "txn_type": "Purchase Invoice", "txn_no": p["purchase_number"], "total_amount": p["grand_total"], "money_in": 0.0, "money_out": p["amount_paid"], "balance": max(0.0, round(p["grand_total"] - p["amount_paid"], 2))})
        for po in payments_out:
            daybook.append({"date": po["payment_date"], "party_name": po["supplier_name"], "txn_type": "Payment Out", "txn_no": po["payment_number"], "total_amount": po["amount"], "money_in": 0.0, "money_out": po["amount"], "balance": 0.0})
        for ex in expenses:
            daybook.append({"date": ex["expense_date"], "party_name": ex.get("party_name") or ex["category"], "txn_type": "Expense", "txn_no": ex["expense_number"], "total_amount": ex["total_amount"], "money_in": 0.0, "money_out": ex["total_amount"] if ex["payment_status"] != "UNPAID" else 0.0, "balance": ex["total_amount"] if ex["payment_status"] == "UNPAID" else 0.0})
        daybook.sort(key=lambda x: str(x["date"] or ""), reverse=True)

        bill_profit = []
        for b in bills:
            if b.get("is_historical"):
                continue
            cogs = round(bill_cogs.get(int(b["id"]), 0.0), 2)
            ops = round(float(b.get("delivery_cost") or 0) + float(b.get("label_printing_cost") or 0), 2)
            sales_ex = round(max(0.0, float(b.get("grand_total") or 0) - float(b.get("gst_total") or 0)), 2)
            np = round(sales_ex - cogs - ops, 2)
            bill_profit.append({"id": b["id"], "bill_date": b["bill_date"], "bill_number": b["bill_number"], "customer_name": b["customer_name"], "sales_amount": sales_ex, "cogs_amount": cogs, "operating_costs": ops, "net_profit": np, "margin_pct": round((np / sales_ex * 100.0) if sales_ex > 0 else 0.0, 1)})

        handler.send_json({
            "period": period,
            "start_date": start_dt,
            "end_date": end_dt,
            "summary": {
                "total_bills": len(bills),
                "b2b_count": sum(1 for b in bills if b["bill_type"] == "B2B"),
                "b2c_count": sum(1 for b in bills if b["bill_type"] == "B2C"),
                "b2b_revenue": round(b2b_total, 2),
                "b2c_revenue": round(b2c_total, 2),
                "total_revenue": total_sales_gross,
                "collected_total": round(collected_total, 2),
                "pending_total": round(pending_total, 2),
                "gst_collected": round(gst_total, 2),
                "imported_sales_count": len(historical_bills),
                "imported_sales_total": round(sum(float(b.get("grand_total") or 0) for b in historical_bills), 2),
                "purchases_count": len(purchases),
                "purchases_total": round(purchases_total, 2),
                "purchase_gst_itc": round(purchase_gst_itc, 2),
                "expenses_count": len(expenses),
                "expenses_total": round(expenses_total, 2),
                "expense_gst_itc": round(expense_gst_itc, 2),
                "net_gst_liability": round(gst_total - purchase_gst_itc - elig_exp_itc, 2),
                "delivery_billed": round(delivery_total, 2),
                "label_cost_billed": round(label_billed, 2),
                "manufacturer_label_spend": round(mfg_total, 2),
            },
            "bills": bills,
            "purchases": purchases,
            "expenses": expenses,
            "stock_movements": ledger,
            "manufacturer_costs": mfg_costs,
            "gstr1": {
                "sales": bills,
                "credit_notes": sales_ret_cn,
                "debit_notes": purch_ret_dn,
                "hsn_summary": sorted(hsn_buckets.values(), key=lambda x: x["total"], reverse=True),
            },
            "gstr2": {"purchases": purchases, "purchase_returns": purch_ret_dn},
            "gstr3b": {
                "outward_taxable": round(sum(float(b["subtotal"] or 0) for b in bills if float(b["gst_total"] or 0) > 0), 2),
                "outward_gst": round(gst_total, 2),
                "outward_exempt": round(sum(float(b["subtotal"] or 0) for b in bills if float(b["gst_total"] or 0) <= 0), 2),
                "interstate_unregistered": round(sum(float(b["grand_total"] or 0) for b in bills if float(b.get("igst_total") or 0) > 0 and not (b.get("customer_gstin") or "").strip()), 2),
                "itc_available": round(purchase_gst_itc + elig_exp_itc, 2),
                "itc_ineligible": round(inelig_exp_itc, 2),
                "net_gst_payable": round(gst_total - sr_gst - purchase_gst_itc - elig_exp_itc + pr_gst, 2),
            },
            "profit_loss": {
                "sales": total_sales_gross,
                "sales_returns": sr_total,
                "purchases": round(purchases_total, 2),
                "purchase_returns": pr_total,
                "tax_payable": net_tax_payable,
                "tax_receivable": net_tax_receivable,
                "closing_stock": closing_stock_val,
                "gross_profit": gross_profit,
                "expenses": round(expenses_total, 2),
                "expenses_by_category": [{"category": k, "amount": round(v, 2)} for k, v in sorted(exp_by_cat.items())],
                "net_profit": net_profit,
            },
            "balance_sheet": {
                "liabilities": {"accounts_payable": all_pay, "tax_payable": net_tax_payable, "net_income": net_profit, "total": round(all_pay + net_tax_payable + net_profit, 2)},
                "assets": {"accounts_receivable": all_recv, "inventory": closing_stock_val, "cash_in_hand": cash_in_hand, "cash_in_bank": cash_in_bank, "tax_receivable": max(0.0, net_tax_receivable), "total": round(all_recv + closing_stock_val + cash_in_hand + cash_in_bank + max(0.0, net_tax_receivable), 2)},
            },
            "daybook": daybook,
            "bill_profit": bill_profit,
        })
        return True

    if path == "/api/dashboard":
        if not authorize(handler, user, "dashboard"):
            return True
        active_where = "COALESCE(status, 'ACTIVE') != 'CANCELLED'"
        total_bills = conn.execute(f"SELECT COUNT(*) FROM bills WHERE {active_where}").fetchone()[0]
        b2b_rev = conn.execute(f"SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE {active_where} AND bill_type='B2B'").fetchone()[0]
        b2c_rev = conn.execute(f"SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE {active_where} AND bill_type='B2C'").fetchone()[0]
        to_collect = conn.execute(
            f"SELECT COALESCE(SUM(MAX(0, grand_total - amount_received - COALESCE(settlement_discount, 0))), 0) FROM bills WHERE {active_where} AND payment_status IN ('UNPAID', 'PARTIAL')"
        ).fetchone()[0]
        delivered_to_collect = conn.execute(
            f"SELECT COALESCE(SUM(MAX(0, grand_total - amount_received - COALESCE(settlement_discount, 0))), 0) FROM bills WHERE {active_where} AND delivery_status='DELIVERED' AND payment_status IN ('UNPAID', 'PARTIAL')"
        ).fetchone()[0]
        total_collected = conn.execute(
            f"SELECT COALESCE(SUM(amount_received), 0) FROM bills WHERE {active_where}"
        ).fetchone()[0]
        paid_bill_count = conn.execute(
            f"SELECT COUNT(*) FROM bills WHERE {active_where} AND payment_status = 'PAID'"
        ).fetchone()[0]
        partial_bill_count = conn.execute(
            f"SELECT COUNT(*) FROM bills WHERE {active_where} AND payment_status = 'PARTIAL'"
        ).fetchone()[0]
        unpaid_bill_count = conn.execute(
            f"SELECT COUNT(*) FROM bills WHERE {active_where} AND payment_status = 'UNPAID'"
        ).fetchone()[0]
        unpromoted_cnt, unpromoted_tot, unpromoted_rec, unpromoted_rem = conn.execute(
            """SELECT COUNT(*), COALESCE(SUM(amount), 0), COALESCE(SUM(MAX(0, amount - remaining_amount)), 0), COALESCE(SUM(MAX(0, remaining_amount)), 0)
               FROM imported_sales_summaries
               WHERE id NOT IN (SELECT source_summary_id FROM bills WHERE source_summary_id IS NOT NULL)
                 AND invoice_number NOT IN (SELECT bill_number FROM bills)"""
        ).fetchone()
        total_collected += unpromoted_rec
        to_collect += unpromoted_rem
        delivered_to_collect += unpromoted_rem
        historical_cnt, historical_tot = conn.execute(
            f"SELECT COUNT(*), COALESCE(SUM(grand_total), 0) FROM bills WHERE {active_where} AND COALESCE(is_historical, 0) = 1"
        ).fetchone()

        purchase_to_pay = conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_paid)), 0) FROM purchase_invoices WHERE payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
        expense_unpaid = conn.execute("SELECT COALESCE(SUM(total_amount), 0) FROM expenses WHERE payment_status = 'UNPAID'").fetchone()[0]
        mfg_unbilled = conn.execute("SELECT COALESCE(SUM(amount), 0) FROM manufacturer_costs WHERE billed_to_client = 0").fetchone()[0]
        to_pay = purchase_to_pay + expense_unpaid + mfg_unbilled
        purchase_total = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM purchase_invoices").fetchone()[0]
        expense_total = conn.execute("SELECT COALESCE(SUM(total_amount), 0) FROM expenses").fetchone()[0]
        pending_orders = conn.execute("SELECT COUNT(*) FROM client_orders WHERE status='PENDING'").fetchone()[0]
        latest_txns = rows_to_list(
            conn.execute(
                f"""SELECT id, bill_date, due_date, bill_type, bill_number, customer_name, grand_total, amount_received, payment_status, delivery_status, public_token
                    FROM bills WHERE {active_where} ORDER BY bill_date DESC, id DESC LIMIT 8"""
            ).fetchall()
        )
        low_stock = rows_to_list(
            conn.execute(
                "SELECT id, sku, name, stock_qty, reserved_qty, (stock_qty - reserved_qty) AS available_qty, low_stock_threshold FROM products WHERE is_active=1 AND (stock_qty - reserved_qty) <= low_stock_threshold"
            ).fetchall()
        )

        # Monthly Sales vs Purchases & Expenses series (last 6 active months)
        month_buckets: dict[str, dict] = {}
        for mrow in conn.execute(
            f"SELECT substr(bill_date, 1, 7) AS m, COALESCE(SUM(grand_total), 0) AS tot FROM bills WHERE {active_where} AND length(bill_date) >= 7 GROUP BY m"
        ).fetchall():
            month_buckets.setdefault(mrow["m"], {"month": mrow["m"], "sales": 0.0, "purchases": 0.0, "expenses": 0.0})["sales"] = round(float(mrow["tot"]), 2)
        for mrow in conn.execute(
            "SELECT substr(purchase_date, 1, 7) AS m, COALESCE(SUM(grand_total), 0) AS tot FROM purchase_invoices WHERE length(purchase_date) >= 7 GROUP BY m"
        ).fetchall():
            month_buckets.setdefault(mrow["m"], {"month": mrow["m"], "sales": 0.0, "purchases": 0.0, "expenses": 0.0})["purchases"] = round(float(mrow["tot"]), 2)
        for mrow in conn.execute(
            "SELECT substr(expense_date, 1, 7) AS m, COALESCE(SUM(total_amount), 0) AS tot FROM expenses WHERE length(expense_date) >= 7 GROUP BY m"
        ).fetchall():
            month_buckets.setdefault(mrow["m"], {"month": mrow["m"], "sales": 0.0, "purchases": 0.0, "expenses": 0.0})["expenses"] = round(float(mrow["tot"]), 2)

        sorted_months = sorted(month_buckets.keys())[-6:]
        series = []
        for ym in sorted_months:
            try:
                lbl = datetime.strptime(ym + "-01", "%Y-%m-%d").strftime("%b '%y")
            except ValueError:
                lbl = ym
            entry = month_buckets[ym]
            series.append({"month": ym, "label": lbl, "sales": entry["sales"], "purchases": entry["purchases"], "expenses": entry["expenses"]})

        # Daily (7 days) & Weekly (4 weeks) series anchored to latest activity if current 28 days are empty
        today_dt = datetime.now().date()
        recent_since = (today_dt - timedelta(days=27)).strftime("%Y-%m-%d")
        recent_cnt = conn.execute(
            f"SELECT COUNT(*) FROM bills WHERE {active_where} AND bill_date >= ?",
            (recent_since,),
        ).fetchone()[0] + conn.execute(
            "SELECT COUNT(*) FROM purchase_invoices WHERE purchase_date >= ?",
            (recent_since,),
        ).fetchone()[0] + conn.execute(
            "SELECT COUNT(*) FROM expenses WHERE expense_date >= ?",
            (recent_since,),
        ).fetchone()[0]
        anchor_dt = today_dt
        if recent_cnt == 0:
            latest_row = conn.execute(
                f"SELECT MAX(bill_date) AS mx FROM bills WHERE {active_where} AND length(bill_date) = 10"
            ).fetchone()
            if latest_row and latest_row["mx"]:
                try:
                    anchor_dt = datetime.strptime(latest_row["mx"], "%Y-%m-%d").date()
                except ValueError:
                    anchor_dt = today_dt

        d_start_iso = (anchor_dt - timedelta(days=6)).strftime("%Y-%m-%d")
        d_end_iso = anchor_dt.strftime("%Y-%m-%d")
        daily_sales = {
            r["bill_date"]: (round(float(r["tot"]), 2), int(r["cnt"]))
            for r in conn.execute(
                f"SELECT bill_date, COALESCE(SUM(grand_total), 0) AS tot, COUNT(*) AS cnt FROM bills WHERE {active_where} AND bill_date >= ? AND bill_date <= ? GROUP BY bill_date",
                (d_start_iso, d_end_iso),
            ).fetchall()
        }
        daily_purch = {
            r["purchase_date"]: round(float(r["tot"]), 2)
            for r in conn.execute(
                "SELECT purchase_date, COALESCE(SUM(grand_total), 0) AS tot FROM purchase_invoices WHERE purchase_date >= ? AND purchase_date <= ? GROUP BY purchase_date",
                (d_start_iso, d_end_iso),
            ).fetchall()
        }
        daily_exp = {
            r["expense_date"]: round(float(r["tot"]), 2)
            for r in conn.execute(
                "SELECT expense_date, COALESCE(SUM(total_amount), 0) AS tot FROM expenses WHERE expense_date >= ? AND expense_date <= ? GROUP BY expense_date",
                (d_start_iso, d_end_iso),
            ).fetchall()
        }
        daily_series = []
        for offset in range(6, -1, -1):
            d_dt = anchor_dt - timedelta(days=offset)
            d_iso = d_dt.strftime("%Y-%m-%d")
            s_val, s_cnt = daily_sales.get(d_iso, (0.0, 0))
            daily_series.append({
                "date": d_iso,
                "label": d_dt.strftime("%a %d"),
                "sales": s_val,
                "purchases": daily_purch.get(d_iso, 0.0),
                "expenses": daily_exp.get(d_iso, 0.0),
                "count": s_cnt,
            })

        weekly_series = []
        for w_idx in range(3, -1, -1):
            w_end = anchor_dt - timedelta(days=w_idx * 7)
            w_start = w_end - timedelta(days=6)
            ws, we = w_start.strftime("%Y-%m-%d"), w_end.strftime("%Y-%m-%d")
            w_row = conn.execute(
                f"SELECT COALESCE(SUM(grand_total), 0) AS tot, COUNT(*) AS cnt FROM bills WHERE {active_where} AND bill_date >= ? AND bill_date <= ?",
                (ws, we),
            ).fetchone()
            wp_row = conn.execute(
                "SELECT COALESCE(SUM(grand_total), 0) AS tot FROM purchase_invoices WHERE purchase_date >= ? AND purchase_date <= ?",
                (ws, we),
            ).fetchone()
            we_row = conn.execute(
                "SELECT COALESCE(SUM(total_amount), 0) AS tot FROM expenses WHERE expense_date >= ? AND expense_date <= ?",
                (ws, we),
            ).fetchone()
            weekly_series.append({
                "start": ws,
                "end": we,
                "label": w_start.strftime("%d %b"),
                "sales": round(float(w_row["tot"] or 0), 2),
                "purchases": round(float(wp_row["tot"] or 0), 2),
                "expenses": round(float(we_row["tot"] or 0), 2),
                "count": int(w_row["cnt"] or 0),
            })

        handler.send_json({
            "total_bills": total_bills + unpromoted_cnt,
            "b2b_revenue": round(b2b_rev, 2),
            "b2c_revenue": round(b2c_rev, 2),
            "total_sales": round(b2b_rev + b2c_rev + unpromoted_tot, 2),
            "to_collect": round(to_collect, 2),
            "delivered_to_collect": round(delivered_to_collect, 2),
            "to_pay": round(to_pay, 2),
            "purchase_to_pay": round(purchase_to_pay, 2),
            "purchase_total": round(purchase_total, 2),
            "expense_total": round(expense_total, 2),
            "total_collected": round(total_collected, 2),
            "paid_bill_count": paid_bill_count,
            "partial_bill_count": partial_bill_count,
            "unpaid_bill_count": unpaid_bill_count,
            "imported_sales_count": historical_cnt + unpromoted_cnt,
            "imported_sales_total": round(historical_tot + unpromoted_tot, 2),
            "pending_orders": pending_orders,
            "latest_transactions": latest_txns,
            "low_stock_items": low_stock,
            "sales_vs_purchases_series": series,
            "daily_sales_series": daily_series,
            "weekly_sales_series": weekly_series,
            "collection_breakdown": {
                "collected": round(total_collected, 2),
                "to_collect": round(to_collect, 2),
                "paid_count": paid_bill_count,
                "partial_count": partial_bill_count,
                "unpaid_count": unpaid_bill_count,
            },
            "last_updated": now_iso(),
        })
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/settings":
        if not authorize(handler, user, "settings"):
            return True
        from vanyabill.routes_finance import log_audit
        for k, v in body.items():
            if k in ALLOWED_SETTINGS:
                conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (k, str(v)))
        log_audit(conn, user, "Settings Updated", ", ".join(k for k in body.keys() if k in ALLOWED_SETTINGS))
        handler.send_json({"ok": True})
        return True

    if path == "/api/manufacturer-costs":
        if not authorize(handler, user, "expenses"):
            return True
        mfg = (body.get("manufacturer_name") or "").strip()
        desc = (body.get("description") or "").strip()
        amt = float(body.get("amount") or 0)
        if not mfg or not desc or amt <= 0:
            handler.send_json({"error": "Manufacturer name, description, and positive amount are required"}, 400)
            return True
        cur = conn.execute(
            """INSERT INTO manufacturer_costs(manufacturer_name, invoice_number, cost_type, description, amount, cost_date, client_name, billed_to_client, notes, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                mfg,
                body.get("invoice_number") or "",
                body.get("cost_type") or "One-Time Label Printing",
                desc,
                amt,
                body.get("cost_date") or today_str(),
                body.get("client_name") or "",
                1 if body.get("billed_to_client") else 0,
                body.get("notes") or "",
                now_iso(),
            ),
        )
        handler.send_json({"id": cur.lastrowid}, 201)
        return True

    return False
