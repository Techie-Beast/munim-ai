"""Gemini AI bill/receipt scanning with local PDF text extraction fallback."""

from __future__ import annotations

import base64
import json
import os
import re
import sqlite3
import tempfile
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

from vanyabill.pdf_extract import extract_pdf_text

from vanyabill.auth import authorize

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
ALLOWED_MIMES = {"application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp"}


def _clean_json_text(raw: str) -> dict:
    txt = (raw or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    return json.loads(txt)


def _call_gemini(api_key: str, mime_type: str, data_b64: str, mode: str) -> dict:
    party_role = "buyer / customer" if mode == "sales" else "supplier / vendor"
    prompt = (
        f"You are an Indian GST invoice & receipt extraction assistant for a {mode} voucher. "
        f"Extract structured data from this document. Return strictly valid JSON with keys:\n"
        f'{{"party_name": str, "party_gstin": str, "party_phone": str, "party_address": str, "party_state": str, '
        f'"invoice_number": str, "invoice_date": "YYYY-MM-DD or empty", "due_date": "YYYY-MM-DD or empty", '
        f'"category": "Transport & Freight | Label Printing | Rent & Utilities | Packaging | Salary & Wages | Marketing | Office & Misc", '
        f'"delivery_cost": number, "discount_amount": number, "subtotal": number, "gst_total": number, "grand_total": number, '
        f'"notes": str, "items": [{{"item_name": str, "hsn_code": str, "unit": str, "qty": number, "unit_price": number, "gst_rate": number, "line_total": number}}]}}\n'
        f"Identify {party_role} details accurately (note Vanya Traders / GSTIN 06AYBPN9942K1ZY is the local business itself, not the external {party_role} unless both match). "
        f"Use 0 for missing numeric values and empty string for missing text."
    )
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": mime_type, "data": data_b64}},
                ]
            }
        ],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        res = json.loads(resp.read().decode("utf-8"))
    parts = res.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts)
    return _clean_json_text(text)


def _parse_local_pdf_fallback(raw_bytes: bytes, mode: str) -> dict:
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
        tf.write(raw_bytes)
        tmp_path = Path(tf.name)
    try:
        text = extract_pdf_text(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)

    lines = [l.strip() for l in text.splitlines() if l.strip()]
    inv_m = re.search(r"Invoice\s*(?:No\.?|Number|#)\s*:?\s*([A-Za-z0-9/_-]+)", text, re.I)
    date_m = re.search(r"(?:Invoice\s*)?Date\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})", text, re.I)
    parsed_date = ""
    if date_m:
        for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d"):
            try:
                parsed_date = datetime.strptime(date_m.group(1), fmt).date().isoformat()
                break
            except ValueError:
                pass
    gstins = [g for g in re.findall(r"\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b", text) if g != "06AYBPN9942K1ZY"]
    tot_m = re.search(r"(?:Total\s*Amount|Grand\s*Total)\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d+)?)", text, re.I)
    tax_m = re.search(r"(?:Taxable\s*Amount|Subtotal)\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d+)?)", text, re.I)
    grand = float((tot_m.group(1) if tot_m else "0").replace(",", ""))
    sub = float((tax_m.group(1) if tax_m else "0").replace(",", "")) or grand

    party_name = ""
    if mode == "sales":
        bt = next((i for i, l in enumerate(lines) if re.search(r"\bBILL\s+TO\b", l, re.I)), -1)
        if bt >= 0 and bt + 1 < len(lines):
            party_name = re.split(r"\s{4,}", lines[bt + 1])[0].strip()
    elif lines:
        for l in lines[:8]:
            if "Vanya Traders" not in l and "TAX INVOICE" not in l.upper():
                party_name = l[:80]
                break

    return {
        "party_name": party_name,
        "party_gstin": gstins[0] if gstins else "",
        "party_phone": "",
        "party_address": "",
        "party_state": "Haryana",
        "invoice_number": inv_m.group(1) if inv_m else "",
        "invoice_date": parsed_date,
        "due_date": "",
        "category": "Office & Misc",
        "delivery_cost": 0,
        "discount_amount": 0,
        "subtotal": round(sub, 2),
        "gst_total": round(max(0.0, grand - sub), 2),
        "grand_total": round(grand, 2),
        "notes": "Extracted locally from PDF text — please review all fields before saving.",
        "items": [],
    }


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path != "/api/ai/scan-bill":
        return False

    if not authorize(handler, user, "ai_scan"):
        return True

    key_row = conn.execute("SELECT value FROM settings WHERE key = 'gemini_api_key'").fetchone()
    api_key = ((key_row["value"] if key_row else "") or "").strip()
    if not api_key:
        handler.send_json({"error": "AI Bill Scan is disabled until a Gemini API key is configured for this business."}, 403)
        return True

    data_b64 = (body.get("data_base64") or "").strip()
    if "," in data_b64 and data_b64.startswith("data:"):
        data_b64 = data_b64.split(",", 1)[1]
    if not data_b64:
        handler.send_json({"error": "No file data provided"}, 400)
        return True

    try:
        raw_bytes = base64.b64decode(data_b64, validate=True)
    except Exception:
        handler.send_json({"error": "Invalid base64 file payload"}, 400)
        return True

    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        handler.send_json({"error": "File exceeds 5 MB limit"}, 400)
        return True

    mime_type = (body.get("mime_type") or "").strip().lower()
    if mime_type == "image/jpg":
        mime_type = "image/jpeg"
    filename = (body.get("filename") or "").lower()
    if not mime_type and filename.endswith(".pdf"):
        mime_type = "application/pdf"
    if mime_type not in ALLOWED_MIMES:
        handler.send_json({"error": "Supported formats: PDF, JPG, PNG, WEBP"}, 400)
        return True

    mode = (body.get("mode") or "purchase").strip().lower()
    if mode not in ("purchase", "expense", "sales"):
        mode = "purchase"

    gemini_error = ""
    if api_key:
        try:
            extracted = _call_gemini(api_key, mime_type, base64.b64encode(raw_bytes).decode("ascii"), mode)
            handler.send_json({"source": "gemini", "extracted": extracted})
            return True
        except urllib.error.HTTPError as he:
            gemini_error = f"Gemini API returned HTTP {he.code}"
        except Exception as ex:
            gemini_error = str(ex)

    if mime_type == "application/pdf":
        try:
            extracted = _parse_local_pdf_fallback(raw_bytes, mode)
            warning = (
                f"{gemini_error}; used local PDF extraction fallback."
                if gemini_error
                else "No Gemini API key set; used local PDF text extraction fallback."
            )
            handler.send_json({"source": "local_pdf", "extracted": extracted, "warning": warning})
            return True
        except Exception as pdf_ex:
            msg = gemini_error or str(pdf_ex)
            handler.send_json({"error": f"Unable to extract PDF: {msg}"}, 400)
            return True

    if not api_key:
        handler.send_json({"error": "Add a Gemini API key in Settings to scan photos/images (PDFs work offline too)."}, 400)
    else:
        handler.send_json({"error": f"Gemini scan failed: {gemini_error}"}, 502)
    return True
