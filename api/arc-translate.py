import os, re, json, hashlib, tempfile, time, threading, urllib.request, hmac
from pathlib import Path
from http.server import BaseHTTPRequestHandler
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('OMP_NUM_THREADS','1')
LOCK=threading.Lock()
DOMAINS={'reduct.co.kr','reduct-tan.vercel.app'}
DIGEST='e8ea8c117a9a885061b20f9ef1282ecd2d80c649fe1788a63728627ff4ed4e9a'

BASE_URL = 'https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF/resolve/6c541cd9ceb0f6ae60efb2c29fb597a498203db1/Hy-MT2-1.8B-Q4_K_M.gguf?download=true'
BASE_SIZE = 1133080448
BASE_SHA = 'dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699'
CHAT_TEMPLATE = "{% if messages[0]['role'] == 'system' %}{% set loop_messages = messages[1:] %}{% set system_message = messages[0]['content'] %}<｜hy_begin▁of▁sentence｜>{{ system_message }}<｜hy_place▁holder▁no▁3｜>{% else %}{% set loop_messages = messages %}<｜hy_begin▁of▁sentence｜>{% endif %}{% for message in loop_messages %}{% if message['role'] == 'user' %}<｜hy_User｜>{{ message['content'] }}{% elif message['role'] == 'assistant' %}<｜hy_Assistant｜>{{ message['content'] }}<｜hy_place▁holder▁no▁2｜>{% endif %}{% endfor %}{% if add_generation_prompt %}<｜hy_Assistant｜>{% else %}<｜hy_place▁holder▁no▁8｜>{% endif %}"
MODEL_NAME = 'Hy-MT2-1.8B-Q4_K_M'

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




# Single user message, no system prompt. Full-width bars and lower block
# characters are part of Tencent's actual GGUF control token names.
BOS = '<｜hy_begin▁of▁sentence｜>'
USER = '<｜hy_User｜>'
ASSISTANT = '<｜hy_Assistant｜>'
END = '<｜hy_place▁holder▁no▁2｜>'
STOP = [END, '<｜hy_place▁holder▁no▁8｜>', USER, ASSISTANT, BOS]
TARGETS = {'ko':'Korean', 'en':'English'}
SCALE = 0.0


def load(token):
    global _llm, _stage, _name, _model_file
    if _llm is not None:
        return _llm
    _stage = 'storage'
    fp = os.fdopen(os.memfd_create('arc-mt', os.MFD_CLOEXEC), 'w+b', buffering=0)
    try:
        path = '/proc/self/fd/' + str(fp.fileno())
        if not os.path.isfile(path):
            raise OSError('model mapping unavailable')
        _stream_model(fp)
        _stage = 'model'
        model = openmodel(path, None, SCALE, threads=1)
    except Exception:
        fp.close()
        raise
    _name = 'ARC AI Translation / ' + MODEL_NAME
    _model_file, _llm = fp, model
    return model


def _valid(body):
    if (not isinstance(body, dict) or set(body) - {'context'} != {'messages','memories','target'}
            or body['target'] not in ('ko', 'en') or body['memories'] != []):
        return False
    ctx=body.get('context',[])
    if (type(ctx) is not list or len(ctx)>4 or any(type(x) is not str or not 1<=len(x)<=180 or
        re.search(r'[\x00-\x1f\ud800-\udfff]', x) for x in ctx)):
        return False
    msgs = body['messages']
    if not isinstance(msgs, list) or len(msgs) != 1 or not isinstance(msgs[0], dict):
        return False
    msg = msgs[0]
    if set(msg) != {'role','content'} or msg['role'] != 'user':
        return False
    text = msg['content']
    return (isinstance(text, str) and bool(text.strip()) and '\x00' not in text
            and not re.search(r'[\ud800-\udfff]', text))


