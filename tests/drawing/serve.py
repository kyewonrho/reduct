"""Standalone development server, intentionally limited to drawing assets."""
import argparse
from http.server import ThreadingHTTPServer
from mimetypes import guess_type
from pathlib import Path
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from lib.drawing.analyze import handler

ENDPOINT = "/api/drawing/analyze"


class DrawingHandler(handler):
    timeout = 30

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/quotes" and urlsplit(self.path).query == "session=1":
            # The standalone server has no user sessions. The shared header
            # still queries its login state on every page.
            return self._respond(200, {"member": None})
        if path == ENDPOINT:
            return super().do_GET()
        if path in ("/", "/drawing", "/drawing/", "/drawing.html"):
            asset = ROOT / "drawing.html"
        else:
            asset = (ROOT / path.lstrip("/")).resolve()
            if (not any(asset.is_relative_to(ROOT / name) for name in ("drawing", "quotes"))
                    or asset.suffix.lower() not in {".css", ".js", ".step", ".svg", ".woff2",
                                                    ".png", ".webp", ".jpg", ".ico", ".mjs"}):
                return self.send_error(404)
        if not asset.is_file():
            return self.send_error(404)
        data = asset.read_bytes()
        if asset.name == "drawing.html":
            data = data.replace(b"</head>", b'<meta name="red-native" content="1"></head>')
        media_type = "application/step" if asset.suffix == ".step" else guess_type(str(asset))[0]
        self.send_response(200)
        self.send_header("Content-Type", media_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    do_HEAD = do_GET

    def do_POST(self):
        if urlsplit(self.path).path != ENDPOINT:
            return self.send_error(404)
        super().do_POST()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8038, type=int)
    args = parser.parse_args()
    with ThreadingHTTPServer((args.host, args.port), DrawingHandler) as server:
        print(f"http://{args.host}:{server.server_port}/drawing", flush=True)
        server.serve_forever()
