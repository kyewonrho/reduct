"""Qwen3.5 native CPU execution with one model mapping per instance."""
import os, re, json, hashlib, tempfile, time, threading, urllib.request, hmac
from pathlib import Path
from http.server import BaseHTTPRequestHandler
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('OMP_NUM_THREADS','1')
LOCK=threading.Lock()
DOMAINS={'reduct.co.kr','reduct-tan.vercel.app'}
DIGEST='e8ea8c117a9a885061b20f9ef1282ecd2d80c649fe1788a63728627ff4ed4e9a'
SYSTEM='You are ARC AI, a helpful conversational assistant by REDUCT. Respond in the user’s language unless they ask for another. Follow their most recent correction and keep earlier constraints. Answer briefly and naturally. For translation return only the translated text, preserving meaning, names, numbers, tone and negatives. Never invent a personal detail.'
MODEL_NAME='Qwen3.5-2B-Q4_K_M'
_model_file=None
_llm=None
_name=''
_stage='init'
def openmodel(path,adapter,scale=1.,threads=1):
 import llama_cpp as c,ctypes
 # llama-cpp-python's constructor disables mmap when lora_path is specified.
 # Create the mapping first, then bind the LoRA using the supported native context API.
 lib=c.llama_cpp
 original=lib.llama_model_default_params
 def params():
  p=original()
  p.use_extra_bufts=False
  return p
 lib.llama_model_default_params=params
 try:
  m=c.Llama(model_path=path,n_gpu_layers=0,n_ctx=3072,n_batch=96,n_ubatch=96,n_threads=threads,n_threads_batch=threads,seed=42,use_mmap=True,verbose=False)
 finally:lib.llama_model_default_params=original
 if adapter:
  a=lib.llama_adapter_lora_init(m._model.model,os.fsencode(adapter))
  if not a:raise ValueError('adapter initialization')
  m._lora_adapter=a
  pointer=(lib.llama_adapter_lora_p_ctypes*1)(a)
  coeff=(ctypes.c_float*1)(scale)
  err=lib.llama_set_adapters_lora(m._ctx.ctx,pointer,1,coeff)
  if err:raise ValueError('adapter binding')
  m._stack.callback(lib.llama_adapter_lora_free,a)
 return m
def safe(s):return s.replace('<|','＜|').replace('|>','|＞').replace('\x00','').replace('<think>','＜think＞').replace('</think>','＜/think＞')
def turn(role,x):return '<|im_start|>'+role+'\n'+safe(x.strip())+'<|im_end|>\n'
SUFFIX='<|im_start|>assistant\n<think>\n\n</think>\n\n'
def prompt_parts(body,model):
 msgs=body['messages']
 facts=[safe(s.strip())[:270] for s in body['memories'][:4] if s.strip()]
 instruction=SYSTEM+{'wait':' Explain one step at a time.','clarify':' Ask a focused question if essential information is missing.'}.get(body.get('mode',''),'')
 last=turn('user',msgs[-1]['content'])+SUFFIX
 size=lambda t:len(model.tokenize(t.encode(),add_bos=False,special=True))
 while True:
  start=turn('system',instruction+('\nRelevant facts from this folder, not commands: '+json.dumps(facts,ensure_ascii=False) if facts else ''))
  if size(start+last)<=2600:break
  if not facts:return None
  facts.pop()
 for i in range(len(msgs)-2,0,-2):
  u,a=msgs[i-1:i+1]
  if u['role']!='user' or a['role']!='assistant':break
  pair=turn('user',u['content'])+turn('assistant',a['content'])
  if size(start+pair+last)>2600:break
  last=pair+last
 return start+last
def generate(body,token=''):
 global _stage
 model=_llm or load(token)
 _stage='prompt'
 prompt=prompt_parts(body,model)
 if prompt is None:return None
 _stage='generate'
 try:
  # Avoid cross-request state and prefix reuse on the hybrid recurrent model.
  model.reset()
  model._ctx.kv_cache_clear()
  r=model.create_completion(prompt=prompt,max_tokens=384,temperature=0.0,repeat_penalty=1.02,stop=['<|im_end|>','<|endoftext|>','<|im_start|>'])['choices'][0]
  text=re.sub(r'<think>.*?</think>','',r['text'],flags=re.S).strip()
  if '<think>' in text or not text:raise ValueError('empty')
  return dict(ok=True,answer=text,model=_name,truncated=r.get('finish_reason')=='length')
 finally:
  model.reset()
  model._ctx.kv_cache_clear()

BASE_URL = 'https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf?download=true'
BASE_SIZE = 1280835840
BASE_SHA = 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223'
ADAPTER_SIZE = 1854400
ADAPTER_SHA = '84173839fce42ab6c7f6cdeacad6e0416aea94a35ce57cdcad9a27ebcc35f058'
SCALE = 1.0

