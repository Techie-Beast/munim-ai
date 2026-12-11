"""Database connection, schema setup, safe migrations, and sequence helpers."""

from __future__ import annotations

import os
import sqlite3
from datetime import datetime
from pathlib import Path

from vanyabill.auth import hash_password

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("VANYABILL_DATA_DIR", BASE_DIR / "data"))
DB_PATH = DATA_DIR / "vanyabill.db"
STATIC_DIR = BASE_DIR / "static"
PORT = int(os.environ.get("VANYABILL_PORT", "8080"))
HOST = os.environ.get("VANYABILL_HOST", "127.0.0.1")

USER_ROLES = ("admin", "manager", "biller", "ca", "accountant", "client")

STOCK_LEDGER_TYPES = (
    "ADD",
    "SALE",
    "RESERVE",
    "RELEASE",
    "ADJUSTMENT",
    "INVOICE_EDIT_RESTORE",
    "INVOICE_EDIT_SALE",
    "SALES_RETURN",
    "PURCHASE",
    "PURCHASE_EDIT",
    "PURCHASE_RETURN",
)


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def get_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def _migrate_stock_ledger_check(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='stock_ledger'"
    ).fetchone()
    sql_text = (row["sql"] or "") if row else ""
    if not row or ("SALES_RETURN" in sql_text and "PURCHASE_RETURN" in sql_text):
        return
    allowed_sql = ", ".join(f"'{t}'" for t in STOCK_LEDGER_TYPES)
    conn.execute("PRAGMA foreign_keys=OFF;")
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            f"""CREATE TABLE stock_ledger_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                product_id INTEGER NOT NULL,
                change_type TEXT NOT NULL CHECK(change_type IN ({allowed_sql})),
                qty_delta INTEGER NOT NULL,
                reserved_delta INTEGER NOT NULL DEFAULT 0,
                balance_after INTEGER NOT NULL,
                reserved_after INTEGER NOT NULL,
                reference_type TEXT DEFAULT '',
                reference_id TEXT DEFAULT '',
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (product_id) REFERENCES products(id)
            )"""
        )
        conn.execute(
            """INSERT INTO stock_ledger_new(id, product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
               SELECT id, product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at FROM stock_ledger"""
        )
        conn.execute("DROP TABLE stock_ledger")
        conn.execute("ALTER TABLE stock_ledger_new RENAME TO stock_ledger")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON;")


def _migrate_users_rbac(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"
    ).fetchone()
    if not row:
        return
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
    sql_text = row["sql"] or ""
    if "'manager'" in sql_text and "permissions_json" in cols and "created_by_user_id" in cols:
        return
    allowed_roles = ", ".join(f"'{r}'" for r in USER_ROLES)
    perm_expr = "permissions_json" if "permissions_json" in cols else "''"
    created_by_expr = "created_by_user_id" if "created_by_user_id" in cols else "NULL"
    conn.execute("PRAGMA foreign_keys=OFF;")
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            f"""CREATE TABLE users_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ({allowed_roles})),
                full_name TEXT NOT NULL,
                company_name TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                email TEXT DEFAULT '',
                address TEXT DEFAULT '',
                gstin TEXT DEFAULT '',
                permissions_json TEXT NOT NULL DEFAULT '',
                created_by_user_id INTEGER,
                is_active INTEGER DEFAULT 1,
                created_at TEXT NOT NULL
            )"""
        )
        conn.execute(
            f"""INSERT INTO users_new(
                    id, username, password_hash, role, full_name, company_name,
                    phone, email, address, gstin, permissions_json, created_by_user_id,
                    is_active, created_at
                )
                SELECT id, username, password_hash, role, full_name, company_name,
                       phone, email, address, gstin, {perm_expr}, {created_by_expr},
                       is_active, created_at
                FROM users"""
        )
        conn.execute("DROP TABLE users")
        conn.execute("ALTER TABLE users_new RENAME TO users")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON;")


