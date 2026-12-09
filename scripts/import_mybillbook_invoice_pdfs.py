#!/usr/bin/env python3
"""Import full myBillBook sales-invoice PDF details into local historical records.

Supports local PDF folders (using pure-Python PDF layout extraction or Poppler
pdftotext when available) as well as optional remote shared-link fetching.
Handles all observed myBillBook item table variants (Tax Invoice & Bill of Supply,
with or without HSN, Discount, and Tax columns).
"""

import argparse
import concurrent.futures
import csv
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import urllib.parse
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app  # noqa: E402
from vanyabill.pdf_extract import extract_pdf_text, find_pdftotext  # noqa: E402

PDF_STORE = ROOT / "data" / "imports" / "mybillbook_pdfs"
FAILURE_FILE = ROOT / "data" / "imports" / "mybillbook_invoice_pdf_failures.csv"
INVOICE_RE = re.compile(r"Invoice\s*No\.?\s*:?\s*(VT\s*/\s*IN\s*/\s*\d{2}-\d{2}\s*/\s*\d+)", re.I)


def normalize_invoice(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", value or "").upper()


def amount(value: str) -> float:
    return round(float((value or "0").replace(",", "")), 2)


def labelled_amount(lines: list[str], label: str) -> float | None:
    pattern = re.compile(label + r"\s*[:\-]?\s*₹?\s*(-?[\d,]+(?:\.\d+)?)", re.I)
    for line in lines:
        match = pattern.search(line)
        if match:
            return amount(match.group(1))
    return None


def text_after_label(lines: list[str], label: str) -> str:
    for line in lines:
        match = re.search(label + r"\s*:?\s*([^\t]+?)(?:\s{4,}|$)", line, re.I)
        if match and match.group(1).strip():
            return match.group(1).strip()
    return ""


def _build_item_regex(has_hsn: bool, has_disc: bool, has_tax: bool) -> re.Pattern[str]:
    parts = [r"^\s*(?P<name>.+?)"]
    if has_hsn:
        parts.append(r"(?P<hsn>\d{4,10}|-)")
    parts.append(r"(?P<qty>\d+(?:\.\d+)?)(?:\s+(?P<unit>[A-Za-z][A-Za-z0-9./_-]*))?")
    parts.append(r"(?P<rate>[\d,]+(?:\.\d+)?)")
    if has_disc:
        parts.append(r"(?P<disc>[\d,]+(?:\.\d+)?)")
    if has_tax:
        parts.append(r"(?P<tax>[\d,]+(?:\.\d+)?)")
    parts.append(r"(?P<total>[\d,]+(?:\.\d+)?)\s*$")
    return re.compile(r"\s+".join(parts))


def parse_invoice_text(text: str) -> dict:
    lines = [line.rstrip() for line in text.splitlines()]
    invoice_match = INVOICE_RE.search(text)
    if not invoice_match:
        raise ValueError("Invoice number was not found in the PDF")
    invoice_number = re.sub(r"\s+", "", invoice_match.group(1))

    date_match = re.search(r"Invoice\s*Date\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})", text, re.I)
    due_match = re.search(r"Due\s*Date\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})", text, re.I)

    seller_gstin = ""
    seller_pan = ""
    seller_phone = ""
    seller_email = ""
    seller_address = ""
    seller_name = ""
    bill_to_index = next((i for i, line in enumerate(lines) if re.search(r"\bBILL\s+TO\b", line, re.I)), -1)
    header_end = bill_to_index if bill_to_index >= 0 else min(20, len(lines))
    for line in lines[:header_end]:
        if not seller_gstin:
            match = re.search(r"GSTIN\s*:?\s*([0-9A-Z]{15})", line, re.I)
            seller_gstin = match.group(1) if match else ""
        if not seller_pan:
            match = re.search(r"PAN(?:\s+Number)?\s*:?\s*([A-Z]{5}\d{4}[A-Z])", line, re.I)
            seller_pan = match.group(1) if match else ""
        if not seller_phone:
            match = re.search(r"Mobile\s*:?\s*([+\d][+\d -]{7,})", line, re.I)
            seller_phone = re.sub(r"\s+", " ", match.group(1)).strip() if match else ""
        if not seller_email:
            match = re.search(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", line)
            seller_email = match.group(0) if match else ""
        if not seller_name and "Vanya Traders" in line:
            seller_name = "Vanya Traders"
        if not seller_address and re.search(r"Street|Sector|Colony|Faridabad", line, re.I) and "@" not in line:
            seller_address = line.strip()

    items_index = next(
        (i for i, line in enumerate(lines) if re.search(r"\bITEMS\b.*\bQTY\.?\b.*\bRATE\b.*\bAMOUNT\b", line, re.I)),
        -1,
    )
    items_header = lines[items_index] if items_index >= 0 else ""
    has_hsn = bool(re.search(r"\bHSN\b", items_header, re.I))
    has_disc = bool(re.search(r"\bDISC", items_header, re.I))
    has_tax = bool(re.search(r"\bTAX\b", items_header, re.I))
    item_re = _build_item_regex(has_hsn, has_disc, has_tax)

    buyer_name = ""
    buyer_gstin = ""
    buyer_pan = ""
    buyer_phone = ""
    buyer_address_parts: list[str] = []
    place_of_supply = ""
    ship_to = ""
    if bill_to_index >= 0:
        end_party = items_index if items_index > bill_to_index else min(len(lines), bill_to_index + 12)
        for line in lines[bill_to_index + 1 : end_party]:
            stripped = line.strip()
            if not stripped:
                continue
            if re.search(r"^Place\s+of\s+Supply\s*:", stripped, re.I):
                place_of_supply = re.split(r":", stripped, maxsplit=1)[1].strip()
                continue
            left_col = re.split(r"\s{4,}", stripped)[0].strip()
            if not left_col:
                continue
            if not buyer_name:
                buyer_name = left_col
                if "    " in stripped:
                    ship_to = stripped.split("    ")[-1].strip()
                continue
            g_m = re.search(r"GSTIN\s*:?\s*([0-9A-Z]{15})", left_col, re.I)
            if g_m:
                buyer_gstin = g_m.group(1).upper()
                continue
            p_m = re.search(r"PAN(?:\s+Number)?\s*:?\s*([A-Z]{5}\d{4}[A-Z])", left_col, re.I)
            if p_m:
                buyer_pan = p_m.group(1).upper()
                continue
            m_m = re.search(r"Mobile\s*:?\s*([+\d][+\d -]{7,})", left_col, re.I)
            if m_m:
                buyer_phone = re.sub(r"\s+", " ", m_m.group(1)).strip()
                continue
            buyer_address_parts.append(left_col)

    place_match = re.search(r"Place\s+of\s+Supply\s*:?\s*([^\n]+)", text, re.I)
    if place_match and not place_of_supply:
        place_of_supply = place_match.group(1).strip()

    subtotal_index = next((i for i, line in enumerate(lines) if re.search(r"\bSUBTOTAL\b", line, re.I)), len(lines))
    item_lines = lines[items_index + 1 : subtotal_index] if items_index >= 0 else []
    items: list[dict] = []
    for line in item_lines:
        match = item_re.match(line)
        if match:
            gd = match.groupdict()
            hsn_val = (gd.get("hsn") or "").strip()
            if hsn_val == "-":
                hsn_val = ""
            tax_amt = amount(gd["tax"]) if gd.get("tax") else 0.0
            disc_amt = amount(gd["disc"]) if gd.get("disc") else 0.0
            items.append({
                "name": gd["name"].strip(),
                "description": "",
                "hsn_code": hsn_val,
                "quantity": float(gd["qty"]),
                "unit": (gd["unit"] or "Unit").upper(),
                "unit_price": amount(gd["rate"]),
                "discount_amount": disc_amt,
                "tax_amount": tax_amt,
                "gst_rate": 0.0,
                "line_total": amount(gd["total"]),
            })
            continue
        if not items or not line.strip():
            continue
        pct_matches = re.findall(r"\((\d+(?:\.\d+)?)\s*%\)", line)
        if pct_matches:
            # When both discount% and GST% appear on the subline, GST% is the last parenthetical percentage when tax column exists
            if has_tax:
                items[-1]["gst_rate"] = float(pct_matches[-1])
            description = re.sub(r"\(\d+(?:\.\d+)?\s*%\)", "", line).strip()
            if description:
                items[-1]["description"] = (items[-1]["description"] + " " + description).strip()
        elif not re.search(r"BANK DETAILS|PAYMENT QR|TERMS AND CONDITIONS", line, re.I):
            items[-1]["description"] = (items[-1]["description"] + " " + line.strip()).strip()

    subtotal_quantity = None
    if subtotal_index < len(lines):
        qty_match = re.search(r"SUBTOTAL\s+([\d,]+(?:\.\d+)?)", lines[subtotal_index], re.I)
        if qty_match:
            subtotal_quantity = float(qty_match.group(1).replace(",", ""))
    subtotal_tax = labelled_amount(lines, r"SUBTOTAL(?:\s+[\d,]+(?:\.\d+)?)?")

    def rate_for(label: str) -> float | None:
        for line in lines:
            if re.search(label, line, re.I):
                match = re.search(r"@\s*(\d+(?:\.\d+)?)\s*%", line)
                if match:
                    return float(match.group(1))
        return None

    terms_index = next((i for i, line in enumerate(lines) if re.search(r"TERMS AND CONDITIONS", line, re.I)), -1)
    terms = []
    if terms_index >= 0:
        for line in lines[terms_index + 1 : terms_index + 6]:
            match = re.match(r"\s*\d+\.\s*(.+)", line)
            if match:
                terms.append(match.group(1).strip())

    bank = {
        "name": text_after_label(lines, r"Name"),
        "ifsc": text_after_label(lines, r"IFSC(?:\s+Code)?"),
        "account_number": text_after_label(lines, r"Account\s+No"),
        "bank_name": text_after_label(lines, r"Bank(?:\s+Name)?"),
    }
    upi_match = re.search(r"UPI\s+ID\s*:?\s*\n?\s*([^\s]+@[^\s]+)", text, re.I)
    words_match = re.search(r"Total\s+Amount\s*\(in\s+words\)\s*\n\s*([^\n]+)", text, re.I)

    parsed_date = datetime.strptime(date_match.group(1).replace("-", "/"), "%d/%m/%Y").date().isoformat() if date_match else ""
    parsed_due = datetime.strptime(due_match.group(1).replace("-", "/"), "%d/%m/%Y").date().isoformat() if due_match else ""
    return {
        "invoice_number": invoice_number,
        "invoice_date": parsed_date,
        "due_date": parsed_due,
        "seller": {
            "name": seller_name or "Vanya Traders",
            "address": seller_address,
            "phone": seller_phone,
            "email": seller_email,
            "gstin": seller_gstin,
            "pan": seller_pan,
        },
        "buyer": {
            "name": buyer_name,
            "gstin": buyer_gstin,
            "pan": buyer_pan,
            "phone": buyer_phone,
            "address": ", ".join(buyer_address_parts),
            "place_of_supply": place_of_supply,
            "ship_to": ship_to,
        },
        "items": items,
        "subtotal_quantity": subtotal_quantity,
        "subtotal_tax": subtotal_tax,
        "taxes": {
            "taxable_amount": labelled_amount(lines, r"Taxable\s+Amount"),
            "cgst_rate": rate_for(r"CGST"),
            "cgst_amount": labelled_amount(lines, r"CGST(?:\s*@\s*\d+(?:\.\d+)?\s*%)?"),
            "sgst_rate": rate_for(r"SGST"),
            "sgst_amount": labelled_amount(lines, r"SGST(?:\s*@\s*\d+(?:\.\d+)?\s*%)?"),
            "igst_rate": rate_for(r"IGST"),
            "igst_amount": labelled_amount(lines, r"IGST(?:\s*@\s*\d+(?:\.\d+)?\s*%)?"),
        },
        "totals": {
            "invoice_amount": labelled_amount(lines, r"Total\s+Amount(?!\s*\()"),
            "received_amount": labelled_amount(lines, r"Received\s+Amount"),
            "balance_amount": labelled_amount(lines, r"Balance"),
            "previous_balance": labelled_amount(lines, r"Previous\s+Balance"),
            "current_balance": labelled_amount(lines, r"Current\s+Balance"),
            "delivery_charge": labelled_amount(lines, r"Del(?:ivery)?"),
            "round_off": labelled_amount(lines, r"Round\s*Off"),
            "amount_in_words": words_match.group(1).strip() if words_match else "",
        },
        "bank_details": bank,
        "upi_id": upi_match.group(1).strip() if upi_match else "",
        "terms_and_conditions": terms,
    }


def safe_pdf_url(invoice_link: str) -> str:
    parsed = urllib.parse.urlsplit(invoice_link)
    if parsed.scheme != "https" or parsed.hostname not in {"mybillbook.in", "www.mybillbook.in"}:
        raise ValueError("Invoice link is not an allowed myBillBook HTTPS link")
    match = re.fullmatch(r"/i/([A-Za-z0-9_-]+)", parsed.path)
    if not match:
        raise ValueError("Invoice link does not use the expected shared-invoice route")
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "/api/i/cpp/pdf/" + match.group(1), parsed.query, ""))


