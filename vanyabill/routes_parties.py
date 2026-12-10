"""Customers, suppliers, client portal links, and RBAC user management API handlers."""

from __future__ import annotations

import json
import re
import sqlite3

from vanyabill.auth import ALL_PERMISSIONS, ROLE_PERMISSIONS, USER_ROLES, authorize, hash_password, normalize_phone, resolve_permissions
from vanyabill.db import now_iso, rows_to_list

STAFF_ROLES = ("admin", "manager", "biller", "ca", "accountant")


def _find_client_user_for_customer(conn: sqlite3.Connection, cust: sqlite3.Row | dict) -> dict | None:
    cphone = normalize_phone(cust["phone"])
    cname = (cust["name"] or "").strip().lower()
    ccomp = (cust["company_name"] or "").strip().lower()
    for row in conn.execute("SELECT * FROM users WHERE role = 'client' ORDER BY id ASC").fetchall():
        if cphone and normalize_phone(row["phone"]) == cphone:
            return dict(row)
        rname = (row["full_name"] or "").strip().lower()
        rcomp = (row["company_name"] or "").strip().lower()
        if cname and cname in (rname, rcomp):
            return dict(row)
        if ccomp and ccomp in (rname, rcomp):
            return dict(row)
    return None


def _phone_in_use(conn: sqlite3.Connection, norm_phone: str, exclude_user_id: int | None = None) -> bool:
    if len(norm_phone) < 7:
        return False
    for row in conn.execute("SELECT id, phone FROM users WHERE phone != ''").fetchall():
        if exclude_user_id and row["id"] == exclude_user_id:
            continue
        if normalize_phone(row["phone"]) == norm_phone:
            return True
    return False


