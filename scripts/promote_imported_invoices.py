"""Promote imported historical myBillBook invoices into first-class Billeez bills rows."""

from __future__ import annotations

import json
import secrets
import sys
from datetime import datetime, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from vanyabill.db import get_db, init_db, now_iso  # noqa: E402


def _parse_state(place_of_supply: str | None, fallback: str = "Haryana") -> str:
    raw = (place_of_supply or "").strip()
    if not raw:
        return fallback
    if "-" in raw:
        parts = raw.split("-", 1)
        if parts[1].strip():
            return parts[1].strip()
    return raw


def _default_due_date(invoice_date: str, existing_due: str | None, default_days: int = 7) -> str:
    due = (existing_due or "").strip()
    if due:
        return due
    try:
        dt = datetime.strptime(invoice_date, "%Y-%m-%d") + timedelta(days=default_days)
        return dt.strftime("%Y-%m-%d")
    except ValueError:
        return ""


def _build_customer_lookup(conn) -> tuple[dict[str, dict], dict[str, dict]]:
    by_name: dict[str, dict] = {}
    by_gstin: dict[str, dict] = {}
    for row in conn.execute("SELECT * FROM customers").fetchall():
        c = dict(row)
        for key in (c.get("name"), c.get("company_name")):
            norm = (key or "").strip().lower()
            if norm and norm not in by_name:
                by_name[norm] = c
        gstin = (c.get("gstin") or "").strip().upper()
        if gstin and gstin not in by_gstin:
            by_gstin[gstin] = c
    return by_name, by_gstin


