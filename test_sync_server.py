import json
import tempfile
import unittest
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from sync_server import create_server


TOKEN = "test-sync-token-with-at-least-32-characters"
ENVELOPE = {
    "version": 1,
    "kdf": "PBKDF2-SHA-256",
    "iterations": 310000,
    "salt": "AAAAAAAAAAAAAAAAAAAAAA==",
    "iv": "AAAAAAAAAAAAAAAA",
    "ciphertext": "AAAAAAAAAAAAAAAAAAAAAA==",
}


class SyncServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.server = create_server(Path(self.temp.name) / "test.sqlite3", TOKEN)
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/api/v1/vault"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def request(self, method="GET", body=None, headers=None):
        request_headers = {"Authorization": f"Bearer {TOKEN}"}
        if body is not None:
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        request = Request(self.url, data=json.dumps(body).encode() if body is not None else None, headers=request_headers, method=method)
        try:
            with urlopen(request, timeout=2) as response:
                return response.status, json.loads(response.read()), response.headers.get("ETag")
        except HTTPError as error:
            return error.code, json.loads(error.read()), error.headers.get("ETag")

    def test_requires_authentication_and_stores_only_encrypted_envelope(self):
        unauthenticated = Request(self.url)
        with self.assertRaises(HTTPError) as error:
            urlopen(unauthenticated, timeout=2)
        self.assertEqual(error.exception.code, 401)

        status, created, etag = self.request(
            "PUT",
            {"envelope": ENVELOPE},
            {"If-None-Match": "*"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(etag, f'"{created["revision"]}"')
        status, downloaded, _ = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(downloaded["envelope"], ENVELOPE)

    def test_rejects_stale_writes_without_overwriting_remote_vault(self):
        _, created, _ = self.request("PUT", {"envelope": ENVELOPE}, {"If-None-Match": "*"})
        status, conflict, _ = self.request("PUT", {"envelope": ENVELOPE}, {"If-Match": "stale"})
        self.assertEqual(status, 409)
        self.assertEqual(conflict["revision"], created["revision"])

    def test_rejects_invalid_ciphertext_envelopes(self):
        invalid = dict(ENVELOPE, iv="not-base64")
        status, result, _ = self.request("PUT", {"envelope": invalid}, {"If-None-Match": "*"})
        self.assertEqual(status, 400)
        self.assertIn("Invalid encrypted", result["error"])


if __name__ == "__main__":
    unittest.main()
