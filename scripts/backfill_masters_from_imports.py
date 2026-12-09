#!/usr/bin/env python3
"""Backfill unique Customers and Products from imported myBillBook PDF details.

Also optionally clears initial seeded demo bills/orders/products for go-live.
Idempotent: matches existing customers/products case-insensitively by name.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app  # noqa: E402


def make_sku(name: str, used: set[str]) -> str:
    words = re.findall(r"[A-Za-z0-9]+", name.upper())
    base = "-".join(words[:4])[:18] if words else "ITEM"
    candidate = base
    n = 2
    while candidate in used:
        suffix = f"-{n}"
        candidate = base[: 20 - len(suffix)] + suffix
        n += 1
    used.add(candidate)
    return candidate


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clear-demo", action="store_true", help="Remove seeded demo bills, orders, stock ledger, and demo VS-* SKUs")
    args = parser.parse_args()

    app.init_db()
    conn = app.get_db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if args.clear_demo:
            conn.execute("DELETE FROM bill_items")
            conn.execute("DELETE FROM bills")
            conn.execute("DELETE FROM client_order_items")
            conn.execute("DELETE FROM client_orders")
            conn.execute("DELETE FROM stock_ledger")
            conn.execute("DELETE FROM products WHERE sku IN ('VS-200ML-24', 'VS-250ML-24', 'VS-500ML-24', 'VS-1000ML-12')")
            for seq_key in ("b2b_seq", "b2c_seq", "order_seq", "quote_seq", "invoice_seq"):
                conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, '1')", (seq_key,))

        rows = conn.execute(
            """SELECT s.invoice_number, s.invoice_date, s.contact_name, d.details_json
               FROM imported_sales_summaries s
               JOIN imported_sales_invoice_details d ON d.summary_id = s.id
               ORDER BY s.invoice_date ASC, s.invoice_number ASC"""
        ).fetchall()

        buyers: dict[str, dict] = {}
        items: dict[str, dict] = {}
        for row in rows:
            details = json.loads(row["details_json"] or "{}")
            buyer = details.get("buyer") or {}
            b_name = (buyer.get("name") or row["contact_name"] or "").strip()
            if b_name:
                b_key = b_name.lower()
                cur = buyers.get(b_key, {
                    "name": b_name,
                    "gstin": "",
                    "phone": "",
                    "address": "",
                    "state": "Haryana",
                })
                if buyer.get("gstin"):
                    cur["gstin"] = buyer["gstin"].strip()
                if buyer.get("phone"):
                    cur["phone"] = buyer["phone"].strip()
                if buyer.get("address"):
                    cur["address"] = buyer["address"].strip()
                if buyer.get("place_of_supply"):
                    cur["state"] = buyer["place_of_supply"].strip()
                buyers[b_key] = cur

            for it in details.get("items") or []:
                iname = (it.get("name") or "").strip()
                if not iname:
                    continue
                ikey = iname.lower()
                cur_it = items.get(ikey, {
                    "name": iname,
                    "description": "",
                    "hsn_code": "",
                    "unit": "CASE",
                    "gst_rate": 0.0,
                    "unit_price": 0.0,
                })
                if it.get("description"):
                    cur_it["description"] = it["description"].strip()
                if it.get("hsn_code"):
                    cur_it["hsn_code"] = it["hsn_code"].strip()
                if it.get("unit"):
                    cur_it["unit"] = it["unit"].strip()
                if it.get("gst_rate") is not None and float(it["gst_rate"]) > 0:
                    cur_it["gst_rate"] = float(it["gst_rate"])
                if it.get("unit_price") is not None and float(it["unit_price"]) > 0:
                    cur_it["unit_price"] = float(it["unit_price"])
                items[ikey] = cur_it

        now = app.now_iso()
        existing_customers = {
            (r["company_name"] or r["name"]).strip().lower(): r["id"]
            for r in conn.execute("SELECT id, name, company_name FROM customers").fetchall()
        }
        existing_customers.update({
            r["name"].strip().lower(): r["id"]
            for r in conn.execute("SELECT id, name FROM customers").fetchall()
        })

        cust_added = 0
        for b_key, b in sorted(buyers.items()):
            if b_key in existing_customers:
                continue
            ctype = "B2B" if b["gstin"] else "B2C"
            conn.execute(
                """INSERT INTO customers(name, company_name, customer_type, phone, email, address, gstin, state, created_at)
                   VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)""",
                (b["name"], "", ctype, b["phone"], b["address"], b["gstin"], b["state"] or "Haryana", now),
            )
            cust_added += 1

        existing_products = {
            r["name"].strip().lower(): r["id"]
            for r in conn.execute("SELECT id, name FROM products").fetchall()
        }
        used_skus = {r["sku"] for r in conn.execute("SELECT sku FROM products").fetchall()}

        prod_added = 0
        for i_key, it in sorted(items.items()):
            if i_key in existing_products:
                continue
            sku = make_sku(it["name"], used_skus)
            price = round(float(it["unit_price"] or 0), 2)
            conn.execute(
                """INSERT INTO products(sku, name, description, category, unit, hsn_code, b2b_price, b2c_price, gst_rate, delivery_cost, stock_qty, reserved_qty, low_stock_threshold, is_active, created_at, updated_at)
                   VALUES (?, ?, ?, 'Beverages & Water', ?, ?, ?, ?, ?, 0, 0, 0, 10, 1, ?, ?)""",
                (sku, it["name"], it["description"], it["unit"] or "CASE", it["hsn_code"], price, price, float(it["gst_rate"] or 0), now, now),
            )
            prod_added += 1

        conn.execute("COMMIT")
        tot_cust = conn.execute("SELECT COUNT(*) FROM customers").fetchone()[0]
        tot_prod = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        print(f"Master backfill complete: added {cust_added} customers (total {tot_cust}), added {prod_added} products (total {tot_prod}).")
        return 0
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
