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
import urllib.error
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



# Two-voice separation, standalone or embedded in the ASR handler.
# SpeechBrain SepFormer WSJ0-2Mix weights (Apache-2.0). ONNX export by Mazino0.
# https://huggingface.co/Mazino0/conv-tasnet-onnx
# Despite the repository filename, its model card documents a SepFormer graph.
import hashlib
import os
import tempfile
import threading
import urllib.request
from pathlib import Path
import numpy as np

_SEP_REV = "a0d65e9a93656b90ecc2a042c52f392f8ac539ac"
_SEP_SHA = "08079e59e8840a310f931c80c58a9837658cf3bbb099b04213cab899c26fdd5b"
_SEP_SIZE = 31161307
_SEP_URL = ("https://huggingface.co/Mazino0/conv-tasnet-onnx/resolve/"
            + _SEP_REV + "/conv_tasnet_libri2mix_int8.onnx?download=true")
_SEP_LOCK = threading.Lock()
_SEP_SESSION = None
_SEP_STATE = "init"


def _sep_cache():
    directory = Path("/tmp") if os.name == "posix" else Path(os.environ["TEMP"])
    path = directory / ("sepformer-" + _SEP_SHA[:16] + ".onnx")
    if path.is_file():
        if path.stat().st_size == _SEP_SIZE:
            digest = hashlib.sha256()
            with path.open("rb") as f:
                for buf in iter(lambda: f.read(1024 * 1024), b""):
                    digest.update(buf)
            if digest.hexdigest() == _SEP_SHA:
                return path
        path.unlink()
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, prefix=".arc-sep-", delete=False) as f:
            temp = Path(f.name)
            digest = hashlib.sha256()
            count = 0
            req = urllib.request.Request(_SEP_URL, headers={"Accept-Encoding":"identity","User-Agent":"REDUCT-ARC-AI/1.0"})
            with urllib.request.urlopen(req, timeout=45) as r:
                if r.status != 200:
                    raise OSError("separation model response")
                while chunk := r.read(1024 * 1024):
                    count += len(chunk)
                    if count > _SEP_SIZE:
                        raise OSError("separation model size")
                    digest.update(chunk)
                    f.write(chunk)
        if count != _SEP_SIZE or digest.hexdigest() != _SEP_SHA:
            raise OSError("separation model integrity")
        os.replace(temp, path)
        return path
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def _sep_model(ort, opts):
    global _SEP_STATE
    if os.name != "posix":
        path=_sep_cache()
        _SEP_STATE="session"
        return ort.InferenceSession(str(path),sess_options=opts,providers=["CPUExecutionProvider"])
    # Disk space is shared with the recognizer. Load from verified anonymous
    # memory, then close the file as soon as ORT owns the model.
    with os.fdopen(os.memfd_create("arc-sep",os.MFD_CLOEXEC),"w+b") as f:
        digest=hashlib.sha256()
        total=0
        req=urllib.request.Request(_SEP_URL,headers={"Accept-Encoding":"identity","User-Agent":"REDUCT-ARC-AI/1.0"})
        with urllib.request.urlopen(req,timeout=60) as r:
            if r.status!=200 or not r.geturl().startswith("https://"):
                raise OSError("separation model unavailable")
            while chunk:=r.read(1048576):
                total+=len(chunk)
                if total>_SEP_SIZE:raise OSError("separation model size")
                f.write(chunk)
                digest.update(chunk)
        if total!=_SEP_SIZE or digest.hexdigest()!=_SEP_SHA:
            raise OSError("separation model integrity")
        f.flush()
        _SEP_STATE="session"
        return ort.InferenceSession("/proc/self/fd/"+str(f.fileno()),sess_options=opts,providers=["CPUExecutionProvider"])


def _sep_session():
    global _SEP_SESSION, _SEP_STATE
    if _SEP_SESSION is None:
        _SEP_STATE = "runtime"
        import onnxruntime as ort
        ort.disable_telemetry_events()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        opts.enable_cpu_mem_arena = False
        opts.enable_mem_pattern = False
        opts.log_severity_level = 3
        _SEP_STATE="cache"
        _SEP_SESSION = _sep_model(ort,opts)
    return _SEP_SESSION


# Half-band low-pass before decimation and during interpolation.
_sep_kernel = np.sinc(0.48 * np.arange(-32, 33, dtype=np.float32)) * np.hamming(65)
_sep_kernel = (_sep_kernel / _sep_kernel.sum()).astype(np.float32)


