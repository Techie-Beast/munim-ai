#!/usr/bin/env python3
"""
VanyaBill - Local-First B2B & B2C Billing, Inventory, Client Order & Quotation System
Zero external dependencies (Python 3 stdlib + SQLite). Ready for macOS & Docker.
"""

import csv
import hashlib
import io
import json
import mimetypes
import os
import secrets
import sqlite3
import sys
import urllib.parse
from datetime import datetime, timedelta
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("VANYABILL_DATA_DIR", BASE_DIR / "data"))
DB_PATH = DATA_DIR / "vanyabill.db"
STATIC_DIR = BASE_DIR / "static"
PORT = int(os.environ.get("VANYABILL_PORT", "8080"))
HOST = os.environ.get("VANYABILL_HOST", "127.0.0.1")


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def hash_password(password: str, salt: str | None = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, hex_hash = stored.split("$", 1)
        return secrets.compare_digest(hash_password(password, salt), stored)
    except Exception:
        return False


def get_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    conn = get_db()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('admin', 'client')),
                full_name TEXT NOT NULL,
                company_name TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                email TEXT DEFAULT '',
                address TEXT DEFAULT '',
                gstin TEXT DEFAULT '',
                is_active INTEGER DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                company_name TEXT DEFAULT '',
                customer_type TEXT NOT NULL CHECK(customer_type IN ('B2B', 'B2C')),
                phone TEXT DEFAULT '',
                email TEXT DEFAULT '',
                address TEXT DEFAULT '',
                gstin TEXT DEFAULT '',
                state TEXT DEFAULT 'Haryana',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sku TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                category TEXT DEFAULT 'Packaged Drinking Water',
                unit TEXT DEFAULT 'Carton',
                hsn_code TEXT DEFAULT '22011010',
                b2b_price REAL NOT NULL DEFAULT 0,
                b2c_price REAL NOT NULL DEFAULT 0,
                gst_rate REAL NOT NULL DEFAULT 18,
                delivery_cost REAL NOT NULL DEFAULT 0,
                stock_qty INTEGER NOT NULL DEFAULT 0,
                reserved_qty INTEGER NOT NULL DEFAULT 0,
                low_stock_threshold INTEGER NOT NULL DEFAULT 10,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS stock_ledger (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                product_id INTEGER NOT NULL,
                change_type TEXT NOT NULL CHECK(change_type IN ('ADD', 'SALE', 'RESERVE', 'RELEASE', 'ADJUSTMENT')),
                qty_delta INTEGER NOT NULL,
                reserved_delta INTEGER NOT NULL DEFAULT 0,
                balance_after INTEGER NOT NULL,
                reserved_after INTEGER NOT NULL,
                reference_type TEXT DEFAULT '',
                reference_id TEXT DEFAULT '',
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (product_id) REFERENCES products(id)
            );

            CREATE TABLE IF NOT EXISTS bills (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bill_number TEXT UNIQUE NOT NULL,
                bill_type TEXT NOT NULL CHECK(bill_type IN ('B2B', 'B2C')),
                customer_id INTEGER,
                customer_name TEXT NOT NULL,
                customer_phone TEXT DEFAULT '',
                customer_email TEXT DEFAULT '',
                customer_address TEXT DEFAULT '',
                customer_gstin TEXT DEFAULT '',
                customer_state TEXT DEFAULT 'Haryana',
                bill_date TEXT NOT NULL,
                due_date TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                cgst_total REAL NOT NULL DEFAULT 0,
                sgst_total REAL NOT NULL DEFAULT 0,
                igst_total REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                label_printing_cost REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
                amount_received REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Cash',
                delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(delivery_status IN ('PENDING', 'OUT_FOR_DELIVERY', 'DELIVERED')),
                delivery_otp TEXT NOT NULL,
                delivery_confirmation_method TEXT DEFAULT '',
                delivery_boy_name TEXT DEFAULT '',
                paper_bill_ref TEXT DEFAULT '',
                delivered_at TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                public_token TEXT UNIQUE NOT NULL,
                order_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bill_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bill_id INTEGER NOT NULL,
                product_id INTEGER,
                sku TEXT DEFAULT '',
                item_name TEXT NOT NULL,
                hsn_code TEXT DEFAULT '',
                unit TEXT DEFAULT 'Unit',
                qty INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL,
                FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS imported_sales_summaries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                invoice_number TEXT NOT NULL UNIQUE,
                invoice_date TEXT NOT NULL,
                contact_name TEXT NOT NULL,
                amount REAL NOT NULL DEFAULT 0,
                remaining_amount REAL NOT NULL DEFAULT 0,
                invoice_status TEXT NOT NULL DEFAULT '',
                due_date TEXT DEFAULT '',
                invoice_link TEXT DEFAULT '',
                payment_type TEXT DEFAULT '',
                party_category TEXT DEFAULT '',
                created_by TEXT DEFAULT '',
                source_file TEXT NOT NULL,
                imported_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS imported_sales_invoice_details (
                summary_id INTEGER PRIMARY KEY,
                pdf_path TEXT NOT NULL DEFAULT '',
                details_json TEXT NOT NULL,
                extracted_at TEXT NOT NULL,
                FOREIGN KEY (summary_id) REFERENCES imported_sales_summaries(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS client_orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_number TEXT UNIQUE NOT NULL,
                client_user_id INTEGER NOT NULL,
                client_name TEXT NOT NULL,
                client_company TEXT DEFAULT '',
                client_phone TEXT DEFAULT '',
                client_gstin TEXT DEFAULT '',
                delivery_address TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED')),
                delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(delivery_status IN ('PENDING', 'OUT_FOR_DELIVERY', 'DELIVERED')),
                delivery_otp TEXT NOT NULL,
                delivery_confirmation_method TEXT DEFAULT '',
                delivery_boy_name TEXT DEFAULT '',
                paper_bill_ref TEXT DEFAULT '',
                delivered_at TEXT DEFAULT '',
                bill_id INTEGER,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (client_user_id) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS client_order_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL,
                product_id INTEGER NOT NULL,
                sku TEXT NOT NULL,
                item_name TEXT NOT NULL,
                qty INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                gst_rate REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL,
                FOREIGN KEY (order_id) REFERENCES client_orders(id) ON DELETE CASCADE,
                FOREIGN KEY (product_id) REFERENCES products(id)
            );

            CREATE TABLE IF NOT EXISTS quotations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                quote_number TEXT UNIQUE NOT NULL,
                customer_name TEXT NOT NULL,
                customer_company TEXT DEFAULT '',
                customer_phone TEXT DEFAULT '',
                customer_email TEXT DEFAULT '',
                customer_address TEXT DEFAULT '',
                customer_gstin TEXT DEFAULT '',
                quote_type TEXT NOT NULL DEFAULT 'B2B' CHECK(quote_type IN ('B2B', 'B2C')),
                quote_date TEXT NOT NULL,
                valid_until TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                label_printing_cost REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'SENT' CHECK(status IN ('DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'EXPIRED')),
                notes TEXT DEFAULT '',
                public_token TEXT UNIQUE NOT NULL,
                converted_bill_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS quotation_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                quotation_id INTEGER NOT NULL,
                product_id INTEGER,
                sku TEXT DEFAULT '',
                item_name TEXT NOT NULL,
                unit TEXT DEFAULT 'Carton',
                qty INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL,
                FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS manufacturer_costs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                manufacturer_name TEXT NOT NULL,
                invoice_number TEXT DEFAULT '',
                cost_type TEXT NOT NULL DEFAULT 'One-Time Label Printing',
                description TEXT NOT NULL,
                amount REAL NOT NULL,
                cost_date TEXT NOT NULL,
                client_name TEXT DEFAULT '',
                billed_to_client INTEGER DEFAULT 0,
                linked_bill_id INTEGER,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        # Safe column migrations for existing local DBs
        cols = {r[1] for r in conn.execute("PRAGMA table_info(bills)").fetchall()}
        if "previous_balance" not in cols:
            conn.execute("ALTER TABLE bills ADD COLUMN previous_balance REAL NOT NULL DEFAULT 0")
        if "total_balance" not in cols:
            conn.execute("ALTER TABLE bills ADD COLUMN total_balance REAL NOT NULL DEFAULT 0")
        if "due_date" not in cols:
            conn.execute("ALTER TABLE bills ADD COLUMN due_date TEXT DEFAULT ''")
        if "amount_received" not in cols:
            conn.execute("ALTER TABLE bills ADD COLUMN amount_received REAL NOT NULL DEFAULT 0")

        # Seed default settings only if missing (never overwrite existing user data)
        defaults = {
            "business_name": "Vanya Traders",
            "brand_name": "VanyaSure",
            "business_address": "Nagar Mansion, Street No. 4, Hanuman Nagar, Bharat Colony, Sector-87",
            "business_city": "Faridabad",
            "business_pincode": "121002",
            "business_phone": "8510802777",
            "business_email": "vanyatraders.co@gmail.com",
            "business_gstin": "06AYBPN9942K1ZY",
            "business_pan": "AYBPN9942K",
            "business_state": "Haryana",
            "gst_registered": "Yes",
            "business_type": "Distributor",
            "industry_type": "FMCG",
            "registration_type": "Sole Proprietorship",
            "enable_einvoicing": "0",
            "enable_tds": "0",
            "enable_tcs": "0",
            "signature_data": "",
            "bank_account_name": "Vanya Traders",
            "bank_ifsc": "HDFC0003465",
            "bank_account_no": "50200095425586",
            "bank_name": "BHOPANI",
            "upi_id": "8510802777@hdfcbank",
            "terms_conditions": "1. Goods once sold will not be taken back or exchanged\n2. All disputes are subject to Faridabad jurisdiction only",
            "b2b_seq": "1",
            "b2c_seq": "1",
            "quote_seq": "1",
            "order_seq": "1",
        }
        for k, v in defaults.items():
            conn.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v))

        # Seed initial users only if users table is empty
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count == 0:
            now = now_iso()
            conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, created_at)
                   VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?, ?)""",
                (
                    "admin",
                    hash_password("admin123"),
                    "VanyaTraders Admin",
                    "VanyaTraders",
                    "+91 7011588082",
                    "vanyatraders.co@gmail.com",
                    "Village & P.O. Tigaon, Distt. Faridabad, Haryana - 121101",
                    "",
                    now,
                ),
            )
            conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, created_at)
                   VALUES (?, ?, 'client', ?, ?, ?, ?, ?, ?, ?)""",
                (
                    "client1",
                    hash_password("client123"),
                    "Apex Hospitality Pvt Ltd",
                    "Apex Hospitality Pvt Ltd",
                    "+91 9810001122",
                    "orders@apexhospitality.example",
                    "Sector 29, Gurugram, Haryana",
                    "06AABCA1234D1Z5",
                    now,
                ),
            )

        # Seed sample products only if products table is empty
        prod_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        if prod_count == 0:
            now = now_iso()
            sample_products = [
                ("VS-200ML-24", "VanyaSure 200ml Alkaline Water (Case of 24)", "8+ pH Alkaline Packaged Drinking Water - 200ml rectangular PET", "Packaged Drinking Water", "Case", "22011010", 180.0, 220.0, 18.0, 15.0, 120, 20),
                ("VS-250ML-24", "VanyaSure 250ml Alkaline Water (Case of 24)", "8+ pH Alkaline Packaged Drinking Water - 250ml (6L Master Carton)", "Packaged Drinking Water", "Carton", "22011010", 210.0, 260.0, 18.0, 18.0, 95, 15),
                ("VS-500ML-24", "VanyaSure 500ml Alkaline Water (Case of 24)", "8+ pH Alkaline Packaged Drinking Water - 500ml", "Packaged Drinking Water", "Carton", "22011010", 240.0, 300.0, 18.0, 20.0, 80, 15),
                ("VS-1000ML-12", "VanyaSure 1 Litre Alkaline Water (Case of 12)", "8+ pH Alkaline Packaged Drinking Water - 1L", "Packaged Drinking Water", "Carton", "22011010", 220.0, 280.0, 18.0, 20.0, 110, 15),
            ]
            for sku, name, desc, cat, unit, hsn, b2b_p, b2c_p, gst, deliv, qty, thresh in sample_products:
                cur = conn.execute(
                    """INSERT INTO products(sku, name, description, category, unit, hsn_code, b2b_price, b2c_price, gst_rate, delivery_cost, stock_qty, reserved_qty, low_stock_threshold, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)""",
                    (sku, name, desc, cat, unit, hsn, b2b_p, b2c_p, gst, deliv, qty, thresh, now, now),
                )
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'ADD', ?, 0, ?, 0, 'INIT', 'SEED', 'Initial opening stock', ?)""",
                    (cur.lastrowid, qty, qty, now),
                )
    finally:
        conn.close()


def next_serial(conn: sqlite3.Connection, seq_key: str, prefix: str) -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (seq_key,)).fetchone()
    num = int(row["value"]) if row else 1
    conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (seq_key, str(num + 1)))
    year = datetime.now().strftime("%Y")
    return f"{prefix}-{year}-{num:04d}"


def row_to_dict(row: sqlite3.Row | None) -> dict | None:
    if row is None:
        return None
    return dict(row)


def rows_to_list(rows: list[sqlite3.Row]) -> list[dict]:
    return [dict(r) for r in rows]


class VanyaBillHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        # Clean concise server logs
        sys.stderr.write(f"[{now_iso()}] {self.address_string()} - {format % args}\n")

    def send_json(self, data: dict | list, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_csv(self, filename: str, csv_text: str) -> None:
        body = csv_text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def get_current_user(self, conn: sqlite3.Connection) -> dict | None:
        auth = self.headers.get("Authorization", "")
        token = ""
        if auth.startswith("Bearer "):
            token = auth[7:].strip()
        if not token:
            return None
        row = conn.execute(
            """SELECT u.id, u.username, u.role, u.full_name, u.company_name, u.phone, u.email, u.address, u.gstin
               FROM sessions s JOIN users u ON s.user_id = u.id
               WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1""",
            (token, now_iso()),
        ).fetchone()
        return row_to_dict(row)

    def require_auth(self, conn: sqlite3.Connection, role: str | None = None) -> dict | None:
        user = self.get_current_user(conn)
        if not user:
            self.send_json({"error": "Authentication required"}, 401)
            return None
        if role and user["role"] != role:
            self.send_json({"error": f"{role} access required"}, 403)
            return None
        return user

    def serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "index.html"
        rel_path = rel_path.lstrip("/")
        target = (STATIC_DIR / rel_path).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            # SPA fallback for index.html
            target = STATIC_DIR / "index.html"
        content = target.read_bytes()
        mime, _ = mimetypes.guess_type(str(target))
        self.send_response(200)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if not path.startswith("/api/"):
            self.serve_static(path)
            return

        conn = get_db()
        try:
            if path == "/api/health":
                self.send_json({"status": "ok", "time": now_iso()})
                return

            if path == "/api/auth/me":
                user = self.get_current_user(conn)
                if not user:
                    self.send_json({"error": "Not authenticated"}, 401)
                    return
                self.send_json({"user": user})
                return

            # Public shareable bill (no login required)
            if path.startswith("/api/public/bills/"):
                token = path.split("/")[-1]
                bill = row_to_dict(conn.execute("SELECT * FROM bills WHERE public_token = ?", (token,)).fetchone())
                if not bill:
                    self.send_json({"error": "Bill not found"}, 404)
                    return
                # Public invoice links are for viewing and delivery confirmation. Never
                # expose the private delivery OTP in the shareable invoice payload.
                bill.pop("delivery_otp", None)
                bill["items"] = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ?", (bill["id"],)).fetchall())
                settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
                self.send_json({"bill": bill, "business": settings})
                return

            # Public shareable quotation (no login required)
            if path.startswith("/api/public/quotations/"):
                token = path.split("/")[-1]
                quote = row_to_dict(conn.execute("SELECT * FROM quotations WHERE public_token = ?", (token,)).fetchone())
                if not quote:
                    self.send_json({"error": "Quotation not found"}, 404)
                    return
                quote["items"] = rows_to_list(conn.execute("SELECT * FROM quotation_items WHERE quotation_id = ?", (quote["id"],)).fetchall())
                settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
                self.send_json({"quotation": quote, "business": settings})
                return

            # Authenticated endpoints
            user = self.require_auth(conn)
            if not user:
                return

            if path == "/api/settings":
                settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
                self.send_json({"settings": settings})
                return

            if path == "/api/products":
                rows = conn.execute(
                    """SELECT *, (stock_qty - reserved_qty) AS available_qty
                       FROM products WHERE is_active = 1 ORDER BY id DESC"""
                ).fetchall()
                self.send_json({"products": rows_to_list(rows)})
                return

            if path == "/api/stock-ledger":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                rows = conn.execute(
                    """SELECT l.*, p.sku, p.name AS product_name
                       FROM stock_ledger l JOIN products p ON l.product_id = p.id
                       ORDER BY l.id DESC LIMIT 200"""
                ).fetchall()
                self.send_json({"ledger": rows_to_list(rows)})
                return

            if path == "/api/customers":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                ctype = qs.get("type", [""])[0]
                if ctype in ("B2B", "B2C"):
                    rows = conn.execute("SELECT * FROM customers WHERE customer_type = ? ORDER BY id DESC", (ctype,)).fetchall()
                else:
                    rows = conn.execute("SELECT * FROM customers ORDER BY id DESC").fetchall()
                self.send_json({"customers": rows_to_list(rows)})
                return

            if path == "/api/clients":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                rows = conn.execute(
                    "SELECT id, username, full_name, company_name, phone, email, address, gstin, is_active, created_at FROM users WHERE role = 'client' ORDER BY id DESC"
                ).fetchall()
                self.send_json({"clients": rows_to_list(rows)})
                return

            if path == "/api/bills":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                btype = qs.get("type", [""])[0]
                if btype in ("B2B", "B2C"):
                    rows = conn.execute("SELECT * FROM bills WHERE bill_type = ? ORDER BY id DESC", (btype,)).fetchall()
                else:
                    rows = conn.execute("SELECT * FROM bills ORDER BY id DESC").fetchall()
                bills = rows_to_list(rows)
                for b in bills:
                    b["items"] = rows_to_list(conn.execute("SELECT * FROM bill_items WHERE bill_id = ?", (b["id"],)).fetchall())
                imported = conn.execute("SELECT * FROM imported_sales_summaries ORDER BY invoice_date DESC, invoice_number DESC").fetchall()
                for row in imported:
                    amount = round(float(row["amount"] or 0), 2)
                    remaining = round(max(0, float(row["remaining_amount"] or 0)), 2)
                    received = round(max(0, amount - remaining), 2)
                    status = "PAID" if row["invoice_status"].strip().lower() == "paid" else ("PARTIAL" if received > 0 else "UNPAID")
                    detail_row = conn.execute(
                        "SELECT details_json FROM imported_sales_invoice_details WHERE summary_id = ?",
                        (row["id"],),
                    ).fetchone()
                    invoice_details = {}
                    if detail_row:
                        try:
                            invoice_details = json.loads(detail_row["details_json"] or "{}")
                        except (TypeError, json.JSONDecodeError):
                            invoice_details = {}
                    bills.append({
                        "id": -int(row["id"]),
                        "bill_number": row["invoice_number"],
                        "bill_type": "UNKNOWN",
                        "customer_name": row["contact_name"],
                        "bill_date": row["invoice_date"],
                        "due_date": row["due_date"] or "",
                        "grand_total": amount,
                        "amount_received": received,
                        "payment_status": status,
                        "payment_mode": row["payment_type"] or "",
                        "delivery_status": "UNKNOWN",
                        "items": invoice_details.get("items") or [],
                        "invoice_details": invoice_details,
                        "has_imported_pdf_details": bool(invoice_details),
                        "is_imported_summary": True,
                        "source_file": row["source_file"],
                        "source_invoice_link": row["invoice_link"],
                        "created_by": row["created_by"],
                    })
                self.send_json({"bills": bills})
                return

            if path == "/api/orders":
                if user["role"] == "admin":
                    rows = conn.execute("SELECT * FROM client_orders ORDER BY id DESC").fetchall()
                else:
                    rows = conn.execute("SELECT * FROM client_orders WHERE client_user_id = ? ORDER BY id DESC", (user["id"],)).fetchall()
                orders = rows_to_list(rows)
                for o in orders:
                    o["items"] = rows_to_list(conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (o["id"],)).fetchall())
                    if o.get("bill_id"):
                        b = conn.execute("SELECT bill_number, public_token FROM bills WHERE id = ?", (o["bill_id"],)).fetchone()
                        if b:
                            o["bill_number"] = b["bill_number"]
                            o["bill_public_token"] = b["public_token"]
                self.send_json({"orders": orders})
                return

            if path == "/api/quotations":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                rows = conn.execute("SELECT * FROM quotations ORDER BY id DESC").fetchall()
                quotes = rows_to_list(rows)
                for q in quotes:
                    q["items"] = rows_to_list(conn.execute("SELECT * FROM quotation_items WHERE quotation_id = ?", (q["id"],)).fetchall())
                self.send_json({"quotations": quotes})
                return

            if path == "/api/manufacturer-costs":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                rows = conn.execute("SELECT * FROM manufacturer_costs ORDER BY id DESC").fetchall()
                self.send_json({"costs": rows_to_list(rows)})
                return

            if path == "/api/reports":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                period = qs.get("period", ["monthly"])[0]
                start_date = qs.get("start_date", [""])[0]
                end_date = qs.get("end_date", [""])[0]
                btype = qs.get("type", ["ALL"])[0]
                export_fmt = qs.get("export", [""])[0]

                start_dt, end_dt = self._resolve_date_range(period, start_date, end_date)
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

                # Stock movements in period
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

                if export_fmt == "csv":
                    buf = io.StringIO()
                    writer = csv.writer(buf)
                    writer.writerow(["Bill Number", "Type", "Date", "Customer", "GSTIN", "Subtotal", "GST", "Delivery", "Label Cost", "Grand Total", "Payment Status", "Delivery Status"])
                    for b in bills:
                        writer.writerow([b["bill_number"], b["bill_type"], b["bill_date"], b["customer_name"], b["customer_gstin"], b["subtotal"], b["gst_total"], b["delivery_cost"], b["label_printing_cost"], b["grand_total"], b["payment_status"], b["delivery_status"]])
                    self.send_csv(f"vanyabill_report_{start_dt}_to_{end_dt}.csv", buf.getvalue())
                    return

                self.send_json({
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
                        "delivery_billed": round(delivery_total, 2),
                        "label_cost_billed": round(label_billed, 2),
                        "manufacturer_label_spend": round(mfg_total, 2),
                    },
                    "bills": bills,
                    "stock_movements": ledger,
                    "manufacturer_costs": mfg_costs,
                })
                return

            if path == "/api/dashboard":
                if user["role"] != "admin":
                    self.send_json({"error": "Admin access required"}, 403)
                    return
                total_bills = conn.execute("SELECT COUNT(*) FROM bills").fetchone()[0]
                b2b_rev = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE bill_type='B2B'").fetchone()[0]
                b2c_rev = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE bill_type='B2C'").fetchone()[0]
                # Only delivered invoices with an unpaid balance count as collectible.
                # An explicit PAID state contributes to the collected total.
                to_collect = conn.execute("SELECT COALESCE(SUM(MAX(0, grand_total - amount_received)), 0) FROM bills WHERE delivery_status='DELIVERED' AND payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
                delivered_to_collect = conn.execute("SELECT COALESCE(SUM(grand_total - amount_received), 0) FROM bills WHERE delivery_status='DELIVERED' AND payment_status IN ('UNPAID', 'PARTIAL')").fetchone()[0]
                total_collected = conn.execute("SELECT COALESCE(SUM(grand_total), 0) FROM bills WHERE payment_status = 'PAID'").fetchone()[0]
                paid_bill_count = conn.execute("SELECT COUNT(*) FROM bills WHERE payment_status = 'PAID'").fetchone()[0]
                imported_paid = conn.execute("SELECT COALESCE(SUM(MAX(0, amount - remaining_amount)), 0), COUNT(*) FROM imported_sales_summaries WHERE LOWER(invoice_status)='paid'").fetchone()
                total_collected += imported_paid[0]
                paid_bill_count += imported_paid[1]
                imported_sales_count, imported_sales_total = conn.execute("SELECT COUNT(*), COALESCE(SUM(amount), 0) FROM imported_sales_summaries").fetchone()
                to_pay = conn.execute("SELECT COALESCE(SUM(amount), 0) FROM manufacturer_costs WHERE billed_to_client = 0").fetchone()[0]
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
                self.send_json({
                    "total_bills": total_bills,
                    "b2b_revenue": round(b2b_rev, 2),
                    "b2c_revenue": round(b2c_rev, 2),
                    "to_collect": round(to_collect, 2),
                    "delivered_to_collect": round(delivered_to_collect, 2),
                    "to_pay": round(to_pay, 2),
                    "total_collected": round(total_collected, 2),
                    "paid_bill_count": paid_bill_count,
                    "imported_sales_count": imported_sales_count,
                    "imported_sales_total": round(imported_sales_total, 2),
                    "pending_orders": pending_orders,
                    "latest_transactions": latest_txns,
                    "low_stock_items": low_stock,
                    "last_updated": now_iso(),
                })
                return

            self.send_json({"error": "Endpoint not found"}, 404)
        finally:
            conn.close()

    def _resolve_date_range(self, period: str, start_date: str, end_date: str) -> tuple[str, str]:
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

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        conn = get_db()
        try:
            body = self.read_json()

            if path == "/api/auth/login":
                username = (body.get("username") or "").strip()
                password = body.get("password") or ""
                row = conn.execute("SELECT * FROM users WHERE username = ? AND is_active = 1", (username,)).fetchone()
                if not row or not verify_password(password, row["password_hash"]):
                    self.send_json({"error": "Invalid username or password"}, 401)
                    return
                token = secrets.token_urlsafe(32)
                exp = (datetime.now() + timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
                conn.execute("INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", (token, row["id"], now_iso(), exp))
                user_dict = {k: row[k] for k in ("id", "username", "role", "full_name", "company_name", "phone", "email", "address", "gstin")}
                self.send_json({"token": token, "user": user_dict})
                return

            if path == "/api/auth/logout":
                auth = self.headers.get("Authorization", "")
                if auth.startswith("Bearer "):
                    conn.execute("DELETE FROM sessions WHERE token = ?", (auth[7:].strip(),))
                self.send_json({"ok": True})
                return

            # The unguessable public invoice link also lets a recipient confirm
            # delivery without creating a portal login.
            if path.startswith("/api/public/bills/") and path.endswith("/confirm-delivery"):
                token = path.split("/")[-2]
                conn.execute("BEGIN IMMEDIATE")
                try:
                    bill = conn.execute("SELECT id, order_id, delivery_status FROM bills WHERE public_token = ?", (token,)).fetchone()
                    if not bill:
                        conn.execute("ROLLBACK")
                        self.send_json({"error": "Bill not found"}, 404)
                        return
                    if bill["delivery_status"] == "DELIVERED":
                        conn.execute("COMMIT")
                        self.send_json({"ok": True, "already_delivered": True})
                        return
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
                    self.send_json({"ok": True, "delivered_at": now})
                except Exception as ex:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ex)}, 500)
                return

            user = self.require_auth(conn)
            if not user:
                return

            # Client places order -> immediately reserves stock!
            if path == "/api/orders":
                items = body.get("items") or []
                if not items:
                    self.send_json({"error": "Order must contain at least one item"}, 400)
                    return
                conn.execute("BEGIN IMMEDIATE")
                try:
                    subtotal = 0.0
                    gst_total = 0.0
                    delivery_cost = 0.0
                    resolved_items = []
                    for it in items:
                        pid = int(it["product_id"])
                        qty = int(it["qty"])
                        if qty <= 0:
                            raise ValueError("Quantity must be positive")
                        prod = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)).fetchone()
                        if not prod:
                            raise ValueError(f"Product {pid} not found")
                        avail = prod["stock_qty"] - prod["reserved_qty"]
                        if avail < qty:
                            raise ValueError(f"Insufficient available stock for {prod['name']} (Available: {avail}, Requested: {qty})")
                        # Reserve immediately
                        new_res = prod["reserved_qty"] + qty
                        conn.execute("UPDATE products SET reserved_qty = ?, updated_at = ? WHERE id = ?", (new_res, now_iso(), pid))
                        unit_price = float(prod["b2b_price"])
                        line_sub = round(unit_price * qty, 2)
                        line_gst = round(line_sub * (float(prod["gst_rate"]) / 100.0), 2)
                        line_deliv = round(float(prod["delivery_cost"]) * qty, 2)
                        subtotal += line_sub
                        gst_total += line_gst
                        delivery_cost += line_deliv
                        resolved_items.append((prod, qty, unit_price, line_gst, line_deliv, round(line_sub + line_gst, 2)))

                    order_num = next_serial(conn, "order_seq", "ORD")
                    otp = f"{secrets.randbelow(900000) + 100000}"
                    grand = round(subtotal + gst_total + delivery_cost, 2)
                    now = now_iso()
                    cur = conn.execute(
                        """INSERT INTO client_orders(order_number, client_user_id, client_name, client_company, client_phone, client_gstin, delivery_address, subtotal, gst_total, delivery_cost, grand_total, status, delivery_status, delivery_otp, notes, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING', ?, ?, ?, ?)""",
                        (
                            order_num,
                            user["id"],
                            user["full_name"],
                            user["company_name"],
                            body.get("phone") or user["phone"],
                            user["gstin"],
                            body.get("delivery_address") or user["address"],
                            round(subtotal, 2),
                            round(gst_total, 2),
                            round(delivery_cost, 2),
                            grand,
                            otp,
                            body.get("notes") or "",
                            now,
                            now,
                        ),
                    )
                    oid = cur.lastrowid
                    for prod, qty, u_price, l_gst, l_deliv, l_tot in resolved_items:
                        conn.execute(
                            """INSERT INTO client_order_items(order_id, product_id, sku, item_name, qty, unit_price, gst_rate, delivery_cost, line_total)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (oid, prod["id"], prod["sku"], prod["name"], qty, u_price, prod["gst_rate"], l_deliv, l_tot),
                        )
                        p_after = conn.execute("SELECT stock_qty, reserved_qty FROM products WHERE id = ?", (prod["id"],)).fetchone()
                        conn.execute(
                            """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                               VALUES (?, 'RESERVE', 0, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                            (prod["id"], qty, p_after["stock_qty"], p_after["reserved_qty"], order_num, f"Reserved for client order {order_num}", now),
                        )
                    conn.execute("COMMIT")
                    self.send_json({"order_id": oid, "order_number": order_num, "delivery_otp": otp, "grand_total": grand}, 201)
                except ValueError as ve:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ve)}, 400)
                except Exception as ex:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ex)}, 500)
                return

            # Admin-only POST routes below
            if user["role"] != "admin":
                self.send_json({"error": "Admin access required"}, 403)
                return

            if path == "/api/settings":
                allowed = {
                    "business_name", "brand_name", "business_address", "business_city", "business_pincode",
                    "business_phone", "business_email", "business_gstin", "business_pan", "business_state",
                    "gst_registered", "business_type", "industry_type", "registration_type",
                    "enable_einvoicing", "enable_tds", "enable_tcs", "signature_data",
                    "bank_account_name", "bank_ifsc", "bank_account_no", "bank_name", "upi_id", "terms_conditions"
                }
                for k, v in body.items():
                    if k in allowed:
                        conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (k, str(v)))
                self.send_json({"ok": True})
                return

            if path == "/api/products":
                sku = (body.get("sku") or "").strip()
                name = (body.get("name") or "").strip()
                if not sku or not name:
                    self.send_json({"error": "SKU and Product Name are required"}, 400)
                    return
                qty = int(body.get("stock_qty") or 0)
                now = now_iso()
                try:
                    cur = conn.execute(
                        """INSERT INTO products(sku, name, description, category, unit, hsn_code, b2b_price, b2c_price, gst_rate, delivery_cost, stock_qty, reserved_qty, low_stock_threshold, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)""",
                        (
                            sku,
                            name,
                            body.get("description") or "",
                            body.get("category") or "General",
                            body.get("unit") or "Unit",
                            body.get("hsn_code") or "",
                            float(body.get("b2b_price") or 0),
                            float(body.get("b2c_price") or 0),
                            float(body.get("gst_rate") or 0),
                            float(body.get("delivery_cost") or 0),
                            qty,
                            int(body.get("low_stock_threshold") or 10),
                            now,
                            now,
                        ),
                    )
                    pid = cur.lastrowid
                    if qty != 0:
                        conn.execute(
                            """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                               VALUES (?, 'ADD', ?, 0, ?, 0, 'PRODUCT', ?, 'Initial stock added', ?)""",
                            (pid, qty, qty, sku, now),
                        )
                    self.send_json({"id": pid, "sku": sku}, 201)
                except sqlite3.IntegrityError:
                    self.send_json({"error": f"SKU '{sku}' already exists"}, 409)
                return

            if path.startswith("/api/products/") and path.endswith("/stock"):
                pid = int(path.split("/")[3])
                delta = int(body.get("qty_delta") or 0)
                note = body.get("note") or "Manual stock update"
                conn.execute("BEGIN IMMEDIATE")
                try:
                    prod = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
                    if not prod:
                        raise ValueError("Product not found")
                    new_qty = prod["stock_qty"] + delta
                    if new_qty < prod["reserved_qty"]:
                        raise ValueError(f"Cannot reduce main stock below reserved quantity ({prod['reserved_qty']})")
                    now = now_iso()
                    conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_qty, now, pid))
                    ctype = "ADD" if delta >= 0 else "ADJUSTMENT"
                    conn.execute(
                        """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                           VALUES (?, ?, ?, 0, ?, ?, 'MANUAL', ?, ?, ?)""",
                        (pid, ctype, delta, new_qty, prod["reserved_qty"], prod["sku"], note, now),
                    )
                    conn.execute("COMMIT")
                    self.send_json({"id": pid, "stock_qty": new_qty, "available_qty": new_qty - prod["reserved_qty"]})
                except ValueError as ve:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ve)}, 400)
                return

            if path == "/api/customers":
                name = (body.get("name") or "").strip()
                ctype = body.get("customer_type") or "B2B"
                if not name:
                    self.send_json({"error": "Customer name is required"}, 400)
                    return
                cur = conn.execute(
                    """INSERT INTO customers(name, company_name, customer_type, phone, email, address, gstin, state, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (name, body.get("company_name") or "", ctype, body.get("phone") or "", body.get("email") or "", body.get("address") or "", body.get("gstin") or "", body.get("state") or "Haryana", now_iso()),
                )
                self.send_json({"id": cur.lastrowid}, 201)
                return

            if path == "/api/clients":
                username = (body.get("username") or "").strip()
                password = body.get("password") or ""
                full_name = (body.get("full_name") or "").strip()
                if not username or not password or not full_name:
                    self.send_json({"error": "Username, password, and full name are required"}, 400)
                    return
                try:
                    cur = conn.execute(
                        """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, created_at)
                           VALUES (?, ?, 'client', ?, ?, ?, ?, ?, ?, ?)""",
                        (username, hash_password(password), full_name, body.get("company_name") or "", body.get("phone") or "", body.get("email") or "", body.get("address") or "", body.get("gstin") or "", now_iso()),
                    )
                    self.send_json({"id": cur.lastrowid, "username": username}, 201)
                except sqlite3.IntegrityError:
                    self.send_json({"error": f"Username '{username}' already exists"}, 409)
                return

            if path == "/api/bills":
                bill_id, bill_number, public_token = self._create_bill(conn, body)
                self.send_json({"id": bill_id, "bill_number": bill_number, "public_token": public_token}, 201)
                return

            # Accept client order -> deduct main stock, release reservation, optionally create bill
            if path.startswith("/api/orders/") and path.endswith("/accept"):
                oid = int(path.split("/")[3])
                conn.execute("BEGIN IMMEDIATE")
                try:
                    order = conn.execute("SELECT * FROM client_orders WHERE id = ?", (oid,)).fetchone()
                    if not order:
                        raise ValueError("Order not found")
                    if order["status"] != "PENDING":
                        raise ValueError(f"Order is already {order['status']}")
                    items = conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (oid,)).fetchall()
                    now = now_iso()
                    bill_items_payload = []
                    for it in items:
                        prod = conn.execute("SELECT * FROM products WHERE id = ?", (it["product_id"],)).fetchone()
                        if prod["stock_qty"] < it["qty"]:
                            raise ValueError(f"Main stock insufficient for {prod['name']}")
                        new_stock = prod["stock_qty"] - it["qty"]
                        new_res = max(0, prod["reserved_qty"] - it["qty"])
                        conn.execute("UPDATE products SET stock_qty = ?, reserved_qty = ?, updated_at = ? WHERE id = ?", (new_stock, new_res, now, prod["id"]))
                        conn.execute(
                            """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                               VALUES (?, 'SALE', ?, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                            (prod["id"], -it["qty"], -it["qty"], new_stock, new_res, order["order_number"], f"Accepted order {order['order_number']}", now),
                        )
                        bill_items_payload.append({
                            "product_id": prod["id"],
                            "sku": prod["sku"],
                            "item_name": prod["name"],
                            "hsn_code": prod["hsn_code"],
                            "unit": prod["unit"],
                            "qty": it["qty"],
                            "unit_price": it["unit_price"],
                            "gst_rate": it["gst_rate"],
                            "skip_stock_deduct": True,
                        })

                    # Auto-generate B2B bill for accepted client order
                    bill_id, bill_number, pub_tok = self._create_bill_in_tx(
                        conn,
                        {
                            "bill_type": "B2B",
                            "customer_name": order["client_company"] or order["client_name"],
                            "customer_phone": order["client_phone"],
                            "customer_address": order["delivery_address"],
                            "customer_gstin": order["client_gstin"],
                            "delivery_cost": order["delivery_cost"],
                            "notes": f"Generated from Client Order {order['order_number']}",
                            "order_id": oid,
                            "delivery_otp": order["delivery_otp"],
                            "items": bill_items_payload,
                        },
                    )
                    conn.execute("UPDATE client_orders SET status = 'ACCEPTED', bill_id = ?, updated_at = ? WHERE id = ?", (bill_id, now, oid))
                    conn.execute("COMMIT")
                    self.send_json({"ok": True, "bill_id": bill_id, "bill_number": bill_number, "public_token": pub_tok})
                except ValueError as ve:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ve)}, 400)
                except Exception as ex:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ex)}, 500)
                return

            if path.startswith("/api/orders/") and path.endswith("/reject"):
                oid = int(path.split("/")[3])
                conn.execute("BEGIN IMMEDIATE")
                try:
                    order = conn.execute("SELECT * FROM client_orders WHERE id = ?", (oid,)).fetchone()
                    if not order or order["status"] != "PENDING":
                        raise ValueError("Pending order not found")
                    items = conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (oid,)).fetchall()
                    now = now_iso()
                    for it in items:
                        prod = conn.execute("SELECT * FROM products WHERE id = ?", (it["product_id"],)).fetchone()
                        new_res = max(0, prod["reserved_qty"] - it["qty"])
                        conn.execute("UPDATE products SET reserved_qty = ?, updated_at = ? WHERE id = ?", (new_res, now, prod["id"]))
                        conn.execute(
                            """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                               VALUES (?, 'RELEASE', 0, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                            (prod["id"], -it["qty"], prod["stock_qty"], new_res, order["order_number"], f"Released reservation for rejected order {order['order_number']}", now),
                        )
                    conn.execute("UPDATE client_orders SET status = 'REJECTED', updated_at = ? WHERE id = ?", (now, oid))
                    conn.execute("COMMIT")
                    self.send_json({"ok": True})
                except ValueError as ve:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ve)}, 400)
                return

            # Confirm delivery (OTP or Paper Bill / Delivery Boy confirmation)
            if path.startswith("/api/bills/") and path.endswith("/confirm-delivery"):
                bid = int(path.split("/")[3])
                method = body.get("method") or "OTP"
                bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
                if not bill:
                    self.send_json({"error": "Bill not found"}, 404)
                    return
                if method == "OTP":
                    entered_otp = (body.get("otp") or "").strip()
                    if entered_otp != bill["delivery_otp"]:
                        self.send_json({"error": "Invalid Delivery OTP"}, 400)
                        return
                elif method == "PAPER_BILL":
                    if not (body.get("delivery_boy_name") or "").strip():
                        self.send_json({"error": "Delivery boy name is required for paper bill confirmation"}, 400)
                        return
                else:
                    self.send_json({"error": "Invalid confirmation method"}, 400)
                    return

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
                self.send_json({"ok": True, "delivered_at": now})
                return

            if path == "/api/quotations":
                items = body.get("items") or []
                if not items or not (body.get("customer_name") or "").strip():
                    self.send_json({"error": "Customer name and at least one item are required"}, 400)
                    return
                conn.execute("BEGIN IMMEDIATE")
                try:
                    qnum = next_serial(conn, "quote_seq", "QT")
                    pub_tok = secrets.token_urlsafe(12)
                    subtotal = 0.0
                    gst_total = 0.0
                    parsed_items = []
                    for it in items:
                        qty = int(it["qty"])
                        u_price = float(it["unit_price"])
                        gst_r = float(it.get("gst_rate") or 0)
                        line_sub = round(qty * u_price, 2)
                        line_gst = round(line_sub * (gst_r / 100.0), 2)
                        subtotal += line_sub
                        gst_total += line_gst
                        parsed_items.append((it.get("product_id"), it.get("sku") or "", it["item_name"], it.get("unit") or "Carton", qty, u_price, gst_r, line_gst, round(line_sub + line_gst, 2)))
                    deliv = float(body.get("delivery_cost") or 0)
                    label_cost = float(body.get("label_printing_cost") or 0)
                    grand = round(subtotal + gst_total + deliv + label_cost, 2)
                    cur = conn.execute(
                        """INSERT INTO quotations(quote_number, customer_name, customer_company, customer_phone, customer_email, customer_address, customer_gstin, quote_type, quote_date, valid_until, subtotal, gst_total, delivery_cost, label_printing_cost, grand_total, status, notes, public_token, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SENT', ?, ?, ?)""",
                        (
                            qnum,
                            body["customer_name"].strip(),
                            body.get("customer_company") or "",
                            body.get("customer_phone") or "",
                            body.get("customer_email") or "",
                            body.get("customer_address") or "",
                            body.get("customer_gstin") or "",
                            body.get("quote_type") or "B2B",
                            body.get("quote_date") or today_str(),
                            body.get("valid_until") or "",
                            round(subtotal, 2),
                            round(gst_total, 2),
                            round(deliv, 2),
                            round(label_cost, 2),
                            grand,
                            body.get("notes") or "",
                            pub_tok,
                            now_iso(),
                        ),
                    )
                    qid = cur.lastrowid
                    for pid, sku, iname, unit, qty, up, gr, lg, lt in parsed_items:
                        conn.execute(
                            """INSERT INTO quotation_items(quotation_id, product_id, sku, item_name, unit, qty, unit_price, gst_rate, gst_amount, line_total)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (qid, pid, sku, iname, unit, qty, up, gr, lg, lt),
                        )
                    conn.execute("COMMIT")
                    self.send_json({"id": qid, "quote_number": qnum, "public_token": pub_tok}, 201)
                except Exception as ex:
                    conn.execute("ROLLBACK")
                    self.send_json({"error": str(ex)}, 400)
                return

            if path.startswith("/api/quotations/") and path.endswith("/convert"):
                qid = int(path.split("/")[3])
                quote = row_to_dict(conn.execute("SELECT * FROM quotations WHERE id = ?", (qid,)).fetchone())
                if not quote:
                    self.send_json({"error": "Quotation not found"}, 404)
                    return
                qitems = rows_to_list(conn.execute("SELECT * FROM quotation_items WHERE quotation_id = ?", (qid,)).fetchall())
                bill_id, bill_number, pub_tok = self._create_bill(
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
                self.send_json({"bill_id": bill_id, "bill_number": bill_number, "public_token": pub_tok})
                return

            if path == "/api/manufacturer-costs":
                mfg = (body.get("manufacturer_name") or "").strip()
                desc = (body.get("description") or "").strip()
                amt = float(body.get("amount") or 0)
                if not mfg or not desc or amt <= 0:
                    self.send_json({"error": "Manufacturer name, description, and positive amount are required"}, 400)
                    return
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
                self.send_json({"id": cur.lastrowid}, 201)
                return

            self.send_json({"error": "Endpoint not found"}, 404)
        except ValueError as ve:
            self.send_json({"error": str(ve)}, 400)
        finally:
            conn.close()

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        conn = get_db()
        try:
            user = self.require_auth(conn, role="admin")
            if not user:
                return
            body = self.read_json()

            if path.startswith("/api/products/"):
                pid = int(path.split("/")[3])
                conn.execute(
                    """UPDATE products SET name=?, description=?, category=?, unit=?, hsn_code=?, b2b_price=?, b2c_price=?, gst_rate=?, delivery_cost=?, low_stock_threshold=?, updated_at=? WHERE id=?""",
                    (
                        body.get("name"),
                        body.get("description") or "",
                        body.get("category") or "General",
                        body.get("unit") or "Unit",
                        body.get("hsn_code") or "",
                        float(body.get("b2b_price") or 0),
                        float(body.get("b2c_price") or 0),
                        float(body.get("gst_rate") or 0),
                        float(body.get("delivery_cost") or 0),
                        int(body.get("low_stock_threshold") or 10),
                        now_iso(),
                        pid,
                    ),
                )
                self.send_json({"ok": True})
                return

            if path.startswith("/api/bills/") and path.endswith("/payment"):
                bid = int(path.split("/")[3])
                bill = conn.execute("SELECT grand_total, amount_received, previous_balance FROM bills WHERE id = ?", (bid,)).fetchone()
                if not bill:
                    self.send_json({"error": "Invoice not found"}, 404)
                    return
                status = body.get("payment_status") or "PAID"
                if body.get("amount_received") is not None:
                    received = min(float(bill["grand_total"]), max(0, float(body.get("amount_received") or 0)))
                    status = "PAID" if received >= float(bill["grand_total"]) else "PARTIAL" if received > 0 else "UNPAID"
                elif status == "PAID":
                    received = float(bill["grand_total"])
                else:
                    received = float(bill["amount_received"] or 0)
                conn.execute(
                    "UPDATE bills SET payment_status = ?, amount_received = ?, total_balance = previous_balance + MAX(0, grand_total - ?), payment_mode = ? WHERE id = ?",
                    (status, received, received, body.get("payment_mode") or "Cash", bid),
                )
                self.send_json({"ok": True, "payment_status": status, "amount_received": round(received, 2)})
                return

            if path.startswith("/api/bills/") and len(path.strip("/").split("/")) == 3:
                bid = int(path.split("/")[3])
                bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bid,)).fetchone()
                if not bill:
                    self.send_json({"error": "Invoice not found"}, 404)
                    return
                items = body.get("items") or []
                if not items:
                    self.send_json({"error": "Invoice must contain at least one item"}, 400)
                    return
                cname = (body.get("customer_name") or "").strip()
                if not cname:
                    self.send_json({"error": "Customer name is required"}, 400)
                    return
                try:
                    conn.execute("BEGIN IMMEDIATE")
                    old_items = conn.execute("SELECT product_id, qty FROM bill_items WHERE bill_id = ?", (bid,)).fetchall()
                    now = now_iso()
                    # Restore the original quantities first. Applying the revised rows below
                    # then records only the corrected stock position inside this transaction.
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

                    subtotal = 0.0
                    gst_total = 0.0
                    parsed_items = []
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
                        line_subtotal = round(qty * price, 2)
                        line_tax = round(line_subtotal * gst_rate / 100.0, 2)
                        subtotal += line_subtotal
                        gst_total += line_tax
                        parsed_items.append((product_id, sku, item_name, hsn_code, unit, qty, price, gst_rate, line_tax, round(line_subtotal + line_tax, 2)))

                    business_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
                    customer_state = body.get("customer_state") or business_state
                    interstate = customer_state.strip().lower() != business_state.strip().lower()
                    igst = round(gst_total, 2) if interstate else 0.0
                    cgst = round(gst_total / 2.0, 2) if not interstate else 0.0
                    sgst = round(gst_total - cgst, 2) if not interstate else 0.0
                    delivery_cost = float(body.get("delivery_cost") or 0)
                    label_cost = float(body.get("label_printing_cost") or 0)
                    discount = float(body.get("discount_amount") or 0)
                    grand = round(subtotal + gst_total + delivery_cost + label_cost - discount, 2)
                    received = min(grand, max(0, float(body.get("amount_received") or 0)))
                    payment_status = "PAID" if received >= grand and grand > 0 else "PARTIAL" if received > 0 else "UNPAID"
                    previous_balance = round(conn.execute(
                        "SELECT COALESCE(SUM(MAX(0, grand_total - amount_received)), 0) FROM bills WHERE id != ? AND LOWER(customer_name) = LOWER(?) AND payment_status != 'PAID'",
                        (bid, cname),
                    ).fetchone()[0], 2)
                    conn.execute(
                        """UPDATE bills SET customer_id=?, customer_name=?, customer_phone=?, customer_address=?, customer_gstin=?, customer_state=?, bill_date=?, due_date=?, subtotal=?, gst_total=?, cgst_total=?, sgst_total=?, igst_total=?, delivery_cost=?, label_printing_cost=?, discount_amount=?, grand_total=?, previous_balance=?, total_balance=?, payment_status=?, amount_received=?, payment_mode=?, notes=? WHERE id=?""",
                        (body.get("customer_id"), cname, body.get("customer_phone") or "", body.get("customer_address") or "", body.get("customer_gstin") or "", customer_state, body.get("bill_date") or bill["bill_date"], body.get("due_date") or "", round(subtotal, 2), round(gst_total, 2), cgst, sgst, igst, round(delivery_cost, 2), round(label_cost, 2), round(discount, 2), grand, previous_balance, round(previous_balance + max(0, grand - received), 2), payment_status, round(received, 2), body.get("payment_mode") or "Cash", body.get("notes") or "", bid),
                    )
                    conn.execute("DELETE FROM bill_items WHERE bill_id = ?", (bid,))
                    conn.executemany(
                        """INSERT INTO bill_items(bill_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, gst_rate, gst_amount, line_total)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        [(bid, *item) for item in parsed_items],
                    )
                    conn.execute("COMMIT")
                    self.send_json({"ok": True, "id": bid, "bill_number": bill["bill_number"]})
                except ValueError as error:
                    if conn.in_transaction:
                        conn.execute("ROLLBACK")
                    self.send_json({"error": str(error)}, 400)
                except Exception:
                    if conn.in_transaction:
                        conn.execute("ROLLBACK")
                    self.send_json({"error": "Unable to update invoice"}, 500)
                return

            self.send_json({"error": "Endpoint not found"}, 404)
        finally:
            conn.close()

    def _create_bill(self, conn: sqlite3.Connection, body: dict) -> tuple[int, str, str]:
        conn.execute("BEGIN IMMEDIATE")
        try:
            res = self._create_bill_in_tx(conn, body)
            conn.execute("COMMIT")
            return res
        except Exception:
            conn.execute("ROLLBACK")
            raise

    def _create_bill_in_tx(self, conn: sqlite3.Connection, body: dict) -> tuple[int, str, str]:
        bill_type = body.get("bill_type") or "B2B"
        if bill_type not in ("B2B", "B2C"):
            raise ValueError("bill_type must be B2B or B2C")
        items = body.get("items") or []
        if not items:
            raise ValueError("Bill must contain at least one item")
        cname = (body.get("customer_name") or "").strip()
        if not cname:
            raise ValueError("Customer name is required")

        b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
        c_state = body.get("customer_state") or b_state
        is_interstate = c_state.strip().lower() != b_state.strip().lower()

        seq_key = "b2b_seq" if bill_type == "B2B" else "b2c_seq"
        bill_num = next_serial(conn, seq_key, bill_type)
        pub_tok = secrets.token_urlsafe(12)
        otp = body.get("delivery_otp") or f"{secrets.randbelow(900000) + 100000}"

        subtotal = 0.0
        gst_total = 0.0
        parsed_items = []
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
                    raise ValueError(f"Insufficient available stock for {prod['name']} (Available: {avail}, Requested: {qty}). Use '+ Quick Add Stock' on the invoice to add stock on the fly!")
                new_stock = prod["stock_qty"] - qty
                conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'SALE', ?, 0, ?, ?, 'BILL', ?, ?, ?)""",
                    (prod["id"], -qty, new_stock, prod["reserved_qty"], bill_num, f"{bill_type} Bill {bill_num}", now),
                )
                sku = prod["sku"]
                iname = iname or prod["name"]
                hsn = hsn or prod["hsn_code"]
                unit = unit or prod["unit"]

            line_sub = round(qty * u_price, 2)
            line_gst = round(line_sub * (gst_r / 100.0), 2)
            subtotal += line_sub
            gst_total += line_gst
            parsed_items.append((pid, sku, iname, hsn, unit, qty, u_price, gst_r, line_gst, round(line_sub + line_gst, 2)))

        deliv = float(body.get("delivery_cost") or 0)
        label_cost = float(body.get("label_printing_cost") or 0)
        discount = float(body.get("discount_amount") or 0)
        igst = round(gst_total, 2) if is_interstate else 0.0
        cgst = round(gst_total / 2.0, 2) if not is_interstate else 0.0
        sgst = round(gst_total - cgst, 2) if not is_interstate else 0.0
        grand = round(subtotal + gst_total + deliv + label_cost - discount, 2)
        if body.get("previous_balance") is not None:
            prev_bal = round(float(body.get("previous_balance") or 0), 2)
        else:
            prev_bal = round(
                conn.execute(
                    "SELECT COALESCE(SUM(MAX(0, grand_total - amount_received)), 0) FROM bills WHERE LOWER(customer_name) = LOWER(?) AND payment_status != 'PAID'",
                    (cname,),
                ).fetchone()[0],
                2,
            )
        p_stat = body.get("payment_status") or "UNPAID"
        amount_received = float(body.get("amount_received") or 0)
        if p_stat == "PAID" and amount_received <= 0:
            amount_received = grand
        amount_received = min(grand, max(0, amount_received))
        tot_bal = round(prev_bal + max(0, grand - amount_received), 2)

        cur = conn.execute(
            """INSERT INTO bills(bill_number, bill_type, customer_id, customer_name, customer_phone, customer_email, customer_address, customer_gstin, customer_state, bill_date, due_date, subtotal, gst_total, cgst_total, sgst_total, igst_total, delivery_cost, label_printing_cost, discount_amount, grand_total, previous_balance, total_balance, payment_status, amount_received, payment_mode, delivery_status, delivery_otp, notes, public_token, order_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?)""",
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
                body.get("bill_date") or today_str(),
                body.get("due_date") or "",
                round(subtotal, 2),
                round(gst_total, 2),
                cgst,
                sgst,
                igst,
                round(deliv, 2),
                round(label_cost, 2),
                round(discount, 2),
                grand,
                prev_bal,
                tot_bal,
                p_stat,
                round(amount_received, 2),
                body.get("payment_mode") or "Cash",
                otp,
                body.get("notes") or "",
                pub_tok,
                body.get("order_id"),
                now,
            ),
        )
        bid = cur.lastrowid
        for pid, sku, iname, hsn, unit, qty, up, gr, lg, lt in parsed_items:
            conn.execute(
                """INSERT INTO bill_items(bill_id, product_id, sku, item_name, hsn_code, unit, qty, unit_price, gst_rate, gst_amount, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (bid, pid, sku, iname, hsn, unit, qty, up, gr, lg, lt),
            )
        return bid, bill_num, pub_tok


def run_server() -> None:
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), VanyaBillHandler)
    print(f"VanyaBill running locally at http://{HOST}:{PORT}")
    print(f"Local database: {DB_PATH}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down VanyaBill...")
        server.server_close()


if __name__ == "__main__":
    run_server()
