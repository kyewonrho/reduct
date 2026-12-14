"""Authorized ARC AI voice requests. No persistence of user audio or embeddings."""
import base64
import binascii
import hashlib
import hmac
import io
import json
import math
import os
from http.server import BaseHTTPRequestHandler
from pathlib import Path
import re
import tarfile
import tempfile
import threading
import unicodedata
import urllib.request
import wave
from functools import lru_cache

# Model URLs are constants. Neither prompts nor audio are ever sent to these hosts.
AUTH_HASH = "e8ea8c117a9a885061b20f9ef1282ecd2d80c649fe1788a63728627ff4ed4e9a"
HOSTS = frozenset({"reduct.co.kr", "reduct-tan.vercel.app"})
MODEL = Path(tempfile.gettempdir()) / "arc-voice-20260511-34d010c1"
SUP = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2"
SUPER_HASH = "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427"
OV = "https://huggingface.co/TigreGotico/voiceclonnx-openvoice-v2/resolve/34d010c192c97f763207f488f6057fd07fee42ad/"
SIZES = {"tone_ref_encoder.onnx":3259275,"tone_converter.onnx":128051288}
LOCK = threading.Lock()
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
BASE = ("duration_predictor.int8.onnx", "text_encoder.int8.onnx",
        "vector_estimator.int8.onnx", "vocoder.int8.onnx",
        "tts.json", "unicode_indexer.bin", "voice.bin")
ENC = "tone_ref_encoder.onnx"
CONV = "tone_converter.onnx"
DIGEST = {
    BASE[0]:"c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db",
    BASE[1]:"c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff",
    BASE[2]:"20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd",
    BASE[3]:"e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152",
    BASE[4]:"42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09",
    BASE[5]:"8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30",
    BASE[6]:"67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8",
    ENC:"3dd4918cab90e1acf7fa5c6f7539c27710e7a3cdfba550468c5ea49399178bf7",
    CONV:"7d7ee834c230037ead5cd6b64d44fcd842fbab5cd4cf6fe3ab381fad763325e9"
}
HZ = 22050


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

def prepare_tts():
    MODEL.mkdir(mode=0o700,exist_ok=True)
    if all(verified(MODEL/n,DIGEST[n]) for n in BASE):
        return
    package = MODEL/"supertonic.tar.bz2"
    fetch(SUP,package,SUPER_HASH,128774318)
    try:
        missing = set(BASE)
        with tarfile.open(package,"r|bz2",bufsize=262144) as archive:
            for entry in archive:
                n = Path(entry.name).name
                if not entry.isfile() or n not in missing:
                    continue
                if entry.size > 80_000_000:
                    raise OSError("size")
                with archive.extractfile(entry) as src:
                    store_checked(src,MODEL/n,DIGEST[n],entry.size)
                missing.remove(n)
        if missing:
            raise OSError("incomplete model")
    finally:
        package.unlink(missing_ok=True)

@lru_cache(maxsize=2)
def session(name):
    import onnxruntime as ort
    MODEL.mkdir(mode=0o700,exist_ok=True)
    path = MODEL/name
    if not verified(path,DIGEST[name]):
        fetch(OV+name,path,DIGEST[name],SIZES[name])
    ort.disable_telemetry_events()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.log_severity_level = 4
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(path),options,providers=["CPUExecutionProvider"])

@lru_cache(maxsize=1)
def tts_engine():
    import sherpa_onnx as sherpa
    prepare_tts()
    st = sherpa.OfflineTtsSupertonicModelConfig(*(str(MODEL/k) for k in BASE))
    model = sherpa.OfflineTtsModelConfig(supertonic=st,num_threads=1,provider="cpu",debug=False)
    tts = sherpa.OfflineTts(sherpa.OfflineTtsConfig(model=model))
    if tts.num_speakers<10:
        raise OSError("speaker set")
    return tts

def voice_vec(x):
    require(x.size==256 and np.isfinite(x).all() and 1e-6 < np.linalg.norm(x) < 1e4,
            "올바른 음색 특징을 얻지 못했습니다. 잡음 없는 녹음을 사용하세요.")
    return np.ascontiguousarray(x.reshape(1,256,1),dtype=np.float32)

