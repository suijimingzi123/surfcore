#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""
asr-server.py —— 常驻的语音识别服务（模型只加载一次）。

为什么要有它：
  一次性脚本每次调用都要重新加载 torch + 900MB 模型（约 15 秒），
  看个 1 分钟的视频要等 15 秒，等于不能用。
  常驻进程启动时加载一次，之后每次识别只花推理时间（几秒）。

用法：
  python asr-server.py [--port 18760]
接口（HTTP，只监听 127.0.0.1）：
  GET  /health           → {"ok":true,"ready":true,"model":"..."}
  POST /transcribe       body {"wav":"<绝对路径>","lang":"auto"}
                          → {"ok":true,"text":"...","segments":[...]}
"""
import sys
import json
import os
import re
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 18760
if "--port" in sys.argv:
    try:
        PORT = int(sys.argv[sys.argv.index("--port") + 1])
    except Exception:
        pass

TAG_RE = re.compile(r"<\|[^|]*\|>")


def clean_text(s):
    """把所有 SenseVoice 标签（语言/情绪/事件/ITN）统一剥掉。
    2026-12-04 主人：情绪标签没意义——视频里该有的信息看画面就够，文字保持干净。"""
    if not s:
        return ""
    return TAG_RE.sub("", s).strip()


MODEL = None
MODEL_ERR = None
LOCK = threading.Lock()
LAST_USED = [0.0]
IDLE_EXIT_SEC = 1800  # 30 分钟没人用就自己退出，别白占 1GB 内存


def load_model():
    global MODEL, MODEL_ERR
    try:
        from funasr import AutoModel
        local_model = path_of('asr_model', 'SURFCORE_ASR_MODEL')
        model_arg = local_model if os.path.exists(os.path.join(local_model, "model.pt")) else "iic/SenseVoiceSmall"
        MODEL = AutoModel(
            model=model_arg,
            vad_model="iic/speech_fsmn_vad_zh-cn-16k-common-pytorch",
            vad_kwargs={"max_single_segment_time": 30000},
            device="cpu",
            disable_update=True,
            hub="ms",
        )
        print(json.dumps({"event": "model-ready", "model": model_arg}, ensure_ascii=False), flush=True)
    except Exception as e:
        MODEL_ERR = f"{e}"
        print(json.dumps({"event": "model-error", "error": MODEL_ERR, "trace": traceback.format_exc()[-800:]}, ensure_ascii=False), flush=True)


def do_transcribe(wav, lang="auto"):
    if MODEL is None:
        raise RuntimeError(MODEL_ERR or "模型还没加载好")
    with LOCK:
        res = MODEL.generate(
            input=wav, cache={}, language=lang, use_itn=True,
            batch_size_s=60, merge_vad=True, merge_length_s=15,
            sentence_timestamp=True,
        )
    segments, texts = [], []
    for item in res or []:
        text = clean_text(item.get("text") or "")
        if text:
            texts.append(text)
        ts = item.get("timestamp") or []
        start = end = None
        if isinstance(ts, list) and ts:
            try:
                if isinstance(ts[0], (list, tuple)):
                    start, end = int(ts[0][0]), int(ts[-1][1])
                else:
                    start, end = int(ts[0]), int(ts[-1])
            except Exception:
                start = end = None
        if text:
            segments.append({"start": start, "end": end, "text": text})
    return {"ok": True, "text": "".join(texts), "segments": segments}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # 不刷控制台

    def _send(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send({"ok": True, "ready": MODEL is not None, "error": MODEL_ERR, "port": PORT})
        else:
            self._send({"ok": False, "error": "not found"}, 404)

    def do_POST(self):
        if self.path != "/transcribe":
            self._send({"ok": False, "error": "not found"}, 404)
            return
        try:
            n = int(self.headers.get("content-length") or 0)
            payload = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            wav = str(payload.get("wav") or "")
            lang = str(payload.get("lang") or "auto")
            if not wav or not os.path.exists(wav):
                self._send({"ok": False, "error": f"wav 不存在：{wav}"}, 400)
                return
            self._send(do_transcribe(wav, lang))
            LAST_USED[0] = time.time()
        except Exception as e:
            self._send({"ok": False, "error": f"{e}", "trace": traceback.format_exc()[-600:]}, 500)


def idle_watchdog():
    import time as _t
    while True:
        _t.sleep(60)
        last = LAST_USED[0] or _START_AT
        if _t.time() - last > IDLE_EXIT_SEC:
            print(json.dumps({"event": "idle-exit", "idleSec": int(_t.time() - last)}, ensure_ascii=False), flush=True)
            os._exit(0)


if __name__ == "__main__":
    import time
    _START_AT = time.time()
    LAST_USED[0] = _START_AT
    threading.Thread(target=load_model, daemon=True).start()
    threading.Thread(target=idle_watchdog, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(json.dumps({"event": "listening", "port": PORT}, ensure_ascii=False), flush=True)
    srv.serve_forever()
