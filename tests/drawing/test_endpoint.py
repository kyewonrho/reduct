"""HTTP contract checks. The successful POST runs the actual native worker."""
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from serve import ENDPOINT, ROOT, DrawingHandler
from lib.drawing import analyze


class EndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), DrawingHandler)
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.host = "127.0.0.1:" + str(cls.server.server_port)
        cls.sample = (ROOT / "drawing" / "example.step").read_bytes()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def post(self, body=None, headers=None):
        h = {"Content-Type": "application/step", "X-Reduct-Drawing": "1",
             "Origin": "http://" + self.host, "Sec-Fetch-Site": "same-origin"}
        h.update(headers or {})
        conn = HTTPConnection(self.host, timeout=30)
        try:
            conn.request("POST", ENDPOINT, body if body is not None else self.sample, h)
            res = conn.getresponse()
            self.assertIn("no-store", res.getheader("Cache-Control"))
            result = json.loads(res.read())
            if res.status >= 400:
                self.assertTrue(result["error"])
            return res.status, result
        finally:
            conn.close()

    def test_success_and_cleanup(self):
        with TemporaryDirectory() as tmp:
            with patch("tempfile.tempdir", tmp):
                status, payload = self.post()
            self.assertEqual(list(Path(tmp).iterdir()), [])
        self.assertEqual(status, 200, payload.get("error"))
        self.assertEqual(len(payload["holes"]), 5)
        self.assertEqual(payload["holes"][2]["diameter"], 22)
        self.assertEqual(len(payload["views"]), 4)
        self.assertEqual(len(payload["faces"]), 6)

    def test_invalid(self):
        self.assertEqual(self.post(b"")[0], 400)
        self.assertEqual(self.post(b"Not a STEP file")[0], 422)
        self.assertEqual(self.post(b"ISO-10303-21;\nINVALID")[0], 422)
        self.assertEqual(self.post(headers={"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.post(b"tiny", {"Content-Length": "4200000"})[0], 413)

    def test_origin(self):
        self.assertEqual(self.post(headers={"Origin": "https://elsewhere.example"})[0], 403)
        self.assertEqual(self.post(headers={"X-Reduct-Drawing": ""})[0], 403)
        self.assertEqual(self.post(headers={"Sec-Fetch-Site": "cross-site"})[0], 403)

    def test_missing_kernel(self):
        with patch.object(analyze, "find_spec", return_value=None):
            self.assertEqual(self.post()[0], 503)

    def test_concurrent_load(self):
        with analyze.BUSY:
            self.assertEqual(self.post()[0], 429)


if __name__ == "__main__":
    unittest.main()