def _prompt(model, source, target, context=()):
    # The pinned metadata supplies a Jinja template. Verify the exact branch
    # used by a single user message against the downloaded file when present.
    template = (getattr(model, 'metadata', None) or {}).get('tokenizer.chat_template') or CHAT_TEMPLATE
    compact = re.sub(r'\s+', '', template).replace('"', "'")
    for piece in (BOS + '{%endif%}',
                  USER + "{{message['content']}}",
                  '{%ifadd_generation_prompt%}' + ASSISTANT, END):
        if piece not in compact:
            raise ValueError('unexpected Hy-MT2 chat template')
    def tokens(value, special=False):
        return model.tokenize(value.encode('utf-8'), add_bos=False, special=special)
    if len(tokens(source)) > 1700:
        return None
    instruction = ('Translate the following text into ' + TARGETS[target] +
                   '. Note that you should only output the translated result without any additional explanation:\n')
    if context:
        background = '\n'.join(context)
        instruction = ('[Background Information]\n'+background+
                       '\n\nPlease translate the following text into ' + TARGETS[target] +
                       ', taking the provided background information into consideration. '
                       'Only output the translation of the current utterance without any additional explanation:\n')
    # Only template markers are tokenized with special=True. The source stays
    # literal, including any apparent control-token text in a quoted passage.
    prefix = tokens(BOS + USER, True)
    suffix = tokens(ASSISTANT, True)
    if len(prefix) != 2 or len(suffix) != 1:
        raise ValueError('translation control tokens')
    return prefix + tokens(instruction + source) + suffix


def generate(body,token='',send=None):
    global _stage
    _stage = 'input'
    if not _valid(body):
        raise ValueError('translation request')
    source = body['messages'][0]['content']
    if len(source) > 2400:
        return None
    model=_llm or load(token)
    _stage = 'prompt'
    prompt = _prompt(model, source, body['target'],body.get('context',[]))
    if prompt is None or len(prompt) > 2400:
        return None
    _stage = 'generate'
    try:
        model.reset()
        model._ctx.kv_cache_clear()
        result = model.create_completion(prompt=prompt, max_tokens=180 if 'context' in body else 600, temperature=0.0,
                                         repeat_penalty=1.0, stop=STOP, echo=False,stream=bool(send))
        if send:
            chunks=[]
            reason=None
            for packet in result:
                choice=packet['choices'][0]
                if choice.get('text'):
                    chunks.append(choice['text'])
                    send(choice['text'])
                reason=choice.get('finish_reason') or reason
            result={'text':''.join(chunks),'finish_reason':reason}
        else:
            result=result['choices'][0]
        text = result['text'].strip()
        if not text:
            raise ValueError('empty translation')
        return dict(ok=True, answer=text, model=_name or MODEL_NAME,
                    truncated=result.get('finish_reason') == 'length')
    finally:
        model.reset()
        model._ctx.kv_cache_clear()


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
   body=json.loads(self.rfile.read(length))
   preload=body=={'prepare':True}
   streaming=isinstance(body,dict) and body.pop('stream',False) is True
   if not preload and not _valid(body):raise ValueError()
  except Exception:return self.reply(400,ok=False,error='input')
  if not LOCK.acquire(timeout=52):return self.reply(429,ok=False,error='busy')
  try:
   if preload:
    load(auth[7:])
    return self.reply(200,ok=True,ready=True)
   if streaming:
    self.send_response(200)
    self.send_header('Content-Type','application/x-ndjson; charset=utf-8')
    self.send_header('Cache-Control','private, no-store, no-transform')
    self.send_header('X-Content-Type-Options','nosniff')
    self.send_header('X-Robots-Tag','noindex, nofollow')
    self.end_headers()
    def write(item):
     self.wfile.write((json.dumps(item,ensure_ascii=False)+'\n').encode('utf8'))
     self.wfile.flush()
    try:
     result=generate(body,auth[7:],lambda part:write({'delta':part}))
     write(result or {'ok':False,'error':'too_long'})
    except Exception:
     try:write({'ok':False,'error':'stream_failed'})
     except Exception:pass
    return
   result=generate(body,auth[7:])
   if result:self.reply(200,**result)
   else:self.reply(422,ok=False,error='too_long')
  except Exception:self.reply(503,ok=False,error='model_unavailable',phase=_stage)
  finally:LOCK.release()