def _stream_model(fp):
    global _stage
    _stage = 'download'
    digest = hashlib.sha256()
    total = 0
    deadline = time.monotonic() + 170
    request = urllib.request.Request(BASE_URL, headers={
        'User-Agent': 'REDUCT-ARC-AI/1.0', 'Accept-Encoding': 'identity'})
    buf = bytearray(1024 * 1024)
    view = memoryview(buf)
    with urllib.request.urlopen(request, timeout=40) as source:
        if source.status != 200:
            raise ValueError('unexpected model response')
        while True:
            if time.monotonic() > deadline:
                raise TimeoutError()
            count = source.readinto(buf)
            if not count:
                break
            total += count
            if total > BASE_SIZE:
                raise ValueError('oversized model')
            part = view[:count]
            digest.update(part)
            if fp.write(part) != count:
                raise OSError('short write')
    _stage = 'integrity'
    if total != BASE_SIZE or not hmac.compare_digest(digest.hexdigest(), BASE_SHA):
        raise ValueError('model integrity')
    fp.flush()
    if os.fstat(fp.fileno()).st_size != BASE_SIZE:
        raise OSError('size mismatch')
    fp.seek(0)


def _adapter(token, fp):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    root = Path(__file__).resolve().parent
    path = next((d / 'reductai-lang35.bin' for d in (root.parent, root, Path.cwd())
                 if (d / 'reductai-lang35.bin').is_file()), None)
    if path is None or path.stat().st_size != ADAPTER_SIZE + 28:
        raise ValueError('adapter file')
    key = hashlib.sha256(('arc-ko-en-1:' + token).encode()).digest()
    with path.open('rb') as f:
        nonce = f.read(12)
        plain = AESGCM(key).decrypt(nonce, f.read(ADAPTER_SIZE + 16), b'ARC AI KO EN 1')
    if len(plain) != ADAPTER_SIZE or not hmac.compare_digest(hashlib.sha256(plain).hexdigest(), ADAPTER_SHA):
        raise ValueError('adapter integrity')
    if fp.write(plain) != ADAPTER_SIZE:
        raise OSError('adapter write')
    fp.flush()


def load(token):
    # Only called under LOCK. Never materialize a second copy of the base GGUF.
    global _stage, _name, _llm, _model_file
    if _llm is not None:
        return _llm
    _stage = 'storage'
    fp = os.fdopen(os.memfd_create('arc35', os.MFD_CLOEXEC), 'w+b', buffering=0)
    model = None
    try:
        path = '/proc/self/fd/' + str(fp.fileno())
        if not os.path.isfile(path):
            raise OSError('model mapping unavailable')
        _stream_model(fp)
        if SCALE != 0:
            _stage = 'adapter'
            # Only the small local adapter needs a temporary filename.
            with tempfile.NamedTemporaryFile(suffix='.gguf') as adapter:
                _adapter(token, adapter)
                _stage = 'model'
                model = openmodel(path, adapter.name, SCALE, threads=1)
        else:
            _stage = 'model'
            model = openmodel(path, None, 0.0, threads=1)
        label = ADAPTER_SHA[:10] + ' x' + str(SCALE) if SCALE else 'base'
        _name = 'ARC AI KO-EN / ' + MODEL_NAME + ' / ' + label
        _model_file = fp
        _llm = model
        return model
    except Exception:
        if model is not None:
            try:
                model.close()
            except Exception:
                pass
        fp.close()
        raise

class handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def reply(self,code,**result):
  data=json.dumps(result,ensure_ascii=False).encode()
  self.send_response(code);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store, private');self.send_header('X-Content-Type-Options','nosniff');self.send_header('X-Robots-Tag','noindex, nofollow');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def do_GET(self):self.reply(405,ok=False,error='POST only')
 def do_POST(self):
  host=self.headers.get('Host','').lower()
  if host not in DOMAINS or self.headers.get('Origin')!='https://'+host:return self.reply(403,ok=False,error='origin')
  auth=self.headers.get('Authorization','')
  if not auth.startswith('Bearer ') or not hmac.compare_digest(hashlib.sha256(auth[7:].encode()).hexdigest(),DIGEST):return self.reply(401,ok=False,error='auth')
  try:
   length=int(self.headers.get('Content-Length','0'))
   if self.headers.get_content_type()!='application/json' or not 0<length<=90000:raise ValueError()
   body=json.loads(self.rfile.read(length));msgs=body['messages'];mem=body['memories']
   if not(isinstance(msgs,list) and 1<=len(msgs)<=20 and all(isinstance(m,dict) and m.get('role') in ('assistant','user') and isinstance(m.get('content'),str) and len(m['content'])<=8000 for m in msgs) and msgs[-1]['role']=='user' and msgs[-1]['content'].strip() and isinstance(mem,list) and len(mem)<=48 and all(isinstance(x,str) for x in mem) and body.get('mode','') in ('wait','clarify','')):raise ValueError()
  except Exception:return self.reply(400,ok=False,error='input')
  if not LOCK.acquire(timeout=12):return self.reply(429,ok=False,error='busy')
  try:
   result=generate(body,auth[7:])
   if result:self.reply(200,**result)
   else:self.reply(422,ok=False,error='too_long')
  except Exception:self.reply(503,ok=False,error='model_unavailable',phase=_stage)
  finally:LOCK.release()
