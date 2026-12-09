"""Customers, suppliers, and client portal login API handlers."""

from __future__ import annotations

import sqlite3

from vanyabill.auth import hash_password
from vanyabill.db import now_iso, rows_to_list


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/customers":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        ctype = qs.get("type", [""])[0]
        if ctype in ("B2B", "B2C"):
            rows = conn.execute("SELECT * FROM customers WHERE customer_type = ? ORDER BY id DESC", (ctype,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM customers ORDER BY id DESC").fetchall()
        handler.send_json({"customers": rows_to_list(rows)})
        return True

    if path == "/api/clients":
        if user["role"] != "admin":
            handler.send_json({"error": "Admin access required"}, 403)
            return True
        rows = conn.execute(
            "SELECT id, username, full_name, company_name, phone, email, address, gstin, is_active, created_at FROM users WHERE role = 'client' ORDER BY id DESC"
        ).fetchall()
        handler.send_json({"clients": rows_to_list(rows)})
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, path: str, body: dict) -> bool:
    if path == "/api/customers":
        name = (body.get("name") or "").strip()
        gstin = (body.get("gstin") or "").strip()
        ctype = body.get("customer_type") or ("B2B" if gstin else "B2C")
        role = (body.get("party_role") or "CUSTOMER").upper()
        if role not in ("CUSTOMER", "SUPPLIER", "BOTH"):
            role = "CUSTOMER"
        if not name:
            handler.send_json({"error": "Customer name is required"}, 400)
            return True
        cur = conn.execute(
            """INSERT INTO customers(name, company_name, customer_type, party_role, phone, email, address, gstin, state, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (name, body.get("company_name") or "", ctype, role, body.get("phone") or "", body.get("email") or "", body.get("address") or "", gstin, body.get("state") or "Haryana", now_iso()),
        )
        handler.send_json({"id": cur.lastrowid}, 201)
        return True

    if path == "/api/clients":
        username = (body.get("username") or "").strip()
        password = body.get("password") or ""
        full_name = (body.get("full_name") or "").strip()
        if not username or not password or not full_name:
            handler.send_json({"error": "Username, password, and full name are required"}, 400)
            return True
        try:
            cur = conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, created_at)
                   VALUES (?, ?, 'client', ?, ?, ?, ?, ?, ?, ?)""",
                (username, hash_password(password), full_name, body.get("company_name") or "", body.get("phone") or "", body.get("email") or "", body.get("address") or "", body.get("gstin") or "", now_iso()),
            )
            handler.send_json({"id": cur.lastrowid, "username": username}, 201)
        except sqlite3.IntegrityError:
            handler.send_json({"error": f"Username '{username}' already exists"}, 409)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, path: str, body: dict) -> bool:
    if path.startswith("/api/customers/") and len(path.strip("/").split("/")) == 3:
        cid = int(path.split("/")[3])
        name = (body.get("name") or "").strip()
        if not name:
            handler.send_json({"error": "Party name is required"}, 400)
            return True
        gstin = (body.get("gstin") or "").strip()
        ctype = body.get("customer_type") or ("B2B" if gstin else "B2C")
        role = (body.get("party_role") or "CUSTOMER").upper()
        if role not in ("CUSTOMER", "SUPPLIER", "BOTH"):
            role = "CUSTOMER"
        conn.execute(
            """UPDATE customers SET name=?, company_name=?, customer_type=?, party_role=?, phone=?, email=?, address=?, gstin=?, state=? WHERE id=?""",
            (name, body.get("company_name") or "", ctype, role, body.get("phone") or "", body.get("email") or "", body.get("address") or "", gstin, body.get("state") or "Haryana", cid),
        )
        handler.send_json({"ok": True})
        return True
    return False