def _sep_chunk(session, x):
    n = len(x)
    if n < 16000:
        x = np.pad(x, (0, 16000 - n))
    small = np.convolve(x, _sep_kernel, mode="same")[::2].copy()
    global _SEP_STATE
    _SEP_STATE="inference"
    output = session.run(None, {"mixture": small[None, :]})[0]
    if output.ndim != 3 or output.shape[:2] != (1, 2) or not np.isfinite(output).all():
        raise ValueError("separation output")
    # A few samples at the right edge can be missing for odd frame lengths.
    if abs(output.shape[-1] - len(small)) > 32:
        raise ValueError("separation length")
    ups = np.zeros((2, len(x)), dtype=np.float32)
    length = min(len(small), output.shape[-1])
    ups[:, :length*2:2] = output[0, :, :length]
    return np.stack([np.convolve(row, _sep_kernel * 2, mode="same")[:n] for row in ups])


def _sep_score(a, b):
    scale = float(np.linalg.norm(a)) * float(np.linalg.norm(b))
    return float(a @ b) / scale if scale > 1e-8 else 0.0


def split_audio(samples):
    """Return two 16 kHz mono float32 tracks in arbitrary order. No speaker identity."""
    x = np.asarray(samples, dtype=np.float32)
    if x.ndim != 1 or not np.isfinite(x).all():
        raise ValueError("expected finite mono PCM")
    n = len(x)
    if not n or np.max(np.abs(x)) < 1e-6:
        return [np.zeros(n, dtype=np.float32), np.zeros(n, dtype=np.float32)]
    scale = max(1.0, float(np.max(np.abs(x))))
    x = np.ascontiguousarray(x / scale, dtype=np.float32)
    tracks = np.zeros((2, n), dtype=np.float32)
    window, overlap = 64000, 20000
    with _SEP_LOCK:
        session = _sep_session()
        start = 0
        while start < n:
            end = min(n, start + window)
            y = _sep_chunk(session, x[start:end])
            if start:
                before = tracks[:, start:start+overlap]
                after = y[:, :overlap]
                same = _sep_score(before[0], after[0]) + _sep_score(before[1], after[1])
                swapped = _sep_score(before[0], after[1]) + _sep_score(before[1], after[0])
                if swapped > same:
                    y = y[::-1]
                fade = np.linspace(0, 1, overlap, dtype=np.float32)
                before *= 1 - fade
                before += y[:, :overlap] * fade
                tracks[:, start+overlap:end] = y[:, overlap:]
            else:
                tracks[:, :end] = y
            if end == n:
                break
            start = end - overlap
    peak = float(np.max(np.abs(tracks)))
    if peak > 1:
        tracks /= peak
    return [tracks[0], tracks[1]]


@lru_cache(maxsize=1)
def recognizer(language):
    """Empty language enables Whisper detection. Cache one CPU decoder at a time."""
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


def _asr_language(detected, text):
    """Keep only Korean or English, with a compatible script and a clear majority."""
    code = str(detected or "").strip().lower()
    if code.startswith("<|") and code.endswith("|>"):
        code = code[2:-2]
    # Many other languages use Latin script. Never override Whisper's language.
    if code not in ("ko", "en"):
        return None
    letters = [c for c in unicodedata.normalize("NFKC", text) if c.isalpha()]
    if not letters:
        return None
    hangul = sum("가" <= c <= "힣" or "\u1100" <= c <= "\u11ff" for c in letters)
    latin = sum(c.isascii() for c in letters)
    if hangul + latin != len(letters):
        return None
    matches = hangul if code == "ko" else latin
    # Tolerate a small abbreviation but reject bilingual passages.
    if matches * 100 < 85 * len(letters) or len(letters) - matches > 2:
        return None
    return code


def _asr_level(x):
    import numpy as np
    if x.ndim != 1 or not SR * .25 <= x.size <= SR * 25 or not np.isfinite(x).all():
        return 0.0
    level = float(np.sqrt(np.mean(x*x)))
    if level <= .0015 or np.count_nonzero(np.abs(x) > .008) <= SR * .03:
        return 0.0
    return level


def _asr_decode(model, samples, automatic):
    stream = model.create_stream()
    stream.accept_waveform(SR,samples)
    model.decode_stream(stream)
    result = stream.result
    text = " ".join(unicodedata.normalize("NFC",result.text or "").split())
    if not text or not any(c.isalnum() for c in text):
        return None
    if not automatic:
        return text
    lang = _asr_language(getattr(result,"lang",None), text)
    if not lang or re.fullmatch(r"[\[(【].*[\])】]",text):
        return None
    return {"lang":lang, "text":text}


