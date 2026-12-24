"""Same-origin, stateless POST /api/drawing/analyze. No external file services."""
from http.server import BaseHTTPRequestHandler
from importlib.util import find_spec
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
WORKER = ROOT / "lib" / "drawing" / "worker.py"
MAX_INPUT = 4 * 1024 * 1024
MAX_OUTPUT = 4_300_000
UNAVAILABLE = "정밀 분석 엔진을 사용할 수 없습니다. 잠시 후 다시 시도해 주세요."
BAD_MODEL = "단일 솔리드 STEP 파일인지 확인하고 형상을 단순화해 주세요."
BUSY = BoundedSemaphore(1)


def _same_site(headers):
    # A custom header is also mandatory. Never opt in to CORS preflights.
    if headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
        return False
    origin = headers.get("Origin")
    if origin is None:
        return True  # non-browser client
    try:
        host = headers.get("Host", "").lower()
        src = urlsplit(origin)
        local = src.hostname in {"127.0.0.1", "localhost", "::1"}
        return (bool(host) and src.netloc.lower() == host and src.username is None
                and src.scheme in ({"http", "https"} if local else {"https"})
                and not (src.path or src.query or src.fragment))
    except ValueError:
        return False


def _analyze(data):
    spec = find_spec("OCP")
    if not spec or not spec.origin or not WORKER.is_file():
        return 503, {"error": UNAVAILABLE}
    # The worker receives neither the web application's environment nor its
    # open file handles. Native errors and diagnostic messages stay private.
    package_dir = Path(spec.origin).resolve().parents[1]
    with TemporaryDirectory(prefix="rd-step-") as folder:
        env = {"HOME": folder, "TMPDIR": folder, "OPENBLAS_NUM_THREADS": "1",
               "OMP_NUM_THREADS": "1", "LC_ALL": "C.UTF-8"}
        if os.environ.get("LD_LIBRARY_PATH"):
            env["LD_LIBRARY_PATH"] = os.environ["LD_LIBRARY_PATH"]
        cmd = [sys.executable, "-I", "-B", str(WORKER), str(package_dir)]
        try:
            result = subprocess.run(cmd, input=data, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, cwd=folder, env=env,
                                    close_fds=True, timeout=22, check=False)
        except subprocess.TimeoutExpired:
            return 504, {"error": "분석 시간을 초과했습니다. 형상을 단순화해 주세요."}
        if result.returncode == 3:
            return 503, {"error": UNAVAILABLE}
        if result.returncode == 4:
            return 422, {"error": "분석 결과가 너무 큽니다. 형상을 단순화해 주세요."}
        if result.returncode not in (0, 2):
            return 422, {"error": BAD_MODEL}
        out = Path(folder, "result.json")
        if out.is_symlink() or not out.is_file() or out.stat().st_size > MAX_OUTPUT:
            return 422, {"error": BAD_MODEL}
        payload = json.loads(out.read_bytes())
        if not isinstance(payload, dict):
            return 422, {"error": BAD_MODEL}
        return (422 if result.returncode else 200), payload


class handler(BaseHTTPRequestHandler):
    def _respond(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_POST(self):
        if not _same_site(self.headers) or self.headers.get("X-Reduct-Drawing") != "1":
            return self._respond(403, {"error": "도면작성 페이지에서 다시 시도해 주세요."})
        if self.headers.get_content_type() != "application/step":
            return self._respond(415, {"error": "STEP 형식의 파일을 선택해 주세요."})
        lengths = self.headers.get_all("Content-Length", [])
        if (self.headers.get("Transfer-Encoding") or len(lengths) != 1
                or len(lengths[0]) > 12 or not lengths[0].isascii() or not lengths[0].isdigit()):
            return self._respond(400, {"error": "파일 크기를 확인할 수 없습니다."})
        length = int(lengths[0])
        if length > MAX_INPUT:
            return self._respond(413, {"error": "4 MiB 이하의 STEP 파일을 선택해 주세요."})
        if not length:
            return self._respond(400, {"error": "파일이 비어 있습니다."})
        if not BUSY.acquire(blocking=False):
            return self._respond(429, {"error": "다른 분석을 처리하고 있습니다. 잠시 후 시도해 주세요."})
        try:
            data = self.rfile.read(length)
            step = data.removeprefix(b"\xef\xbb\xbf").strip()
            if (len(data) != length or not step.startswith(b"ISO-10303-21;")
                    or not step.endswith(b"END-ISO-10303-21;") or b"\0" in step):
                status, payload = 422, {"error": BAD_MODEL}
            else:
                status, payload = _analyze(data)
        except (OSError, ValueError, ImportError, subprocess.SubprocessError):
            status, payload = 503, {"error": UNAVAILABLE}
        finally:
            BUSY.release()
        self._respond(status, payload)

    def do_GET(self):
        self._respond(405, {"error": "STEP 파일을 POST로 전송해 주세요."})

    do_HEAD = do_GET
    do_OPTIONS = do_GET

    def log_message(self, *_):
        pass
