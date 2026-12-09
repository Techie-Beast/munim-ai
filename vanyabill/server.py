"""HTTP request handler and server entrypoint for VanyaBill."""

from __future__ import annotations

import json
import mimetypes
import secrets
import sys
import urllib.parse
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from vanyabill import routes_ai, routes_inventory, routes_parties, routes_purchases, routes_reports, routes_sales, routes_sync
from vanyabill.auth import get_current_user, hash_password, require_auth, verify_password
from vanyabill.db import DB_PATH, HOST, PORT, STATIC_DIR, get_db, init_db, now_iso

MIME_OVERRIDES = {
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".json": "application/json",
    ".svg": "image/svg+xml",
}


class VanyaBillHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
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

    def serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "index.html"
        rel_path = rel_path.lstrip("/")
        target = (STATIC_DIR / rel_path).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            target = STATIC_DIR / "index.html"
        content = target.read_bytes()
        mime = MIME_OVERRIDES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", f"{mime}; charset=utf-8")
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
                user = get_current_user(self, conn)
                if not user:
                    self.send_json({"error": "Not authenticated"}, 401)
                    return
                self.send_json({"user": user})
                return

            if routes_sales.handle_public_get(self, conn, path):
                return

            user = require_auth(self, conn)
            if not user:
                return

            if path == "/api/auth/change-password":
                current_pw = body.get("current_password") or ""
                new_pw = body.get("new_password") or ""
                if len(new_pw) < 6:
                    self.send_json({"error": "New password must be at least 6 characters"}, 400)
                    return
                row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
                if not row or not verify_password(current_pw, row["password_hash"]):
                    self.send_json({"error": "Current password is incorrect"}, 400)
                    return
                conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(new_pw), user["id"]))
                self.send_json({"ok": True})
                return

            if routes_reports.handle_get(self, conn, user, path, qs):
                return
            if routes_inventory.handle_get(self, conn, user, path):
                return
            if routes_parties.handle_get(self, conn, user, path, qs):
                return
            if routes_purchases.handle_get(self, conn, user, path):
                return
            if routes_sync.handle_get(self, conn, user, path):
                return
            if routes_sales.handle_get(self, conn, user, path, qs):
                return

            self.send_json({"error": "Endpoint not found"}, 404)
        finally:
            conn.close()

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

            if routes_sales.handle_public_post(self, conn, path):
                return

            user = require_auth(self, conn)
            if not user:
                return

            if path == "/api/auth/change-password":
                current_pw = body.get("current_password") or ""
                new_pw = body.get("new_password") or ""
                if len(new_pw) < 6:
                    self.send_json({"error": "New password must be at least 6 characters"}, 400)
                    return
                row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
                if not row or not verify_password(current_pw, row["password_hash"]):
                    self.send_json({"error": "Current password is incorrect"}, 400)
                    return
                conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(new_pw), user["id"]))
                self.send_json({"ok": True})
                return

            if routes_inventory.handle_client_post(self, conn, user, path, body):
                return

            if user["role"] != "admin":
                self.send_json({"error": "Admin access required"}, 403)
                return

            if routes_reports.handle_post(self, conn, path, body):
                return
            if routes_inventory.handle_admin_post(self, conn, path, body):
                return
            if routes_parties.handle_post(self, conn, path, body):
                return
            if routes_purchases.handle_post(self, conn, path, body):
                return
            if routes_ai.handle_post(self, conn, path, body):
                return
            if routes_sync.handle_post(self, conn, path, body):
                return
            if routes_sales.handle_post(self, conn, path, body):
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
            user = require_auth(self, conn, role="admin")
            if not user:
                return
            body = self.read_json()

            if routes_inventory.handle_put(self, conn, path, body):
                return
            if routes_parties.handle_put(self, conn, path, body):
                return
            if routes_purchases.handle_put(self, conn, path, body):
                return
            if routes_sales.handle_put(self, conn, path, body):
                return

            self.send_json({"error": "Endpoint not found"}, 404)
        finally:
            conn.close()

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        conn = get_db()
        try:
            user = require_auth(self, conn, role="admin")
            if not user:
                return
            if routes_purchases.handle_delete(self, conn, path):
                return
            self.send_json({"error": "Endpoint not found"}, 404)
        finally:
            conn.close()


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