def _migrate_quotations_check(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='quotations'"
    ).fetchone()
    if not row:
        return
    sql_text = row["sql"] or ""
    if "'OPEN'" in sql_text and "'CLOSED'" in sql_text:
        return
    conn.execute("PRAGMA foreign_keys=OFF;")
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """CREATE TABLE quotations_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                quote_number TEXT UNIQUE NOT NULL,
                customer_id INTEGER,
                customer_name TEXT NOT NULL,
                customer_company TEXT DEFAULT '',
                customer_phone TEXT DEFAULT '',
                customer_email TEXT DEFAULT '',
                customer_address TEXT DEFAULT '',
                customer_gstin TEXT DEFAULT '',
                customer_state TEXT DEFAULT 'Haryana',
                quote_type TEXT NOT NULL DEFAULT 'B2B' CHECK(quote_type IN ('B2B', 'B2C')),
                quote_date TEXT NOT NULL,
                valid_until TEXT DEFAULT '',
                validity_days INTEGER NOT NULL DEFAULT 30,
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                label_printing_cost REAL NOT NULL DEFAULT 0,
                discount_mode TEXT NOT NULL DEFAULT 'AFTER_TAX',
                discount_amount REAL NOT NULL DEFAULT 0,
                additional_charges REAL NOT NULL DEFAULT 0,
                round_off REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('DRAFT', 'OPEN', 'SENT', 'ACCEPTED', 'CONVERTED', 'CLOSED', 'EXPIRED')),
                notes TEXT DEFAULT '',
                public_token TEXT UNIQUE NOT NULL,
                converted_bill_id INTEGER,
                created_at TEXT NOT NULL
            )"""
        )
        conn.execute(
            """INSERT INTO quotations_new(id, quote_number, customer_id, customer_name, customer_company, customer_phone, customer_email, customer_address, customer_gstin, customer_state, quote_type, quote_date, valid_until, validity_days, subtotal, gst_total, delivery_cost, label_printing_cost, discount_mode, discount_amount, additional_charges, round_off, grand_total, status, notes, public_token, converted_bill_id, created_at)
               SELECT id, quote_number, customer_id, customer_name, customer_company, customer_phone, customer_email, customer_address, customer_gstin, customer_state, quote_type, quote_date, valid_until, validity_days, subtotal, gst_total, delivery_cost, label_printing_cost, discount_mode, discount_amount, additional_charges, round_off, grand_total, status, notes, public_token, converted_bill_id, created_at FROM quotations"""
        )
        conn.execute("DROP TABLE quotations")
        conn.execute("ALTER TABLE quotations_new RENAME TO quotations")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON;")