def promote_all() -> dict[str, int]:
    init_db()
    conn = get_db()
    stats = {"scanned": 0, "inserted": 0, "skipped": 0, "items_inserted": 0}
    try:
        by_name, by_gstin = _build_customer_lookup(conn)
        due_row = conn.execute("SELECT value FROM settings WHERE key = 'default_due_days'").fetchone()
        default_days = int(due_row["value"]) if due_row and str(due_row["value"]).isdigit() else 7
        existing_numbers = {
            r["bill_number"] for r in conn.execute("SELECT bill_number FROM bills").fetchall()
        }
        existing_sources = {
            r["source_summary_id"]
            for r in conn.execute("SELECT source_summary_id FROM bills WHERE source_summary_id IS NOT NULL").fetchall()
        }

        rows = conn.execute(
            """SELECT s.*, d.details_json
               FROM imported_sales_summaries s
               LEFT JOIN imported_sales_invoice_details d ON d.summary_id = s.id
               ORDER BY s.invoice_date ASC, s.id ASC"""
        ).fetchall()

        now = now_iso()
        conn.execute("BEGIN IMMEDIATE")
        for row in rows:
            stats["scanned"] += 1
            sid = int(row["id"])
            inv_no = (row["invoice_number"] or "").strip()
            if sid in existing_sources or inv_no in existing_numbers:
                stats["skipped"] += 1
                continue

            details = {}
            if row["details_json"]:
                try:
                    details = json.loads(row["details_json"])
                except (TypeError, json.JSONDecodeError):
                    details = {}

            buyer = details.get("buyer") or {}
            taxes = details.get("taxes") or {}
            totals = details.get("totals") or {}
            items = details.get("items") or []

            contact_name = (buyer.get("name") or row["contact_name"] or "").strip() or "Walk-in Customer"
            buyer_gstin = (buyer.get("gstin") or "").strip().upper()
            matched = by_gstin.get(buyer_gstin) or by_name.get(contact_name.lower())
            customer_id = matched["id"] if matched else None
            customer_phone = (buyer.get("phone") or (matched["phone"] if matched else "") or "").strip()
            customer_email = (matched["email"] if matched else "") or ""
            customer_address = (buyer.get("address") or (matched["address"] if matched else "") or "").strip()
            customer_state = _parse_state(buyer.get("place_of_supply"), (matched["state"] if matched else "Haryana") or "Haryana")

            bill_type = "B2B" if buyer_gstin else (matched["customer_type"] if matched else "B2C")
            if bill_type not in ("B2B", "B2C"):
                bill_type = "B2C"

            grand_total = round(float(row["amount"] or 0), 2)
            remaining = round(max(0.0, float(row["remaining_amount"] or 0)), 2)
            amount_received = round(max(0.0, grand_total - remaining), 2)
            if (row["invoice_status"] or "").strip().lower() == "paid" or remaining <= 0.01:
                payment_status = "PAID"
                amount_received = grand_total
            elif amount_received > 0:
                payment_status = "PARTIAL"
            else:
                payment_status = "UNPAID"

            cgst = round(float(taxes.get("cgst_amount") or 0), 2)
            sgst = round(float(taxes.get("sgst_amount") or 0), 2)
            igst = round(float(taxes.get("igst_amount") or 0), 2)
            gst_total = round(cgst + sgst + igst, 2)
            if gst_total <= 0 and items:
                gst_total = round(sum(float(it.get("tax_amount") or 0) for it in items), 2)
                if customer_state.lower() != "haryana":
                    igst = gst_total
                else:
                    cgst = round(gst_total / 2.0, 2)
                    sgst = round(gst_total - cgst, 2)

            subtotal = round(float(taxes.get("taxable_amount") or 0), 2)
            if subtotal <= 0 and items:
                subtotal = round(
                    sum(float(it.get("line_total") or 0) - float(it.get("tax_amount") or 0) for it in items),
                    2,
                )

            delivery_cost = round(float(totals.get("delivery_charge") or 0), 2)
            round_off = round(float(totals.get("round_off") or 0), 2)
            bill_date = (row["invoice_date"] or "").strip()
            due_date = _default_due_date(bill_date, row["due_date"], default_days)
            delivered_at = f"{bill_date} 18:00:00" if bill_date else now
            pub_tok = secrets.token_urlsafe(12)
            otp = f"{secrets.randbelow(900000) + 100000}"

            cur = conn.execute(
                """INSERT INTO bills(
                       bill_number, bill_type, customer_id, customer_name, customer_phone,
                       customer_email, customer_address, customer_gstin, customer_state,
                       bill_date, due_date, subtotal, gst_total, cgst_total, sgst_total,
                       igst_total, delivery_cost, label_printing_cost, discount_amount,
                       additional_charges, round_off, grand_total, previous_balance,
                       total_balance, payment_status, amount_received, payment_mode,
                       status, is_historical, source_summary_id, delivery_status,
                       delivery_otp, delivery_confirmation_method, delivered_at,
                       notes, public_token, created_at
                   ) VALUES (
                       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0,
                       0, ?, ?, 0, ?, ?, ?, ?, 'ACTIVE', 1, ?, 'DELIVERED', ?,
                       'HISTORICAL_IMPORT', ?, ?, ?, ?
                   )""",
                (
                    inv_no,
                    bill_type,
                    customer_id,
                    contact_name,
                    customer_phone,
                    customer_email,
                    customer_address,
                    buyer_gstin,
                    customer_state,
                    bill_date,
                    due_date,
                    subtotal,
                    gst_total,
                    cgst,
                    sgst,
                    igst,
                    delivery_cost,
                    round_off,
                    grand_total,
                    max(0.0, round(grand_total - amount_received, 2)),
                    payment_status,
                    amount_received,
                    (row["payment_type"] or "Cash").strip() or "Cash",
                    sid,
                    otp,
                    delivered_at,
                    f"Migrated from {row['source_file']}".strip(),
                    pub_tok,
                    delivered_at,
                ),
            )
            bid = cur.lastrowid
            for it in items:
                qty = max(1, int(round(float(it.get("quantity") or 1))))
                line_total = round(float(it.get("line_total") or 0), 2)
                gst_amt = round(float(it.get("tax_amount") or 0), 2)
                unit_price = round(float(it.get("unit_price") or (line_total / qty)), 2)
                gst_rate = round(float(it.get("gst_rate") or 0), 2)
                conn.execute(
                    """INSERT INTO bill_items(
                           bill_id, product_id, sku, item_name, hsn_code, unit,
                           qty, unit_price, gst_rate, gst_amount, line_total
                       ) VALUES (?, NULL, '', ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        bid,
                        (it.get("name") or "Item").strip(),
                        (it.get("hsn_code") or "").strip(),
                        (it.get("unit") or "Unit").strip() or "Unit",
                        qty,
                        unit_price,
                        gst_rate,
                        gst_amt,
                        line_total,
                    ),
                )
                stats["items_inserted"] += 1

            existing_numbers.add(inv_no)
            existing_sources.add(sid)
            stats["inserted"] += 1

        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()
    return stats


if __name__ == "__main__":
    result = promote_all()
    print(json.dumps(result, indent=2))
