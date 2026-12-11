#!/usr/bin/env python3
"""Self-hosted, single-vault sync endpoint. Stores only the encrypted app envelope."""

import base64
import hmac
import json
import os
import secrets
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BODY_BYTES = 8 * 1024 * 1024
VAULT_PATH = "/api/v1/vault"


def valid_envelope(value):
    if not isinstance(value, dict) or value.get("version") != 1 or value.get("kdf") != "PBKDF2-SHA-256":
        return False
    try:
        salt = base64.b64decode(value["salt"], validate=True)
        iv = base64.b64decode(value["iv"], validate=True)
        ciphertext = base64.b64decode(value["ciphertext"], validate=True)
        iterations = value["iterations"]
    except (KeyError, TypeError, ValueError):
        return False
    return (
        isinstance(iterations, int)
        and 100_000 <= iterations <= 2_000_000
        and len(salt) == 16
        and len(iv) == 12
        and 16 <= len(ciphertext) <= MAX_BODY_BYTES
    )


def create_server(database, token, host="127.0.0.1", port=0):
    if len(token) < 32:
        raise ValueError("SYNC_TOKEN must contain at least 32 characters.")
    database = str(database)
    Path(database).parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(database) as connection:
        connection.execute(
            "CREATE TABLE IF NOT EXISTS vault (id INTEGER PRIMARY KEY CHECK(id = 1), envelope TEXT NOT NULL, revision TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        )
    if Path(database).exists():
        os.chmod(database, 0o600)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, _format, *_args):
            return

        def send_json(self, status, value, revision=None):
            body = json.dumps(value, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Length", str(len(body)))
            if revision:
                self.send_header("ETag", f'"{revision}"')
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            supplied = self.headers.get("Authorization", "")
            expected = f"Bearer {token}"
            if not hmac.compare_digest(supplied, expected):
                self.send_json(401, {"error": "Unauthorized."})
                return False
            return True

        def do_GET(self):
            if self.path == "/health":
                return self.send_json(200, {"ok": True})
            if self.path != VAULT_PATH:
                return self.send_json(404, {"error": "Not found."})
            if not self.authorized():
                return
            with sqlite3.connect(database) as connection:
                row = connection.execute("SELECT envelope, revision, updated_at FROM vault WHERE id = 1").fetchone()
            if row is None:
                return self.send_json(404, {"error": "No vault has been synced yet."})
            return self.send_json(200, {"envelope": json.loads(row[0]), "revision": row[1], "updatedAt": row[2]}, row[1])

        def do_PUT(self):
            if self.path != VAULT_PATH:
                return self.send_json(404, {"error": "Not found."})
            if not self.authorized():
                return
            if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                return self.send_json(415, {"error": "Expected JSON."})
            try:
                length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                return self.send_json(411, {"error": "Content-Length is required."})
            if length < 1 or length > MAX_BODY_BYTES:
                return self.send_json(413, {"error": "Sync payload is too large."})
            try:
                payload = json.loads(self.rfile.read(length))
            except (json.JSONDecodeError, UnicodeDecodeError):
                return self.send_json(400, {"error": "Invalid JSON."})
            envelope = payload.get("envelope") if isinstance(payload, dict) else None
            if not valid_envelope(envelope):
                return self.send_json(400, {"error": "Invalid encrypted vault envelope."})

            expected_revision = self.headers.get("If-Match")
            if expected_revision:
                expected_revision = expected_revision.strip().strip('"')
            create_only = self.headers.get("If-None-Match") == "*"
            with sqlite3.connect(database, timeout=5) as connection:
                connection.execute("BEGIN IMMEDIATE")
                row = connection.execute("SELECT revision FROM vault WHERE id = 1").fetchone()
                if row is None and not create_only:
                    connection.rollback()
                    return self.send_json(409, {"error": "Vault is empty; initialize it with If-None-Match: *."})
                if row is not None and (not expected_revision or not hmac.compare_digest(row[0], expected_revision)):
                    current_revision = row[0]
                    connection.rollback()
                    return self.send_json(409, {"error": "Vault changed on another device; pull and reconcile before retrying.", "revision": current_revision}, current_revision)

                revision = secrets.token_urlsafe(24)
                connection.execute(
                    "INSERT INTO vault(id, envelope, revision, updated_at) VALUES(1, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET envelope=excluded.envelope, revision=excluded.revision, updated_at=CURRENT_TIMESTAMP",
                    (json.dumps(envelope, separators=(",", ":")), revision),
                )
                connection.commit()
            return self.send_json(200, {"revision": revision}, revision)

    return ThreadingHTTPServer((host, port), Handler)


def main():
    token = os.environ.get("SYNC_TOKEN", "")
    host = os.environ.get("SYNC_BIND", "127.0.0.1")
    port = int(os.environ.get("SYNC_PORT", "8090"))
    database = os.environ.get("SYNC_DB", "sovereign-sync.sqlite3")
    server = create_server(database, token, host, port)
    print(f"Encrypted vault sync listening on http://{host}:{server.server_address[1]}")
    print("Keep this service on loopback or behind an HTTPS reverse proxy.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
