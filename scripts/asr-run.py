#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""
asr-run.py —— 把一段音频转成「带时间点的文字」，输出 JSON 给 Node 侧用。

用 FunASR + SenseVoiceSmall（ModelScope 上的 iic/SenseVoiceSmall）：
  · 中文识别质量比 whisper 好，自带标点；
  · CPU 能跑（这台机器没 CUDA 需求）；
  · 模型从 ModelScope 拉（国内可达；HuggingFace 被墙）。

用法：
  python asr-run.py <audio.wav> [--lang auto|zh|en|ja|ko|yue]
输出（stdout，一行 JSON）：
  {"ok":true,"text":"...","segments":[{"start":1234,"end":5678,"text":"..."}]}
失败时输出 {"ok":false,"error":"..."} 并以 1 退出。
"""
import sys
import json
import re
import traceback

# SenseVoice 会在正文前塞一堆标签：<|zh|><|NEUTRAL|><|Speech|><|withitn|>...
# 这些对下游没用，统一剥掉（顺带把多余空格压一压）。
TAG_RE = re.compile(r"<\|[^|]*\|>")

def clean_text(s):
    if not s:
        return ""
    return TAG_RE.sub("", s).strip()

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "缺少音频路径"}, ensure_ascii=False))
        return 2
    wav = sys.argv[1]
    lang = "auto"
    if "--lang" in sys.argv:
        try:
            lang = sys.argv[sys.argv.index("--lang") + 1]
        except Exception:
            pass

    try:
        from funasr import AutoModel
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"funasr 导入失败：{e}"}, ensure_ascii=False))
        return 1

    # 优先用本地模型目录（2026-12-04：funasr 自带下载器会卡在几十 MB 不动；
    # 直接从 ModelScope 的 resolve 地址拉 model.pt 快 20 倍，放 <模型目录>）
    import os
    local_model = path_of('asr_model', 'SURFCORE_ASR_MODEL')
    model_arg = local_model if os.path.exists(os.path.join(local_model, "model.pt")) else "iic/SenseVoiceSmall"

    try:
        model = AutoModel(
            model=model_arg,
            vad_model="iic/speech_fsmn_vad_zh-cn-16k-common-pytorch",
            vad_kwargs={"max_single_segment_time": 30000},
            device="cpu",
            disable_update=True,
            hub="ms",
        )
        res = model.generate(
            input=wav,
            cache={},
            language=lang,
            use_itn=True,
            batch_size_s=60,
            merge_vad=True,
            merge_length_s=15,
            sentence_timestamp=True,
        )
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"识别失败：{e}", "trace": traceback.format_exc()[-800:]}, ensure_ascii=False))
        return 1

    segments = []
    texts = []
    for item in res or []:
        text = clean_text(item.get("text") or "")
        if text:
            texts.append(text)
        # SenseVoice/FunASR 的时间戳一般是 [[start_ms, end_ms], ...] 或 [[start,end],...]
        ts = item.get("timestamp") or []
        if isinstance(ts, list) and ts:
            try:
                if isinstance(ts[0], (list, tuple)):
                    start, end = int(ts[0][0]), int(ts[-1][1])
                else:
                    start, end = int(ts[0]), int(ts[-1])
                segments.append({"start": start, "end": end, "text": text})
                continue
            except Exception:
                pass
        if text:
            segments.append({"start": None, "end": None, "text": text})

    print(json.dumps({"ok": True, "text": "".join(texts), "segments": segments}, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    sys.exit(main())