def fetch_pdf(invoice_link: str) -> bytes:
    url = safe_pdf_url(invoice_link)
    result = subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--location", "--max-time", "45", "--max-filesize", "20000000", url],
        check=True,
        capture_output=True,
        timeout=50,
    )
    if not result.stdout.startswith(b"%PDF-"):
        raise ValueError("myBillBook returned a non-PDF response")
    return result.stdout


def stored_pdf_path(invoice_number: str) -> Path:
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", invoice_number).strip("_")
    return PDF_STORE / (safe_name + ".pdf")


def store_detail(conn: sqlite3.Connection, record: sqlite3.Row, pdf_path: Path, parsed: dict, source: str, force: bool) -> None:
    if normalize_invoice(record["invoice_number"]) != normalize_invoice(parsed["invoice_number"]):
        raise ValueError("PDF invoice number does not match the summary row")
    if parsed["invoice_date"] and parsed["invoice_date"] != record["invoice_date"]:
        raise ValueError("PDF invoice date does not match the summary row")
    pdf_total = parsed["totals"].get("invoice_amount")
    if pdf_total is not None and abs(pdf_total - float(record["amount"] or 0)) > 1.0:
        raise ValueError(f"PDF total ({pdf_total}) does not match summary ({record['amount']})")
    PDF_STORE.mkdir(parents=True, exist_ok=True)
    target_path = stored_pdf_path(record["invoice_number"])
    if pdf_path.resolve() != target_path.resolve():
        shutil.copy2(pdf_path, target_path)
    metadata = {
        "source": source,
        "source_pdf": target_path.relative_to(ROOT).as_posix(),
        "sha256": hashlib.sha256(target_path.read_bytes()).hexdigest(),
        **parsed,
    }
    existing = conn.execute("SELECT 1 FROM imported_sales_invoice_details WHERE summary_id=?", (record["id"],)).fetchone()
    if existing and not force:
        return
    conn.execute(
        """INSERT INTO imported_sales_invoice_details(summary_id, pdf_path, details_json, extracted_at)
           VALUES(?,?,?,?) ON CONFLICT(summary_id) DO UPDATE SET
           pdf_path=excluded.pdf_path, details_json=excluded.details_json, extracted_at=excluded.extracted_at""",
        (record["id"], metadata["source_pdf"], json.dumps(metadata, ensure_ascii=False), app.now_iso()),
    )


