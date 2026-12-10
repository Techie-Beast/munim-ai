"""Password hashing, RBAC permissions, and bearer-session authentication helpers."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from datetime import datetime

USER_ROLES = ("admin", "manager", "biller", "ca", "accountant", "client")

ALL_PERMISSIONS = (
    "dashboard",
    "sales",
    "view_sales",
    "parties",
    "inventory",
    "purchases",
    "expenses",
    "reports",
    "ai_scan",
    "settings",
    "client_portal",
)

ROLE_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "admin": (
        "dashboard",
        "sales",
        "view_sales",
        "parties",
        "inventory",
        "purchases",
        "expenses",
        "reports",
        "ai_scan",
        "settings",
    ),
    "manager": (
        "dashboard",
        "sales",
        "view_sales",
        "parties",
        "inventory",
        "purchases",
        "expenses",
        "reports",
        "ai_scan",
        "settings",
    ),
    "biller": (
        "dashboard",
        "sales",
        "view_sales",
        "parties",
        "inventory",
        "ai_scan",
    ),
    "ca": (
        "dashboard",
        "view_sales",
        "parties",
        "purchases",
        "expenses",
        "reports",
    ),
    "accountant": (
        "dashboard",
        "view_sales",
        "parties",
        "purchases",
        "expenses",
        "reports",
        "ai_scan",
    ),
    "client": ("client_portal",),
}


def normalize_phone(phone: str | None) -> str:
    digits = re.sub(r"\D+", "", str(phone or ""))
    if len(digits) > 10:
        return digits[-10:]
    return digits


def resolve_permissions(role: str, permissions_json: str | None = "") -> list[str]:
    if role == "admin":
        return list(ROLE_PERMISSIONS["admin"])
    raw = (permissions_json or "").strip()
    if raw.startswith("["):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                valid = [p for p in parsed if isinstance(p, str) and p in ALL_PERMISSIONS]
                if "sales" in valid and "view_sales" not in valid:
                    valid.append("view_sales")
                return valid
        except Exception:
            pass
    return list(ROLE_PERMISSIONS.get(role, ()))


def has_permission(user: dict | None, perm: str) -> bool:
    if not user:
        return False
    role = user.get("role")
    if role == "admin" and perm != "client_portal":
        return True
    perms = set(user.get("permissions") or resolve_permissions(str(role or ""), user.get("permissions_json")))
    if perm == "view_sales":
        return "view_sales" in perms or "sales" in perms
    return perm in perms


def hash_password(password: str, salt: str | None = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, _ = stored.split("$", 1)
        return secrets.compare_digest(hash_password(password, salt), stored)
    except Exception:
        return False


def get_current_user(handler, conn: sqlite3.Connection) -> dict | None:
    auth = handler.headers.get("Authorization", "")
    token = ""
    if auth.startswith("Bearer "):
        token = auth[7:].strip()
    if not token:
        return None
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    row = conn.execute(
        """SELECT u.id, u.username, u.role, u.full_name, u.company_name, u.phone,
                  u.email, u.address, u.gstin, u.permissions_json, u.created_by_user_id
           FROM sessions s JOIN users u ON s.user_id = u.id
           WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1""",
        (token, now),
    ).fetchone()
    if row is None:
        return None
    user = dict(row)
    user["permissions"] = resolve_permissions(user["role"], user.get("permissions_json"))
    return user


def require_auth(handler, conn: sqlite3.Connection, role: str | None = None) -> dict | None:
    user = get_current_user(handler, conn)
    if not user:
        handler.send_json({"error": "Authentication required"}, 401)
        return None
    if role and user["role"] != role:
        handler.send_json({"error": f"{role} access required"}, 403)
        return None
    return user


def require_permission(handler, conn: sqlite3.Connection, *perms: str) -> dict | None:
    user = get_current_user(handler, conn)
    if not user:
        handler.send_json({"error": "Authentication required"}, 401)
        return None
    if not authorize(handler, user, *perms):
        return None
    return user


def authorize(handler, user: dict | None, *perms: str) -> bool:
    if not user:
        handler.send_json({"error": "Authentication required"}, 401)
        return False
    if perms and not any(has_permission(user, perm) for perm in perms):
        handler.send_json({"error": f"Permission required: {', '.join(perms)}"}, 403)
        return False
    return True
