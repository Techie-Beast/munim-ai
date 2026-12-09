"""Password hashing and bearer-session authentication helpers."""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
from datetime import datetime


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
        """SELECT u.id, u.username, u.role, u.full_name, u.company_name, u.phone, u.email, u.address, u.gstin
           FROM sessions s JOIN users u ON s.user_id = u.id
           WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1""",
        (token, now),
    ).fetchone()
    return dict(row) if row is not None else None


def require_auth(handler, conn: sqlite3.Connection, role: str | None = None) -> dict | None:
    user = get_current_user(handler, conn)
    if not user:
        handler.send_json({"error": "Authentication required"}, 401)
        return None
    if role and user["role"] != role:
        handler.send_json({"error": f"{role} access required"}, 403)
        return None
    return user
