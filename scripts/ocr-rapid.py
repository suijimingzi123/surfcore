#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""ocr-rapid.py —— 用 RapidOCR 读游戏界面上的字，连框一起给出来。

为什么换引擎（2026-11-17）：
  Tesseract 读不动方舟的花纹字（「编队」读成 `ion`/`于大`），
  RapidOCR（PP-OCR 的 ONNX 版，CPU 可跑、自带中文模型）在同一张图上
  把「终端/编队/干员/采购中心/公开招募」全读出来了，置信度 0.75~1.00。
  这是"用工具准确识别"，不是拿颜色阈值猜。

用法：
  python ocr-rapid.py <图片> [x,y,w,h(比例)] [最小置信度]
输出：一行 JSON {"image":..., "size":[w,h], "items":[{"text","conf","box":[x,y,w,h],"cx","cy","rx","ry"}]}
"""
import json
import sys

add_syspath('pyocr')

from PIL import Image  # noqa: E402
from rapidocr_onnxruntime import RapidOCR  # noqa: E402


def main():
    path = sys.argv[1]
    roi = [float(v) for v in sys.argv[2].split(',')] if len(sys.argv) > 2 and sys.argv[2] != '-' else None
    min_conf = float(sys.argv[3]) if len(sys.argv) > 3 else 0.5

    im = Image.open(path).convert("RGB")
    W, H = im.size
    ox = oy = 0
    if roi:
        ox = int(roi[0] * W)
        oy = int(roi[1] * H)
        im = im.crop((ox, oy, ox + int(roi[2] * W), oy + int(roi[3] * H)))

    res, _elapse = RapidOCR()(im)
    items = []
    for box, text, conf in (res or []):
        if conf < min_conf or not str(text).strip():
            continue
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        x0, y0 = min(xs) + ox, min(ys) + oy
        x1, y1 = max(xs) + ox, max(ys) + oy
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        items.append({
            "text": str(text),
            "conf": round(float(conf), 3),
            "box": [round(x0), round(y0), round(x1 - x0), round(y1 - y0)],
            "cx": round(cx), "cy": round(cy),
            "rx": round(cx / W, 4), "ry": round(cy / H, 4),
        })
    items.sort(key=lambda it: (it["cy"] // 24, it["cx"]))
    payload = json.dumps({"image": path, "size": [W, H], "roi": roi, "items": items}, ensure_ascii=False)
    # 第 4 个参数给输出路径：让 Python 自己写文件，别经过 shell 重定向（会毁掉中文编码）
    if len(sys.argv) > 4 and sys.argv[4] != '-':
        with open(sys.argv[4], 'w', encoding='utf-8') as f:
            f.write(payload)
        print(f"写入 {sys.argv[4]}：{len(items)} 块（窗口 {W}x{H}）")
    else:
        print(payload)


if __name__ == "__main__":
    main()