def read_summaries(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute(
        """SELECT s.*, d.summary_id AS has_details FROM imported_sales_summaries s
           LEFT JOIN imported_sales_invoice_details d ON d.summary_id=s.id
           ORDER BY s.invoice_date, s.invoice_number"""
    ).fetchall()


def reset_failures() -> None:
    if FAILURE_FILE.exists():
        FAILURE_FILE.unlink()


def append_failure(invoice_number: str, source: str, message: str) -> None:
    FAILURE_FILE.parent.mkdir(parents=True, exist_ok=True)
    new_file = not FAILURE_FILE.exists()
    with FAILURE_FILE.open("a", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        if new_file:
            writer.writerow(["invoice_number", "source", "error"])
        writer.writerow([invoice_number, source, message[:240]])


def process_local_pdfs(directories: list[Path], pdftotext: str | None, force: bool) -> tuple[int, int]:
    conn = app.get_db()
    try:
        records = {normalize_invoice(row["invoice_number"]): row for row in read_summaries(conn)}
        paths = sorted({path for directory in directories for path in directory.rglob("*.pdf") if path.is_file()})
        imported = 0
        failed = 0
        for index, path in enumerate(paths, 1):
            try:
                parsed = parse_invoice_text(extract_pdf_text(path, pdftotext))
                record = records.get(normalize_invoice(parsed["invoice_number"]))
                if not record:
                    append_failure(parsed["invoice_number"], "local PDF", "No matching invoice summary")
                    failed += 1
                    continue
                if record["has_details"] and not force:
                    continue
                store_detail(conn, record, path, parsed, "local_pdf", force)
                imported += 1
            except Exception as exc:
                append_failure(path.name, "local PDF", f"{type(exc).__name__}: {exc}")
                failed += 1
            if index % 100 == 0:
                conn.commit()
                print(f"Scanned {index}/{len(paths)} local PDFs; imported {imported}, skipped/failed {failed}.", flush=True)
        conn.commit()
        return imported, failed
    finally:
        conn.close()


def process_remote_row(record: sqlite3.Row, pdftotext: str | None, force: bool) -> tuple[bool, str]:
    if record["has_details"] and not force:
        return False, ""
    try:
        pdf_data = fetch_pdf(record["invoice_link"] or "")
        PDF_STORE.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=PDF_STORE, prefix=".invoice-", suffix=".pdf", delete=False) as temp:
            temp.write(pdf_data)
            temp_path = Path(temp.name)
        conn = app.get_db()
        try:
            parsed = parse_invoice_text(extract_pdf_text(temp_path, pdftotext))
            store_detail(conn, record, temp_path, parsed, "shared_invoice_link", force=True)
            conn.commit()
            return True, ""
        finally:
            conn.close()
            temp_path.unlink(missing_ok=True)
    except Exception as exc:
        message = f"{type(exc).__name__}: {exc}"
        append_failure(record["invoice_number"], "shared invoice link", message)
        return False, message


def process_remote_links(pdftotext: str | None, workers: int, force: bool) -> tuple[int, int]:
    conn = app.get_db()
    try:
        records = read_summaries(conn)
    finally:
        conn.close()
    targets = [row for row in records if force or not row["has_details"]]
    if not targets:
        return 0, 0
    imported = 0
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(8, workers))) as pool:
        futures = [pool.submit(process_remote_row, row, pdftotext, force) for row in targets]
        for index, future in enumerate(concurrent.futures.as_completed(futures), 1):
            succeeded, error = future.result()
            imported += int(succeeded)
            failed += int(bool(error))
            if index % 25 == 0 or index == len(futures):
                print(f"Fetched {index}/{len(futures)} shared invoice PDFs; imported {imported}, failed {failed}.", flush=True)
    return imported, failed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdf-dir", action="append", default=[], help="Folder containing already downloaded invoice PDFs; repeat as needed")
    parser.add_argument("--fetch-missing", action="store_true", help="Fetch PDFs for summary rows without extracted PDF details")
    parser.add_argument("--force", action="store_true", help="Replace existing parsed details and stored PDFs")
    parser.add_argument("--workers", type=int, default=4, help="Concurrent PDF fetches (1-8; default 4)")
    parser.add_argument("--pdftotext", help="Path to Poppler's pdftotext executable")
    args = parser.parse_args()
    if not args.pdf_dir and not args.fetch_missing:
        parser.error("provide at least one --pdf-dir or use --fetch-missing")
    for value in args.pdf_dir:
        if not Path(value).is_dir():
            parser.error(f"PDF folder does not exist: {value}")
    pdftotext = find_pdftotext(args.pdftotext)
    app.init_db()
    if args.force:
        reset_failures()
    local_imported, local_failed = process_local_pdfs([Path(value) for value in args.pdf_dir], pdftotext, args.force)
    remote_imported = remote_failed = 0
    if args.fetch_missing:
        remote_imported, remote_failed = process_remote_links(pdftotext, args.workers, args.force)
    conn = app.get_db()
    try:
        total = conn.execute("SELECT COUNT(*) FROM imported_sales_summaries").fetchone()[0]
        details = conn.execute("SELECT COUNT(*) FROM imported_sales_invoice_details").fetchone()[0]
        missing = total - details
    finally:
        conn.close()
    print(
        f"PDF detail migration complete: imported {local_imported} local + {remote_imported} linked PDFs; "
        f"failed/skipped local {local_failed}, linked failures {remote_failed}; {details}/{total} invoice details stored; {missing} still missing."
    )
    if missing:
        print(f"Review invoice-number/error rows in {FAILURE_FILE.relative_to(ROOT)} and rerun this command.")
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
