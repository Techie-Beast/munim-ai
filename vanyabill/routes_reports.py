"""Dashboard, reports, manufacturer costs, and settings API handlers."""

from __future__ import annotations

import csv
import io
import sqlite3
from datetime import datetime, timedelta

from vanyabill.db import now_iso, rows_to_list, today_str

ALLOWED_SETTINGS = {
    "business_name", "brand_name", "business_address", "business_city", "business_pincode",
    "business_phone", "business_email", "business_gstin", "business_pan", "business_state",
    "gst_registered", "business_type", "industry_type", "registration_type",
    "enable_einvoicing", "enable_tds", "enable_tcs", "signature_data",
    "bank_account_name", "bank_ifsc", "bank_account_no", "bank_name", "upi_id", "terms_conditions",
    "invoice_prefix", "show_roadmap_modules", "gemini_api_key",
}


def resolve_date_range(period: str, start_date: str, end_date: str) -> tuple[str, str]:
    today = datetime.now().date()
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
        if user["role"] != "admin":
            settings.pop("gemini_api_key", None)
        handler.send_json({"settings": settings})
        return True

    if path == "/api/manufacturer-costs":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        rows = conn.execute("SELECT * FROM manufacturer_costs ORDER BY id DESC").fetchall()
        handler.send_json({"costs": rows_to_list(rows)})
        return True

    if path == "/api/reports":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        period = qs.get("period", ["monthly"])[0]
        start_date = qs.get("start_date", [""])[0]
        end_date = qs.get("end_date", [""])[0]
        btype = qs.get("type", ["ALL"])[0]
        export_fmt = qs.get("export", [""])[0]

        start_dt, end_dt = resolve_date_range(period, start_date, end_date)
        where = ["bill_date >= ? AND bill_date <= ?"]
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

        imported_in_period = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(amount), 0) FROM imported_sales_summaries WHERE invoice_date >= ? AND invoice_date <= ?",
            (start_dt, end_dt),
        ).fetchone()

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
                "total_revenue": round(b2b_total + b2c_total, 2),
                "gst_collected": round(gst_total, 2),
                "imported_sales_count": imported_in_period[0],
                "imported_sales_total": round(imported_in_period[1], 2),
                "purchases_count": len(purchases),
                "purchases_total": round(purchases_total, 2),
                "purchase_gst_itc": round(purchase_gst_itc, 2),
                "expenses_count": len(expenses),
                "expenses_total": round(expenses_total, 2),
                "expense_gst_itc": round(expense_gst_itc, 2),
                "net_gst_liability": round(gst_total - purchase_gst_itc - expense_gst_itc, 2),
                "delivery_billed": round(delivery_total, 2),
                "label_cost_billed": round(label_billed, 2),
                "manufacturer_label_spend": round(mfg_total, 2),
            },
            "bills": bills,
            "purchases": purchases,
            "expenses": expenses,
            "stock_movements": ledger,
            "manufacturer_costs": mfg_costs,
        })
        return True

    if path == "/api/dashboard":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        total_bills = conn.execute("SELECT COUNT(*) FROM bills").fetchone()[0]
        b2b_rev = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE bill_type='B2B'").fetchone()[0]
        b2c_rev = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE bill_type='B2C'").fetchone()[0]
        to_collect = conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_received)), 0) FROM bills WHERE delivery_status='DELIVERED' AND payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
        delivered_to_collect = conn.execute("SELECT COALESCE(SUM(grand_total - amount_received), 0) FROM bills WHERE delivery_status='DELIVERED' AND payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
        total_collected = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE payment_status = 'PAID'").fetchone()[0]
        paid_bill_count = conn.execute("SELECT COUNT(*) FROM bills WHERE payment_status = 'PAID'").fetchone()[0]
        imported_paid = conn.execute("SELECT COALESCE(SUM(MAX(0, amount - remaining_amount)), 0), COUNT(*) FROM imported_sales_summaries WHERE LOWER(invoice_status)='paid'").fetchone()
        total_collected += imported_paid[0]
        paid_bill_count += imported_paid[1]
        imported_sales_count, imported_sales_total = conn.execute("SELECT COUNT(*), COALESCE(SUM(amount), 0) FROM imported_sales_summaries").fetchone()
        purchase_to_pay = conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_paid)), 0) FROM purchase_invoices WHERE payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
        expense_unpaid = conn.execute("SELECT COALESCE(SUM(total_amount), 0) FROM expenses WHERE payment_status = 'UNPAID'").fetchone()[0]
        mfg_unbilled = conn.execute("SELECT COALESCE(SUM(amount), 0) FROM manufacturer_costs WHERE billed_to_client = 0").fetchone()[0]
        to_pay = purchase_to_pay + expense_unpaid + mfg_unbilled
        purchase_total = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM purchase_invoices").fetchone()[0]
        expense_total = conn.execute("SELECT COALESCE(SUM(total_amount), 0) FROM expenses").fetchone()[0]
        pending_orders = conn.execute("SELECT COUNT(*) FROM client_orders WHERE status='PENDING'").fetchone()[0]
        latest_txns = rows_to_list(
            conn.execute(
                "SELECT id, bill_date, bill_type, bill_number, customer_name, grand_total, payment_status, delivery_status, public_token FROM bills ORDER BY id DESC LIMIT 6"
            ).fetchall()
        )
        low_stock = rows_to_list(
            conn.execute(
                "SELECT id, sku, name, stock_qty, reserved_qty, (stock_qty - reserved_qty) AS available_qty, low_stock_threshold FROM products WHERE is_active=1 AND (stock_qty - reserved_qty) <= low_stock_threshold"
            ).fetchall()
        )
        handler.send_json({
            "total_bills": total_bills,
            "b2b_revenue": round(b2b_rev, 2),
            "b2c_revenue": round(b2c_rev, 2),
            "to_collect": round(to_collect, 2),
            "delivered_to_collect": round(delivered_to_collect, 2),
            "to_pay": round(to_pay, 2),
            "purchase_to_pay": round(purchase_to_pay, 2),
            "purchase_total": round(purchase_total, 2),
            "expense_total": round(expense_total, 2),
            "total_collected": round(total_collected, 2),
            "paid_bill_count": paid_bill_count,
            "imported_sales_count": imported_sales_count,
            "imported_sales_total": round(imported_sales_total, 2),
            "pending_orders": pending_orders,
            "latest_transactions": latest_txns,
            "low_stock_items": low_stock,
            "last_updated": now_iso(),
        })
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, path: str, body: dict) -> bool:
    if path == "/api/settings":
        for k, v in body.items():
            if k in ALLOWED_SETTINGS:
                conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (k, str(v)))
        handler.send_json({"ok": True})
        return True

    if path == "/api/manufacturer-costs":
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