def _serialize_user(row: sqlite3.Row | dict) -> dict:
    d = dict(row)
    d.pop("password_hash", None)
    d["permissions"] = resolve_permissions(d["role"], d.get("permissions_json"))
    return d


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/customers":
        if not authorize(handler, user, "parties", "sales", "view_sales", "purchases", "reports"):
            return True
        ctype = qs.get("type", [""])[0]
        if ctype in ("B2B", "B2C"):
            rows = conn.execute("SELECT * FROM customers WHERE customer_type = ? ORDER BY id DESC", (ctype,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM customers ORDER BY id DESC").fetchall()
        customers = rows_to_list(rows)
        client_rows = rows_to_list(
            conn.execute("SELECT id, username, full_name, company_name, phone, is_active FROM users WHERE role = 'client'").fetchall()
        )
        by_phone = {normalize_phone(u["phone"]): u for u in client_rows if len(normalize_phone(u["phone"])) >= 7}
        by_name: dict[str, dict] = {}
        for u in client_rows:
            for key in (u["full_name"], u["company_name"]):
                k = (key or "").strip().lower()
                if k:
                    by_name[k] = u
        for c in customers:
            cp = normalize_phone(c.get("phone"))
            matched = (by_phone.get(cp) if len(cp) >= 7 else None) or by_name.get((c.get("name") or "").strip().lower()) or by_name.get((c.get("company_name") or "").strip().lower())
            c["portal_enabled"] = bool(matched and matched["is_active"])
            c["portal_user_id"] = matched["id"] if matched else None
            c["portal_username"] = matched["username"] if matched else ""
        handler.send_json({"customers": customers})
        return True

    if path == "/api/clients":
        if not authorize(handler, user, "parties"):
            return True
        rows = conn.execute(
            "SELECT id, username, full_name, company_name, phone, email, address, gstin, is_active, created_at FROM users WHERE role = 'client' ORDER BY id DESC"
        ).fetchall()
        handler.send_json({"clients": rows_to_list(rows)})
        return True

    if path == "/api/users":
        if not authorize(handler, user, "settings"):
            return True
        rows = conn.execute(
            """SELECT id, username, role, full_name, company_name, phone, email,
                      address, gstin, permissions_json, created_by_user_id, is_active, created_at
               FROM users WHERE role != 'client' ORDER BY id ASC"""
        ).fetchall()
        handler.send_json({
            "users": [_serialize_user(r) for r in rows],
            "roles": list(STAFF_ROLES),
            "role_presets": {k: list(v) for k, v in ROLE_PERMISSIONS.items() if k in STAFF_ROLES},
            "all_permissions": [p for p in ALL_PERMISSIONS if p != "client_portal"],
        })
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/customers":
        if not authorize(handler, user, "parties", "sales", "purchases"):
            return True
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

    if path.startswith("/api/parties/") and path.endswith("/portal-toggle"):
        if not authorize(handler, user, "parties"):
            return True
        cid = int(path.split("/")[3])
        cust = conn.execute("SELECT * FROM customers WHERE id = ?", (cid,)).fetchone()
        if not cust:
            handler.send_json({"error": "Party not found"}, 404)
            return True
        enable = bool(body.get("enabled"))
        existing = _find_client_user_for_customer(conn, cust)
        if not enable:
            if existing:
                conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (existing["id"],))
            handler.send_json({"ok": True, "portal_enabled": False, "portal_user_id": existing["id"] if existing else None})
            return True

        password = (body.get("password") or "").strip()
        username = (body.get("username") or "").strip()
        if existing:
            updates = ["is_active = 1"]
            params: list = []
            if password:
                if len(password) < 6:
                    handler.send_json({"error": "Password must be at least 6 characters"}, 400)
                    return True
                updates.append("password_hash = ?")
                params.append(hash_password(password))
            if cust["phone"] and not existing["phone"]:
                updates.append("phone = ?")
                params.append(cust["phone"])
            params.append(existing["id"])
            conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", params)
            handler.send_json({
                "ok": True,
                "portal_enabled": True,
                "portal_user_id": existing["id"],
                "portal_username": existing["username"],
            })
            return True

        if not password or len(password) < 6:
            handler.send_json({"error": "Set a password (min 6 characters) to enable Client Portal for this party"}, 400)
            return True
        norm_phone = normalize_phone(cust["phone"])
        if _phone_in_use(conn, norm_phone):
            handler.send_json({"error": "Phone number already belongs to another portal/staff account"}, 409)
            return True
        if not username:
            base = norm_phone if len(norm_phone) >= 7 else re.sub(r"[^a-z0-9]+", "", (cust["name"] or "party").lower())[:16] or "client"
            username = base
            suffix = 1
            while conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
                suffix += 1
                username = f"{base}{suffix}"
        try:
            cur = conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, permissions_json, created_by_user_id, is_active, created_at)
                   VALUES (?, ?, 'client', ?, ?, ?, ?, ?, ?, '', ?, 1, ?)""",
                (
                    username,
                    hash_password(password),
                    cust["name"],
                    cust["company_name"] or cust["name"],
                    cust["phone"] or "",
                    cust["email"] or "",
                    cust["address"] or "",
                    cust["gstin"] or "",
                    user["id"],
                    now_iso(),
                ),
            )
            handler.send_json({
                "ok": True,
                "portal_enabled": True,
                "portal_user_id": cur.lastrowid,
                "portal_username": username,
            }, 201)
        except sqlite3.IntegrityError:
            handler.send_json({"error": f"Username '{username}' already exists"}, 409)
        return True

    if path == "/api/clients":
        if not authorize(handler, user, "parties"):
            return True
        username = (body.get("username") or "").strip()
        password = body.get("password") or ""
        full_name = (body.get("full_name") or "").strip()
        if not username or not password or not full_name:
            handler.send_json({"error": "Username, password, and full name are required"}, 400)
            return True
        norm_phone = normalize_phone(body.get("phone"))
        if _phone_in_use(conn, norm_phone):
            handler.send_json({"error": "Phone number already in use"}, 409)
            return True
        try:
            cur = conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, address, gstin, created_by_user_id, created_at)
                   VALUES (?, ?, 'client', ?, ?, ?, ?, ?, ?, ?, ?)""",
                (username, hash_password(password), full_name, body.get("company_name") or "", body.get("phone") or "", body.get("email") or "", body.get("address") or "", body.get("gstin") or "", user["id"], now_iso()),
            )
            handler.send_json({"id": cur.lastrowid, "username": username}, 201)
        except sqlite3.IntegrityError:
            handler.send_json({"error": f"Username '{username}' already exists"}, 409)
        return True

    if path == "/api/users":
        if not authorize(handler, user, "settings"):
            return True
        role = (body.get("role") or "biller").strip().lower()
        if role not in STAFF_ROLES:
            handler.send_json({"error": f"Invalid role. Allowed: {', '.join(STAFF_ROLES)}"}, 400)
            return True
        if role == "admin" and user["role"] != "admin":
            handler.send_json({"error": "Only an Admin can create another Admin account"}, 403)
            return True
        full_name = (body.get("full_name") or "").strip()
        phone = (body.get("phone") or "").strip()
        username = (body.get("username") or "").strip() or normalize_phone(phone)
        password = body.get("password") or ""
        if not full_name or not username or len(password) < 6:
            handler.send_json({"error": "Full name, username/phone, and password (min 6 chars) are required"}, 400)
            return True
        norm_phone = normalize_phone(phone)
        if _phone_in_use(conn, norm_phone):
            handler.send_json({"error": "Phone number already belongs to another user"}, 409)
            return True
        custom_perms = body.get("permissions")
        perm_json = ""
        if isinstance(custom_perms, list):
            clean_perms = [p for p in custom_perms if isinstance(p, str) and p in ALL_PERMISSIONS and p != "client_portal"]
            perm_json = json.dumps(clean_perms)
        try:
            cur = conn.execute(
                """INSERT INTO users(username, password_hash, role, full_name, company_name, phone, email, permissions_json, created_by_user_id, is_active, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
                (
                    username,
                    hash_password(password),
                    role,
                    full_name,
                    body.get("company_name") or "",
                    phone,
                    body.get("email") or "",
                    perm_json,
                    user["id"],
                    now_iso(),
                ),
            )
            created = conn.execute(
                """SELECT id, username, role, full_name, company_name, phone, email, address, gstin, permissions_json, created_by_user_id, is_active, created_at
                   FROM users WHERE id = ?""",
                (cur.lastrowid,),
            ).fetchone()
            handler.send_json({"user": _serialize_user(created)}, 201)
        except sqlite3.IntegrityError:
            handler.send_json({"error": f"Username '{username}' already exists"}, 409)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path.startswith("/api/customers/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "parties", "sales", "purchases"):
            return True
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

    if path.startswith("/api/users/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "settings"):
            return True
        uid = int(path.split("/")[3])
        target = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        if not target or target["role"] not in USER_ROLES:
            handler.send_json({"error": "User not found"}, 404)
            return True
        new_role = (body.get("role") or target["role"]).strip().lower()
        if new_role not in STAFF_ROLES and target["role"] != "client":
            handler.send_json({"error": "Invalid role"}, 400)
            return True
        if (target["role"] == "admin" or new_role == "admin") and user["role"] != "admin":
            handler.send_json({"error": "Only an Admin can modify an Admin account"}, 403)
            return True
        if uid == user["id"] and body.get("is_active") is False:
            handler.send_json({"error": "You cannot deactivate your own logged-in account"}, 400)
            return True
        phone = body.get("phone") if body.get("phone") is not None else target["phone"]
        norm_phone = normalize_phone(phone)
        if _phone_in_use(conn, norm_phone, exclude_user_id=uid):
            handler.send_json({"error": "Phone number already belongs to another user"}, 409)
            return True
        perm_json = target["permissions_json"]
        if isinstance(body.get("permissions"), list):
            clean_perms = [p for p in body["permissions"] if isinstance(p, str) and p in ALL_PERMISSIONS and p != "client_portal"]
            perm_json = json.dumps(clean_perms)
        elif body.get("reset_permissions"):
            perm_json = ""
        is_active = 1 if body.get("is_active", bool(target["is_active"])) else 0
        new_pw = (body.get("password") or "").strip()
        if new_pw:
            if len(new_pw) < 6:
                handler.send_json({"error": "Password must be at least 6 characters"}, 400)
                return True
            pw_hash = hash_password(new_pw)
        else:
            pw_hash = target["password_hash"]
        conn.execute(
            """UPDATE users
               SET role = ?, full_name = ?, phone = ?, email = ?, permissions_json = ?, password_hash = ?, is_active = ?
               WHERE id = ?""",
            (
                new_role,
                (body.get("full_name") or target["full_name"]).strip(),
                (phone or "").strip(),
                (body.get("email") if body.get("email") is not None else target["email"]).strip(),
                perm_json,
                pw_hash,
                is_active,
                uid,
            ),
        )
        updated = conn.execute(
            """SELECT id, username, role, full_name, company_name, phone, email, address, gstin, permissions_json, created_by_user_id, is_active, created_at
               FROM users WHERE id = ?""",
            (uid,),
        ).fetchone()
        handler.send_json({"ok": True, "user": _serialize_user(updated)})
        return True

    return False
