"""ARC AI Korean and English speech input. Only verified public model files are cached."""
import base64
import binascii
import hashlib
import hmac
import io
import json
import os
from http.server import BaseHTTPRequestHandler
from pathlib import Path
import re
import threading
import unicodedata
import urllib.request
import wave
from functools import lru_cache

AUTH_HASH = "e8ea8c117a9a885061b20f9ef1282ecd2d80c649fe1788a63728627ff4ed4e9a"
HOSTS = frozenset({"reduct.co.kr", "reduct-tan.vercel.app"})
LOCK = threading.Lock()
SR = 16000
MODEL = Path("/tmp/arc-asr-bb53ee20") if os.name=="posix" else Path(os.environ["TEMP"])/"arc-asr-bb53ee20"
BASE_URL = "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/bb53ee204431c90d314c1cc08d28d23e5b7927cc/"
FILES = {
    "base-encoder.int8.onnx": (29120534,"0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11"),
    "base-decoder.int8.onnx": (130672026,"9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d"),
    "base-tokens.txt": (816730,"b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"),
}
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"

class VoiceError(Exception):
    pass

def require(value, message):
    if not value:
        raise VoiceError(message)

def verified(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as reader:
        return hashlib.file_digest(reader,"sha256").hexdigest()==expected

def store_checked(reader, dst, expected, size):
    """Accept exactly one predetermined model, verify before publishing it."""
    part = dst.with_suffix(dst.suffix+".part")
    try:
        digest = hashlib.sha256()
        total = 0
        with part.open("wb") as writer:
            while data := reader.read(262144):
                total += len(data)
                if total > size:
                    raise OSError("size")
                digest.update(data)
                writer.write(data)
        if total!=size or digest.hexdigest()!=expected:
            raise OSError("digest")
        os.replace(part,dst)
    finally:
        part.unlink(missing_ok=True)

def fetch(url,path,sha,size):
    req = urllib.request.Request(url,headers={"User-Agent":"ARC-AI-ModelLoader/1.0","Accept-Encoding":"identity"})
    with urllib.request.urlopen(req,timeout=45) as r:
        if r.status!=200 or not r.geturl().startswith("https://"):
            raise OSError("model fetch")
        store_checked(r,path,sha,size)



@lru_cache(maxsize=1)
def recognizer(language):
    import sherpa_onnx
    MODEL.mkdir(exist_ok=True,mode=0o700)
    for name,(size,digest) in FILES.items():
        path = MODEL/name
        if not verified(path,digest):
            fetch(BASE_URL+name,path,digest,size)
    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=str(MODEL/"base-encoder.int8.onnx"),
        decoder=str(MODEL/"base-decoder.int8.onnx"),
        tokens=str(MODEL/"base-tokens.txt"),
        language=language,task="transcribe",num_threads=1,
        provider="cpu",debug=False,decoding_method="greedy_search",
    )

def render(req):
    import numpy as np
    encoded = req.get("wav")
    require(type(encoded) is str and 0<len(encoded)<=1100000,"녹음을 1~25초로 맞춰 주세요.")
    try:
        raw = base64.b64decode(encoded,validate=True)
        with wave.open(io.BytesIO(raw),"rb") as w:
            require(w.getframerate()==SR and w.getsampwidth()==2
                    and w.getnchannels()==1 and w.getcomptype()=="NONE",
                    "16,000Hz 모노 PCM 16비트 WAV 파일만 지원합니다.")
            n = w.getnframes()
            require(SR<=n<=25*SR,"1~25초 동안 질문을 녹음해 주세요.")
            frames = w.readframes(n)
            require(len(frames)==n*2,"녹음 파일이 잘렸습니다. 다시 녹음해 주세요.")
    except (wave.Error,EOFError,ValueError,binascii.Error,RuntimeError,OverflowError):
        raise VoiceError("읽을 수 있는 16비트 PCM WAV 파일을 선택하세요.") from None
    samples = np.frombuffer(frames,dtype="<i2").astype(np.float32)/32768
    try:
        samples -= samples.mean()
        require(np.sqrt(np.mean(samples*samples))>.0015 and np.count_nonzero(np.abs(samples)>.008)>SR*.03,
                "음성이 너무 작거나 무음입니다. 마이크 가까이에서 다시 말해 주세요.")
        language=req.get("language","ko")
        require(language in ("ko","en"),"한국어나 영어를 선택해 주세요.")
        model = recognizer(language)
        stream = model.create_stream()
        stream.accept_waveform(SR,samples)
        model.decode_stream(stream)
        text = unicodedata.normalize("NFC",stream.result.text).strip()
        text = " ".join(text.split())
        require(text and any(c.isalnum() for c in text),"질문을 알아듣지 못했습니다. 다시 말해 주세요.")
        return {"ok":True,"text":text}
    finally:
        samples.fill(0)

def authorized(header):
    if not re.fullmatch("[0-9a-fA-F]{64}",AUTH_HASH):
        return False
    if not header.startswith("Bearer "):
        return False
    token = header[7:]
    if not (0<len(token)<=4096 and token==token.strip()):
        return False
    return hmac.compare_digest(hashlib.sha256(token.encode("utf-8")).hexdigest(),AUTH_HASH.lower())

class handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        # No request body, identifiers, text or tokens in application logs.
        pass

    def reply(self,status,value):
        data = json.dumps(value,ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","private, no-store, max-age=0")
        self.send_header("CDN-Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        self.end_headers()
        self.wfile.write(data)

    def reject(self,status,message):
        self.reply(status,{"ok":False,"error":message})

    def do_GET(self):
        self.reject(405,"POST 요청만 지원합니다.")

    def do_POST(self):
        host = self.headers.get("Host","").lower()
        origin = self.headers.get("Origin","").lower()
        if host not in HOSTS or origin!="https://"+host:
            return self.reject(403,"허용된 사이트에서 다시 시도하세요.")
        if not authorized(self.headers.get("Authorization","")):
            return self.reject(401,"로그인 또는 접근 키를 확인하세요.")
        if self.headers.get_content_type()!="application/json":
            return self.reject(415,"JSON 요청만 지원합니다.")
        length = self.headers.get("Content-Length","")
        if not re.fullmatch("[0-9]{1,7}",length) or not (0<int(length)<=1150000):
            return self.reject(413,"음성 데이터 크기를 확인하세요.")
        try:
            req = json.loads(self.rfile.read(int(length)).decode("utf-8"))
        except (ValueError,UnicodeError,RecursionError):
            return self.reject(400,"잘못된 JSON 요청입니다.")
        if type(req) is not dict or req.get("consent") is not True:
            return self.reject(403,"음성 질문을 서버로 보내는 데 동의해 주세요.")
        if not LOCK.acquire(timeout=15):
            return self.reject(503,"다른 음성을 처리 중입니다. 잠시 후 다시 시도하세요.")
        try:
            result = render(req)
        except VoiceError as e:
            return self.reject(422,str(e))
        except Exception:
            return self.reject(503,"음성 모델을 준비하거나 실행하지 못했습니다. 잠시 후 다시 시도하세요.")
        finally:
            LOCK.release()
        self.reply(200,result)