def init_db() -> None:
    conn = get_db()
    allowed_sql = ", ".join(f"'{t}'" for t in STOCK_LEDGER_TYPES)
    allowed_roles = ", ".join(f"'{r}'" for r in USER_ROLES)
    try:
        conn.executescript(
            f"""
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ({allowed_roles})),
                full_name TEXT NOT NULL,
                company_name TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                email TEXT DEFAULT '',
                address TEXT DEFAULT '',
                gstin TEXT DEFAULT '',
                permissions_json TEXT NOT NULL DEFAULT '',
                created_by_user_id INTEGER,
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
                party_role TEXT NOT NULL DEFAULT 'CUSTOMER' CHECK(party_role IN ('CUSTOMER', 'SUPPLIER', 'BOTH')),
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
                change_type TEXT NOT NULL CHECK(change_type IN ({allowed_sql})),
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
                additional_charges REAL NOT NULL DEFAULT 0,
                round_off REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
                amount_received REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Cash',
                status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'CANCELLED')),
                is_historical INTEGER NOT NULL DEFAULT 0,
                source_summary_id INTEGER,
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
                status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('DRAFT', 'OPEN', 'SENT', 'ACCEPTED', 'CONVERTED', 'CLOSED', 'EXPIRED')),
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

            CREATE TABLE IF NOT EXISTS purchase_invoices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                purchase_number TEXT UNIQUE NOT NULL,
                supplier_invoice_no TEXT DEFAULT '',
                supplier_id INTEGER,
                supplier_name TEXT NOT NULL,
                supplier_phone TEXT DEFAULT '',
                supplier_gstin TEXT DEFAULT '',
                supplier_state TEXT DEFAULT 'Haryana',
                supplier_address TEXT DEFAULT '',
                purchase_date TEXT NOT NULL,
                due_date TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                cgst_total REAL NOT NULL DEFAULT 0,
                sgst_total REAL NOT NULL DEFAULT 0,
                igst_total REAL NOT NULL DEFAULT 0,
                delivery_cost REAL NOT NULL DEFAULT 0,
                other_charges REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
                amount_paid REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Bank Transfer',
                notes TEXT DEFAULT '',
                source_scan_json TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS purchase_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                purchase_id INTEGER NOT NULL,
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
                FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS payments_out (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_number TEXT UNIQUE NOT NULL,
                supplier_id INTEGER,
                supplier_name TEXT NOT NULL,
                purchase_id INTEGER,
                payment_date TEXT NOT NULL,
                amount REAL NOT NULL,
                discount_amount REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Bank Transfer',
                reference_no TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                expense_number TEXT UNIQUE NOT NULL,
                expense_date TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'General',
                party_name TEXT DEFAULT '',
                party_gstin TEXT DEFAULT '',
                original_invoice_no TEXT DEFAULT '',
                with_gst INTEGER NOT NULL DEFAULT 0,
                subtotal REAL NOT NULL DEFAULT 0,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                total_amount REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Cash',
                payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK(payment_status IN ('PAID', 'UNPAID')),
                notes TEXT DEFAULT '',
                linked_mfg_cost_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL,
                client_op_id TEXT UNIQUE NOT NULL,
                entity_type TEXT NOT NULL,
                temp_number TEXT DEFAULT '',
                assigned_number TEXT DEFAULT '',
                status TEXT NOT NULL CHECK(status IN ('APPLIED', 'CONFLICT_RESOLVED', 'REJECTED')),
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS payments_in (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_number TEXT UNIQUE NOT NULL,
                customer_id INTEGER,
                customer_name TEXT NOT NULL,
                customer_phone TEXT DEFAULT '',
                payment_date TEXT NOT NULL,
                amount_received REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                total_settled REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Cash',
                reference_no TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                created_by_user_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS payment_in_allocations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_in_id INTEGER NOT NULL,
                bill_id INTEGER NOT NULL,
                bill_number TEXT NOT NULL,
                amount_applied REAL NOT NULL DEFAULT 0,
                discount_applied REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (payment_in_id) REFERENCES payments_in(id) ON DELETE CASCADE,
                FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS sales_vouchers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                voucher_type TEXT NOT NULL CHECK(voucher_type IN ('SALES_RETURN', 'CREDIT_NOTE', 'DELIVERY_CHALLAN', 'PROFORMA')),
                voucher_number TEXT UNIQUE NOT NULL,
                voucher_date TEXT NOT NULL,
                due_date TEXT DEFAULT '',
                validity_days INTEGER DEFAULT 0,
                bill_type TEXT NOT NULL DEFAULT 'B2C' CHECK(bill_type IN ('B2B', 'B2C')),
                customer_id INTEGER,
                customer_name TEXT NOT NULL,
                customer_phone TEXT DEFAULT '',
                customer_address TEXT DEFAULT '',
                customer_gstin TEXT DEFAULT '',
                customer_state TEXT DEFAULT 'Haryana',
                linked_bill_id INTEGER,
                linked_bill_number TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                cgst_total REAL NOT NULL DEFAULT 0,
                sgst_total REAL NOT NULL DEFAULT 0,
                igst_total REAL NOT NULL DEFAULT 0,
                discount_mode TEXT NOT NULL DEFAULT 'AFTER_TAX',
                discount_amount REAL NOT NULL DEFAULT 0,
                additional_charges REAL NOT NULL DEFAULT 0,
                additional_charge_label TEXT DEFAULT '',
                additional_charge_gst_rate REAL NOT NULL DEFAULT 0,
                round_off REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                amount_received REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Cash',
                status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CONVERTED', 'CLOSED')),
                converted_bill_id INTEGER,
                public_token TEXT UNIQUE NOT NULL,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sales_voucher_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                voucher_id INTEGER NOT NULL,
                product_id INTEGER,
                sku TEXT DEFAULT '',
                item_name TEXT NOT NULL,
                hsn_code TEXT DEFAULT '',
                unit TEXT DEFAULT 'Unit',
                qty INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                discount_pct REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL,
                FOREIGN KEY (voucher_id) REFERENCES sales_vouchers(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS payment_out_allocations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_out_id INTEGER NOT NULL,
                purchase_id INTEGER NOT NULL,
                purchase_number TEXT NOT NULL,
                amount_applied REAL NOT NULL DEFAULT 0,
                discount_applied REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (payment_out_id) REFERENCES payments_out(id) ON DELETE CASCADE,
                FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS purchase_vouchers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                voucher_type TEXT NOT NULL CHECK(voucher_type IN ('PURCHASE_RETURN', 'DEBIT_NOTE', 'PURCHASE_ORDER')),
                voucher_number TEXT UNIQUE NOT NULL,
                voucher_date TEXT NOT NULL,
                valid_until TEXT DEFAULT '',
                validity_days INTEGER DEFAULT 30,
                supplier_id INTEGER,
                supplier_name TEXT NOT NULL,
                supplier_phone TEXT DEFAULT '',
                supplier_address TEXT DEFAULT '',
                supplier_gstin TEXT DEFAULT '',
                supplier_state TEXT DEFAULT 'Haryana',
                linked_purchase_id INTEGER,
                linked_purchase_number TEXT DEFAULT '',
                subtotal REAL NOT NULL DEFAULT 0,
                gst_total REAL NOT NULL DEFAULT 0,
                cgst_total REAL NOT NULL DEFAULT 0,
                sgst_total REAL NOT NULL DEFAULT 0,
                igst_total REAL NOT NULL DEFAULT 0,
                discount_mode TEXT NOT NULL DEFAULT 'AFTER_TAX',
                discount_amount REAL NOT NULL DEFAULT 0,
                additional_charges REAL NOT NULL DEFAULT 0,
                additional_charge_label TEXT DEFAULT '',
                additional_charge_gst_rate REAL NOT NULL DEFAULT 0,
                round_off REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                amount_received REAL NOT NULL DEFAULT 0,
                payment_mode TEXT DEFAULT 'Bank Transfer',
                status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CONVERTED', 'CLOSED')),
                converted_purchase_id INTEGER,
                public_token TEXT UNIQUE NOT NULL,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS purchase_voucher_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                voucher_id INTEGER NOT NULL,
                product_id INTEGER,
                sku TEXT DEFAULT '',
                item_name TEXT NOT NULL,
                hsn_code TEXT DEFAULT '',
                unit TEXT DEFAULT 'Unit',
                qty INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                discount_pct REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL,
                FOREIGN KEY (voucher_id) REFERENCES purchase_vouchers(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS expense_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                expense_id INTEGER NOT NULL,
                item_name TEXT NOT NULL,
                item_type TEXT NOT NULL DEFAULT 'PRODUCT',
                hsn_code TEXT DEFAULT '',
                unit TEXT DEFAULT 'Unit',
                qty REAL NOT NULL DEFAULT 1,
                unit_price REAL NOT NULL DEFAULT 0,
                discount_pct REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                gst_rate REAL NOT NULL DEFAULT 0,
                gst_amount REAL NOT NULL DEFAULT 0,
                itc_eligibility TEXT NOT NULL DEFAULT 'ELIGIBLE',
                line_total REAL NOT NULL DEFAULT 0,
                FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS bank_accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_name TEXT NOT NULL,
                account_type TEXT NOT NULL DEFAULT 'BANK' CHECK(account_type IN ('CASH', 'BANK')),
                opening_balance REAL NOT NULL DEFAULT 0,
                as_of_date TEXT DEFAULT '',
                account_number TEXT DEFAULT '',
                ifsc_code TEXT DEFAULT '',
                holder_name TEXT DEFAULT '',
                bank_name TEXT DEFAULT '',
                branch_name TEXT DEFAULT '',
                upi_id TEXT DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bank_transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id INTEGER NOT NULL,
                transfer_group_id TEXT DEFAULT '',
                txn_type TEXT NOT NULL CHECK(txn_type IN ('ADJUST_ADD', 'ADJUST_REDUCE', 'TRANSFER_IN', 'TRANSFER_OUT')),
                txn_number TEXT UNIQUE NOT NULL,
                txn_date TEXT NOT NULL,
                party_name TEXT DEFAULT '',
                payment_mode TEXT DEFAULT 'Cash',
                amount REAL NOT NULL DEFAULT 0,
                notes TEXT DEFAULT '',
                created_by_user_id INTEGER,
                created_at TEXT NOT NULL,
                FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS automated_bills (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                schedule_number TEXT UNIQUE NOT NULL,
                schedule_name TEXT DEFAULT '',
                bill_type TEXT NOT NULL DEFAULT 'B2C' CHECK(bill_type IN ('B2B', 'B2C')),
                customer_id INTEGER,
                customer_name TEXT NOT NULL,
                customer_phone TEXT DEFAULT '',
                customer_gstin TEXT DEFAULT '',
                customer_state TEXT DEFAULT 'Haryana',
                customer_address TEXT DEFAULT '',
                start_date TEXT NOT NULL,
                end_date TEXT DEFAULT '',
                repeat_every_n INTEGER NOT NULL DEFAULT 1,
                repeat_unit TEXT NOT NULL DEFAULT 'Months' CHECK(repeat_unit IN ('Days', 'Weeks', 'Months', 'Years')),
                payment_terms_days INTEGER NOT NULL DEFAULT 7,
                next_run_date TEXT NOT NULL,
                last_run_date TEXT DEFAULT '',
                generated_count INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'PAUSED', 'COMPLETED')),
                items_json TEXT NOT NULL,
                delivery_cost REAL NOT NULL DEFAULT 0,
                label_printing_cost REAL NOT NULL DEFAULT 0,
                additional_charges REAL NOT NULL DEFAULT 0,
                additional_charge_label TEXT DEFAULT '',
                additional_charge_gst_rate REAL NOT NULL DEFAULT 0,
                discount_mode TEXT NOT NULL DEFAULT 'AFTER_TAX',
                discount_amount REAL NOT NULL DEFAULT 0,
                auto_round_off INTEGER NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL DEFAULT 0,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                actor_user_id INTEGER,
                actor_name TEXT DEFAULT '',
                activity TEXT NOT NULL,
                details TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        # Safe column & constraint migrations for existing local DBs
        _migrate_stock_ledger_check(conn)
        _migrate_users_rbac(conn)

        safe_alters = (
            ("bills", "previous_balance", "REAL NOT NULL DEFAULT 0"),
            ("bills", "total_balance", "REAL NOT NULL DEFAULT 0"),
            ("bills", "due_date", "TEXT DEFAULT ''"),
            ("bills", "amount_received", "REAL NOT NULL DEFAULT 0"),
            ("bills", "additional_charges", "REAL NOT NULL DEFAULT 0"),
            ("bills", "round_off", "REAL NOT NULL DEFAULT 0"),
            ("bills", "status", "TEXT NOT NULL DEFAULT 'ACTIVE'"),
            ("bills", "is_historical", "INTEGER NOT NULL DEFAULT 0"),
            ("bills", "source_summary_id", "INTEGER"),
            ("bills", "discount_mode", "TEXT NOT NULL DEFAULT 'AFTER_TAX'"),
            ("bills", "additional_charge_label", "TEXT DEFAULT ''"),
            ("bills", "additional_charge_gst_rate", "REAL NOT NULL DEFAULT 0"),
            ("bills", "settlement_discount", "REAL NOT NULL DEFAULT 0"),
            ("bills", "payment_terms_days", "INTEGER NOT NULL DEFAULT 7"),
            ("bills", "payment_breakdown_json", "TEXT DEFAULT ''"),
            ("bills", "repeat_config_json", "TEXT DEFAULT ''"),
            ("bill_items", "discount_pct", "REAL NOT NULL DEFAULT 0"),
            ("bill_items", "discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("quotations", "customer_id", "INTEGER"),
            ("quotations", "customer_state", "TEXT DEFAULT 'Haryana'"),
            ("quotations", "validity_days", "INTEGER NOT NULL DEFAULT 30"),
            ("quotations", "discount_mode", "TEXT NOT NULL DEFAULT 'AFTER_TAX'"),
            ("quotations", "discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("quotations", "additional_charges", "REAL NOT NULL DEFAULT 0"),
            ("quotations", "round_off", "REAL NOT NULL DEFAULT 0"),
            ("quotation_items", "hsn_code", "TEXT DEFAULT ''"),
            ("quotation_items", "discount_pct", "REAL NOT NULL DEFAULT 0"),
            ("quotation_items", "discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("customers", "party_role", "TEXT NOT NULL DEFAULT 'CUSTOMER'"),
            ("customers", "category", "TEXT DEFAULT ''"),
            ("customers", "pan", "TEXT DEFAULT ''"),
            ("customers", "opening_balance", "REAL NOT NULL DEFAULT 0"),
            ("customers", "opening_balance_type", "TEXT NOT NULL DEFAULT 'TO_COLLECT'"),
            ("customers", "pincode", "TEXT DEFAULT ''"),
            ("customers", "city", "TEXT DEFAULT ''"),
            ("customers", "shipping_addresses_json", "TEXT DEFAULT ''"),
            ("customers", "credit_period_days", "INTEGER NOT NULL DEFAULT 30"),
            ("customers", "credit_limit", "REAL NOT NULL DEFAULT 0"),
            ("customers", "contact_person", "TEXT DEFAULT ''"),
            ("customers", "contact_dob", "TEXT DEFAULT ''"),
            ("customers", "bank_account_no", "TEXT DEFAULT ''"),
            ("customers", "bank_ifsc", "TEXT DEFAULT ''"),
            ("customers", "bank_holder_name", "TEXT DEFAULT ''"),
            ("customers", "bank_name", "TEXT DEFAULT ''"),
            ("customers", "bank_branch", "TEXT DEFAULT ''"),
            ("customers", "upi_id", "TEXT DEFAULT ''"),
            ("products", "item_type", "TEXT NOT NULL DEFAULT 'PRODUCT'"),
            ("products", "purchase_price", "REAL NOT NULL DEFAULT 0"),
            ("products", "sales_tax_inclusive", "INTEGER NOT NULL DEFAULT 0"),
            ("products", "purchase_tax_inclusive", "INTEGER NOT NULL DEFAULT 0"),
            ("products", "secondary_unit", "TEXT DEFAULT ''"),
            ("products", "conversion_rate", "REAL NOT NULL DEFAULT 1"),
            ("products", "discount_type", "TEXT NOT NULL DEFAULT 'PERCENT'"),
            ("products", "discount_value", "REAL NOT NULL DEFAULT 0"),
            ("products", "enable_batching", "INTEGER NOT NULL DEFAULT 0"),
            ("products", "enable_low_stock_alert", "INTEGER NOT NULL DEFAULT 1"),
            ("products", "batch_no", "TEXT DEFAULT ''"),
            ("products", "expiry_date", "TEXT DEFAULT ''"),
            ("products", "mfg_date", "TEXT DEFAULT ''"),
            ("products", "wholesale_min_qty", "INTEGER NOT NULL DEFAULT 0"),
            ("purchase_invoices", "discount_mode", "TEXT NOT NULL DEFAULT 'AFTER_TAX'"),
            ("purchase_invoices", "payment_terms_days", "INTEGER NOT NULL DEFAULT 30"),
            ("purchase_invoices", "additional_charges", "REAL NOT NULL DEFAULT 0"),
            ("purchase_invoices", "additional_charge_gst_rate", "REAL NOT NULL DEFAULT 0"),
            ("purchase_invoices", "round_off", "REAL NOT NULL DEFAULT 0"),
            ("purchase_invoices", "settlement_discount", "REAL NOT NULL DEFAULT 0"),
            ("purchase_items", "discount_pct", "REAL NOT NULL DEFAULT 0"),
            ("purchase_items", "discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("purchase_items", "batch_no", "TEXT DEFAULT ''"),
            ("purchase_items", "expiry_date", "TEXT DEFAULT ''"),
            ("purchase_items", "mfg_date", "TEXT DEFAULT ''"),
            ("expenses", "place_of_supply", "TEXT DEFAULT 'Haryana'"),
            ("expenses", "discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("expenses", "additional_charges", "REAL NOT NULL DEFAULT 0"),
            ("expenses", "itc_eligibility", "TEXT NOT NULL DEFAULT 'ELIGIBLE'"),
        )
        col_cache: dict[str, set[str]] = {}
        for tbl, col, ddl in safe_alters:
            if tbl not in col_cache:
                col_cache[tbl] = {r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
            if col not in col_cache[tbl]:
                conn.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {ddl}")
                col_cache[tbl].add(col)

        _migrate_quotations_check(conn)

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
            "show_roadmap_modules": "0",
            "gemini_api_key": "",
            "signature_data": "",
            "bank_account_name": "Vanya Traders",
            "bank_ifsc": "HDFC0003465",
            "bank_account_no": "50200095425586",
            "bank_name": "BHOPANI",
            "upi_id": "8510802777@hdfcbank",
            "terms_conditions": "1. Goods once sold will not be taken back or exchanged\n2. All disputes are subject to Faridabad jurisdiction only",
            "invoice_prefix": "VT/IN/26-27/",
            "default_due_days": "7",
            "invoice_seq": "1",
            "purchase_seq": "1",
            "payout_seq": "1",
            "expense_seq": "1",
            "b2b_seq": "1",
            "b2c_seq": "1",
            "quote_seq": "1",
            "order_seq": "1",
            "payin_seq": "1",
            "sales_return_seq": "1",
            "credit_note_seq": "1",
            "challan_seq": "1",
            "proforma_seq": "1",
            "purchase_return_seq": "1",
            "debit_note_seq": "1",
            "po_seq": "1",
            "bank_txn_seq": "1",
            "autobill_seq": "1",
            "invoice_theme": "Stylish",
            "invoice_theme_color": "#4c3cce",
            "invoice_print_options_json": '{"show_party_balance":true,"show_hsn":true,"show_phone":true,"show_signature":true,"show_bank":true,"show_qr":true}',
            "thermal_template": "Compact",
            "thermal_paper_size": "3 Inch",
            "barcode_label_size": "50x25mm",
            "reminder_config_json": '{"due_before_3d":true,"due_on_day":true,"low_stock":true,"daily_summary":false}',
            "ca_sharing_json": '{"ca_name":"","ca_email":"","ca_phone":"","auto_share_gstr1":false,"auto_share_gstr2":false}',
            "pos_settings_json": '{"hide_customer":false,"fully_paid":true,"round_off":true,"hide_mrp":false,"printer_type":"Thermal (3 Inch)"}',
        }
        for k, v in defaults.items():
            conn.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v))

        if conn.execute("SELECT COUNT(*) FROM bank_accounts WHERE account_type = 'CASH'").fetchone()[0] == 0:
            conn.execute(
                """INSERT INTO bank_accounts(account_name, account_type, opening_balance, as_of_date, bank_name, is_active, created_at)
                   VALUES ('Cash in Hand', 'CASH', 0, ?, 'Cash Register', 1, ?)""",
                (today_str(), now_iso()),
            )
        if conn.execute("SELECT COUNT(*) FROM bank_accounts WHERE account_type = 'BANK'").fetchone()[0] == 0:
            conn.execute(
                """INSERT INTO bank_accounts(account_name, account_type, opening_balance, as_of_date, account_number, ifsc_code, holder_name, bank_name, branch_name, upi_id, is_active, created_at)
                   VALUES ('Primary HDFC Bank', 'BANK', 0, ?, '50200095425586', 'HDFC0003465', 'Vanya Traders', 'HDFC Bank', 'BHOPANI', '8510802777@hdfcbank', 1, ?)""",
                (today_str(), now_iso()),
            )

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

        prod_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        if prod_count == 0 and os.environ.get("VANYABILL_SEED_DEMO", "1") == "1":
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
        backfill_missing_payments_in(conn)
        conn.commit()
    finally:
        conn.close()


def backfill_missing_payments_in(conn: sqlite3.Connection) -> None:
    """Create missing Payment In receipts for bills paid before payment sync was wired."""
    rows = conn.execute(
        """SELECT b.id, b.bill_number, b.customer_id, b.customer_name, b.customer_phone,
                  b.bill_date, b.grand_total, b.amount_received, b.payment_mode, b.is_historical,
                  s.amount AS imp_amount, s.remaining_amount AS imp_remaining, s.invoice_status AS imp_status,
                  COALESCE((SELECT SUM(pa.amount_applied) FROM payment_in_allocations pa WHERE pa.bill_id = b.id), 0) AS alloc_paid
           FROM bills b
           LEFT JOIN imported_sales_summaries s ON s.id = b.source_summary_id
           WHERE COALESCE(b.status, 'ACTIVE') != 'CANCELLED' AND b.amount_received > 0"""
    ).fetchall()
    for r in rows:
        amt_rec = round(float(r["amount_received"] or 0), 2)
        alloc_paid = round(float(r["alloc_paid"] or 0), 2)
        if r["is_historical"] and r["imp_status"] is not None:
            st_low = (r["imp_status"] or "").strip().lower()
            imported_paid = float(r["grand_total"] or 0) if st_low == "paid" else max(0.0, round(float(r["imp_amount"] or 0) - float(r["imp_remaining"] or 0), 2))
        else:
            imported_paid = 0.0
        missing = round(amt_rec - imported_paid - alloc_paid, 2)
        if missing <= 0.05:
            continue
        pay_num = next_serial(conn, "payin_seq", "PAYIN")
        now = now_iso()
        mode = (r["payment_mode"] or "Cash").strip() or "Cash"
        pdate = r["bill_date"] or today_str()
        cur = conn.execute(
            """INSERT INTO payments_in(
                   payment_number, customer_id, customer_name, customer_phone, payment_date,
                   amount_received, discount_amount, total_settled, payment_mode, reference_no, notes, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)""",
            (pay_num, r["customer_id"], r["customer_name"], r["customer_phone"] or "", pdate, missing, missing, mode, r["bill_number"], f"Synced payment for {r['bill_number']}", now),
        )
        conn.execute(
            """INSERT INTO payment_in_allocations(payment_in_id, bill_id, bill_number, amount_applied, discount_applied, created_at)
               VALUES (?, ?, ?, ?, 0, ?)""",
            (cur.lastrowid, r["id"], r["bill_number"], missing, now),
        )


def next_serial(conn: sqlite3.Connection, seq_key: str, prefix: str) -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (seq_key,)).fetchone()
    num = int(row["value"]) if row else 1
    conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (seq_key, str(num + 1)))
    yr = datetime.now().strftime("%Y")
    return f"{prefix}-{yr}-{num:04d}"


def next_invoice_number(conn: sqlite3.Connection) -> str:
    prefix_row = conn.execute("SELECT value FROM settings WHERE key = 'invoice_prefix'").fetchone()
    seq_row = conn.execute("SELECT value FROM settings WHERE key = 'invoice_seq'").fetchone()
    prefix = (prefix_row["value"] if prefix_row and prefix_row["value"] else "VT/IN/26-27/").strip()
    num = int(seq_row["value"]) if seq_row else 1
    conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('invoice_seq', ?)", (str(num + 1),))
    return f"{prefix}{num:04d}"


def row_to_dict(row: sqlite3.Row | None) -> dict | None:
    if row is None:
        return None
    return dict(row)


def rows_to_list(rows: list[sqlite3.Row]) -> list[dict]:
    return [dict(r) for r in rows]
