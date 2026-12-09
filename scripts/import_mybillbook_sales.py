#!/usr/bin/env python3
"""Import myBillBook invoice-summary CSV exports into the local history table."""

import csv
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import app  # noqa: E402


IMPORT_DIR = ROOT / "data" / "imports"
EXPORTS = [
    "mybillbook_sales_2024-07-18_to_2025-01-17.csv",
    "mybillbook_sales_2025-01-18_to_2025-07-17.csv",
    "mybillbook_sales_2025-07-18_to_2026-01-17.csv",
]


def parse_date(value: str) -> str:
    value = (value or "").strip()
    if not value or value == "-":
        return ""
    for fmt in ("%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    return ""


def parse_amount(value: str) -> float:
    cleaned = re.sub(r"[^0-9.\-]", "", (value or "").replace(",", ""))
    return round(float(cleaned or 0), 2)


def read_export(path: Path):
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.reader(stream))
    header_index = next((i for i, row in enumerate(rows) if "Invoice No" in row), None)
    if header_index is None:
        raise ValueError(f"No invoice header found in {path.name}")
    headers = [value.strip() for value in rows[header_index]]
    for row in rows[header_index + 1 :]:
        if not row or not row[0].strip():
            continue
        values = dict(zip(headers, row))
        invoice_number = (values.get("Invoice No") or "").strip()
        invoice_date = parse_date(values.get("Invoice Date", ""))
        contact_name = (values.get("Contact Name") or "").strip()
        if not invoice_number or not invoice_date or not contact_name:
            continue
        yield {
            "invoice_number": invoice_number,
            "invoice_date": invoice_date,
            "contact_name": contact_name,
            "amount": parse_amount(values.get("Amount", "")),
            "remaining_amount": parse_amount(values.get("Remaining Amount", "")),
            "invoice_status": (values.get("Invoice Status") or "").strip(),
            "due_date": parse_date(values.get("Due Date", "")),
            "invoice_link": (values.get("Invoice Link") or "").strip(),
            "payment_type": (values.get("Payment Type") or "").strip(),
            "party_category": (values.get("Party Category") or "").strip(),
            "created_by": (values.get("Created by") or "").strip(),
            "source_file": path.name,
        }


def main() -> None:
    app.init_db()
    IMPORT_DIR.mkdir(parents=True, exist_ok=True)
    now = app.now_iso()
    conn = app.get_db()
    inserted = 0
    try:
        conn.execute("BEGIN IMMEDIATE")
        for filename in EXPORTS:
            path = IMPORT_DIR / filename
            if not path.is_file():
                raise FileNotFoundError(f"Missing export: {path}")
            for record in read_export(path):
                conn.execute(
                    """INSERT INTO imported_sales_summaries(
                           invoice_number, invoice_date, contact_name, amount, remaining_amount,
                           invoice_status, due_date, invoice_link, payment_type, party_category,
                           created_by, source_file, imported_at
                       ) VALUES (
                           :invoice_number, :invoice_date, :contact_name, :amount, :remaining_amount,
                           :invoice_status, :due_date, :invoice_link, :payment_type, :party_category,
                           :created_by, :source_file, :imported_at
                       ) ON CONFLICT(invoice_number) DO UPDATE SET
                           invoice_date=excluded.invoice_date,
                           contact_name=excluded.contact_name,
                           amount=excluded.amount,
                           remaining_amount=excluded.remaining_amount,
                           invoice_status=excluded.invoice_status,
                           due_date=excluded.due_date,
                           invoice_link=excluded.invoice_link,
                           payment_type=excluded.payment_type,
                           party_category=excluded.party_category,
                           created_by=excluded.created_by,
                           source_file=excluded.source_file,
                           imported_at=excluded.imported_at""",
                    {**record, "imported_at": now},
                )
                inserted += 1
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()
    verify = app.get_db()
    try:
        result = verify.execute(
            "SELECT COUNT(*), MIN(invoice_date), MAX(invoice_date), COALESCE(SUM(amount), 0) FROM imported_sales_summaries"
        ).fetchone()
        print(
            f"Processed {inserted} exported rows; local imported history has {result[0]} unique invoices "
            f"from {result[1]} through {result[2]} (amount total {result[3]:.2f})."
        )
    finally:
        verify.close()


if __name__ == "__main__":
    main()