def _asr_same(a,b):
    """Discard near-identical recognition of a single voice leaking into both tracks."""
    from difflib import SequenceMatcher
    if a["lang"] != b["lang"]:
        return False
    x,y = ("".join(c for c in s["text"].casefold() if c.isalnum()) for s in (a,b))
    if x == y:
        return True
    return min(len(x),len(y)) >= 8 and SequenceMatcher(None,x[:500],y[:500],autojunk=False).ratio() >= .89


def _asr_mixed(model, samples):
    """Use the clean original when separation indicates only one audible source."""
    import numpy as np
    source = samples.copy()
    tracks = []
    try:
        try:
            split = split_audio(source)
        except Exception as exc:
            code = _SEP_STATE
            if isinstance(exc,urllib.error.HTTPError):code += "-http"+str(exc.code)
            elif isinstance(exc,OSError):code += "-io"+str(exc.errno or 0)
            elif isinstance(exc,ImportError):code += "-import"
            elif isinstance(exc,ValueError):code += "-format"
            else:code += "-run"
            raise VoiceError("겹친 목소리 분리가 지연됩니다. 번갈아 말하기 또는 마이크 2개 모드를 선택하세요. ("+code+")") from None
        if split is not None:
            for part in split:
                if part is None:
                    continue
                x = np.asarray(part, dtype=np.float32)
                if x.ndim != 1 or not x.size or x.size > SR*25 or not np.isfinite(x).all():
                    continue
                x = np.ascontiguousarray(x - x.mean(), dtype=np.float32)
                level = _asr_level(x)
                if level:
                    tracks.append((level,x))
                else:
                    x.fill(0)
                if len(tracks) == 2:
                    break
        mono = len(tracks) < 2
        if not mono:
            (la,a),(lb,b) = tracks
            mono = min(la,lb) < .065 * max(la,lb)
            if not mono and a.size == b.size:
                corr = abs(float(np.dot(a,b))) / (a.size * la * lb)
                mono = corr >= .90
        if mono:
            item = _asr_decode(model,samples,True)
            return [item] if item else []
        items = []
        for _,track in tracks:
            item = _asr_decode(model,track,True)
            if item is not None:
                if items and items[0]["lang"] == item["lang"]:
                    # The supported pair is Korean + English. A single voice
                    # may leak into both tracks with different recognition errors.
                    original = _asr_decode(model,samples,True)
                    if original:
                        return [original]
                    return items if _asr_same(items[0],item) else []
                items.append(item)
        return items
    finally:
        source.fill(0)
        for _,track in tracks:
            track.fill(0)


def render(req):
    import numpy as np
    language = req.get("language","ko")
    require(language in ("ko","en","auto","mix","only-ko","only-en","mix-ko","mix-en"),"지원하는 음성 언어를 선택해 주세요.")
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
        require(_asr_level(samples)>0, "음성이 너무 작거나 무음입니다. 마이크 가까이에서 다시 말해 주세요.")
        if language in ("ko","en"):
            text = _asr_decode(recognizer(language),samples,False)
            require(text,"질문을 알아듣지 못했습니다. 다시 말해 주세요.")
            return {"ok":True,"text":text}
        model = recognizer("")
        if language in ("mix","mix-en","mix-ko"):
            require(len(samples)<=SR*9,"겹친 음성은 9초 안으로 나누어 주세요.")
            segments = _asr_mixed(model,samples)
        else:
            item = _asr_decode(model,samples,True)
            segments = [item] if item else []
        require(segments,"한국어나 영어 음성을 구분하지 못했습니다. 한 문장씩 또렷하게 말해 주세요.")
        if language.startswith(("only-","mix-")):
            target = language.split("-")[1]
            segments = [s for s in segments if s["lang"]==target]
            require(segments,"선택한 언어와 다릅니다. " + ("한국어" if target=="ko" else "영어") + "로 말해 주세요.")
        return {"ok":True, "segments":segments}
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
        if not LOCK.acquire(timeout=42):
            return self.reject(503,"다른 음성을 처리 중입니다. 잠시 후 다시 시도하세요.")
        try:
            if req.get("prepare") in ("mix","auto"):
                recognizer("")
                if req["prepare"]=="mix":_sep_session()
                result={"ok":True,"ready":True}
            else:
                result = render(req)
        except VoiceError as e:
            return self.reject(422,str(e))
        except Exception:
            return self.reject(503,"음성 모델을 준비하거나 실행하지 못했습니다. 잠시 후 다시 시도하세요.")
        finally:
            LOCK.release()
        self.reply(200,result)