def resample(x, src, dst=HZ):
    """64-tap Hann-windowed low-pass sinc, reflected edges, bounded working memory."""
    if src == dst:
        return x
    n = int(len(x)*dst/src)
    yy = np.empty(n,dtype=np.float32)
    padded = np.pad(x,(31,32),mode="reflect")
    views = np.lib.stride_tricks.sliding_window_view(padded,64)
    cutoff = min(1.0,dst/src)*.94
    taps = np.arange(-31,33)
    div = math.gcd(src,dst) if isinstance(src,int) else 1
    def filters(offset):
        d = offset[:,None] - taps
        h = cutoff*np.sinc(d*cutoff)*(.5+.5*np.cos(np.pi*d/32))
        return (h/h.sum(axis=1,keepdims=True)).astype(np.float32)
    cache = filters(np.arange(0,dst,div)/dst) if dst//div<=1024 else None
    for start in range(0,n,8192):
        ind = np.arange(start,min(start+8192,n),dtype=np.int64)
        if cache is not None:
            pos,rem = np.divmod(ind*src,dst)
            w = cache[rem//div]
        else:
            raw = ind*src/dst
            pos = raw.astype(np.int64)
            w = filters(raw-pos)
        yy[start:start+len(ind)] = np.einsum("ij,ij->i",views[pos],w,dtype=np.float64)
    return yy

def spec(y):
    require(1024<=len(y)<=90*HZ,"변환할 음성의 길이가 범위를 벗어났습니다.")
    v = np.lib.stride_tricks.sliding_window_view(np.pad(y,384,mode="reflect"),1024)[::256]
    # Periodic Hann, center=False after reflect padding; magnitude, not mel or log.
    z = np.fft.rfft(v*(.5-.5*np.cos(2*np.pi*np.arange(1024)/1024)))
    return np.sqrt(z.real**2+z.imag**2+1e-6).astype(np.float32)[None,:,:]

def extract(enc, matrix):
    return voice_vec(enc.run(["tone_embedding"],{"spec":matrix})[0])

def convert(enc, converter, y, target):
    s = spec(y)
    output = converter.run(["audio"],{
        "spec":np.ascontiguousarray(s.transpose(0,2,1)),
        "spec_lengths":np.asarray([s.shape[1]],dtype=np.int64),
        "src_g":extract(enc,s), "tgt_g":target
    })[0]
    require(output.ndim==3 and output.shape[:2]==(1,1) and abs(output.size-y.size)<=2048,
            "생성 음성의 길이를 확인할 수 없습니다.")
    return output[0,0]

def synth(tts,config,text,pitch=0):
    audio = tts.generate(text,config)
    require(audio.sample_rate>0 and len(audio.samples)>1024,"문장을 음성으로 바꾸지 못했습니다.")
    x = np.asarray(audio.samples,dtype=np.float32)
    return resample(x, int(audio.sample_rate) if pitch==0 else audio.sample_rate*2**(pitch/12))

def wav_bytes(x):
    require(np.isfinite(x).all() and .0001<float(np.max(np.abs(x)))<=1.25,
            "합성 결과가 무음이거나 올바르지 않습니다.")
    y = np.rint(x*32767/max(1.,float(np.max(np.abs(x)))/.97)).astype("<i2")
    stream = io.BytesIO()
    with wave.open(stream,"wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(HZ)
        out.writeframes(y.tobytes())
    return stream.getvalue()



def decode_base64(value,max_size):
    require(type(value) is str and 0<len(value)<=(max_size+2)//3*4, "음성 데이터 크기가 잘못되었습니다.")
    try:
        result = base64.b64decode(value,validate=True)
    except (binascii.Error,ValueError):
        raise VoiceError("음성 데이터 인코딩이 올바르지 않습니다.") from None
    require(0<len(result)<=max_size,"음성 데이터 크기가 잘못되었습니다.")
    return result

def read_sample(value):
    raw = decode_base64(value,700000)
    try:
        with wave.open(io.BytesIO(raw),"rb") as w:
            require(w.getnchannels()==1 and w.getsampwidth()==2 and w.getframerate()==HZ
                    and w.getcomptype()=="NONE","22,050Hz 모노 PCM 16비트 WAV만 지원합니다.")
            n = w.getnframes()
            require(8*HZ<=n<=15*HZ, "권리 있는 한 사람의 목소리를 8~15초 녹음해 주세요.")
            samples = w.readframes(n)
            require(len(samples)==n*2,"WAV 음성 데이터가 잘렸습니다.")
    except (wave.Error,EOFError,OverflowError,ValueError,RuntimeError):
        raise VoiceError("읽을 수 있는 PCM 16비트 WAV 파일을 선택하세요.") from None
    x = np.frombuffer(samples,dtype="<i2").astype(np.float32)/32768
    x -= x.mean()
    require(np.sqrt(np.mean(x*x))>.002 and np.count_nonzero(np.abs(x)>.01)>HZ*.3,
            "목소리 크기가 작거나 무음입니다. 조금 더 가까이 녹음하세요.")
    require(np.mean(np.abs(x)>.995)<.05,"음량이 너무 큽니다. 마이크에서 조금 떨어져 녹음하세요.")
    return x

def controls(req):
    text = req.get("text")
    require(type(text) is str and len(text)<=500,"읽을 문장을 100자 이내로 입력하세요.")
    text = unicodedata.normalize("NFC",text).strip()
    require(1<=len(text)<=100 and any(c.isalnum() for c in text)
            and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]",text),
            "읽을 문장을 1~100자로 입력하세요.")
    voice = req.get("voice","female")
    require(voice in ("female","male"),"기본 목소리를 다시 선택하세요.")
    rate,pitch = req.get("rate",1.),req.get("pitch",0.)
    require(type(rate) in (int,float) and .7<=rate<=1.5 and type(pitch) in (int,float)
            and -2<=pitch<=2,"속도는 0.7~1.5배, 음높이는 ±2반음입니다.")
    return text,voice,rate,pitch

def render(req):
    global np
    import numpy as np
    if req.get("action")=="register":
        signal = read_sample(req.get("wav"))
        try:
            target = extract(session(ENC),spec(signal))
            try:
                encoded = base64.b64encode(target.astype("<f4").tobytes()).decode("ascii")
                return {"ok":True,"embedding":encoded}
            finally:
                target.fill(0)
        finally:
            signal.fill(0)
    require(req.get("action")=="speak","등록 또는 합성 중 하나를 선택하세요.")
    text,voice,rate,pitch = controls(req)
    target = None
    if req.get("embedding") is not None:
        raw = decode_base64(req["embedding"],1024)
        require(len(raw)==1024,"음색을 다시 등록하세요.")
        target = voice_vec(np.frombuffer(raw,dtype="<f4").copy())
    try:
        import sherpa_onnx as sherpa
        config = sherpa.GenerationConfig()
        config.sid = 0 if voice=="female" else 5
        config.num_steps = 5
        config.extra = {"lang":"ko" if any("가"<=ch<="힣" for ch in text) else "en"}
        config.speed = max(.7,min(1.5,rate/2**(pitch/12)))
        tts = tts_engine()
        audio = synth(tts,config,text,pitch)
        require(1024<=audio.size<=HZ*65,"재생할 문장을 더 짧게 나눠 주세요.")
        if target is not None:
            audio = convert(session(ENC),session(CONV),audio,target)
        return wav_bytes(audio)
    finally:
        if target is not None:
            target.fill(0)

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
        audio = isinstance(value,bytes)
        data = value if audio else json.dumps(value,ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type","audio/wav" if audio else "application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","private, no-store, max-age=0")
        self.send_header("CDN-Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        if audio:
            self.send_header("Content-Disposition",'inline; filename="ARC-AI-synthetic.wav"')
            self.send_header("X-ARC-Audio","AI-generated")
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
        if not re.fullmatch("[0-9]{1,7}",length) or not (0<int(length)<=960000):
            return self.reject(413,"음성 데이터 크기를 확인하세요.")
        try:
            req = json.loads(self.rfile.read(int(length)).decode("utf-8"))
        except (ValueError,UnicodeError,RecursionError):
            return self.reject(400,"잘못된 JSON 요청입니다.")
        if type(req) is not dict or req.get("consent") is not True:
            return self.reject(403,"모델 이용약관 및 음색 사용 권한에 대한 동의를 확인하세요.")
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
