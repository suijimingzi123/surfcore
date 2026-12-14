#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-text.py v2 —— 点阵图当主力：颜色/亮度 + 红点 + 角色名，全部塞进同一段文字。

主人 2026-11-17 的要求：
  「图例别单独优化，去丰富点阵图本身」——图例是"想看才开"的备选，主力是图本身。
  「立绘当占位可以，但得附上角色是谁」——名字屏幕上就写着，OCR 读一次即可，不用认脸。

字符约定（大写=该色的亮部，小写=暗部）：
  W/w 浅色面板  K/k 黑/深灰  B/b 蓝  G/g 绿  R/r 红  Y/y 黄  M/m 紫  C/c 青  o 其他

用法：
  python scene-text.py <图片> [布局json] [列数=64] [--name-roi=x,y,w,h]
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OCR_RAPID = os.path.join(HERE, "ocr-rapid.py")
PROBE = os.path.join(HERE, "flow-probe.py")


def classify(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    if mx < 45:
        return "K"
    if mx - mn < 30:
        return "W" if mx > 150 else ("k" if mx < 90 else "w")
    if r > 150 and g < 110 and b < 110:
        return "R"
    if g > 120 and g >= r and g >= b:
        return "G"
    if b > 120 and b >= r and b >= g:
        return "B"
    if r > 150 and g > 150 and b < 110:
        return "Y"
    if r > 130 and b > 130 and g < 110:
        return "M"
    if g > 130 and b > 130 and r < 110:
        return "C"
    return "o"


def red_dots(img, W, H, cols, rows):
    """找红色小团（红点/提示）。用行游程连通域，几十毫秒。"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("fp", PROBE)
    fp = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fp)

    a = np.asarray(img.convert("RGB")).astype(np.int16)
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    mask = (r > 150) & (g < 100) & (b < 100) & (r - g > 80) & (r - b > 80)
    if mask.sum() < 20:
        return []
    found = []
    for (x0, y0, x1, y1, area, _yy) in fp.components(mask):
        w, h = x1 - x0 + 1, y1 - y0 + 1
        if area < 25 or w * h > 6000:
            continue
        if not (0.35 <= w / max(1, h) <= 2.6):
            continue
        if area / float(w * h) < 0.35:
            continue
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        found.append((int(cx * cols / W), int(cy * rows / H), w, h, area))
    found.sort(key=lambda t: -t[4])
    kept = []
    for f in found:
        if all(abs(f[0] - k[0]) > 2 or abs(f[1] - k[1]) > 1 for k in kept):
            kept.append(f)
    return kept[:5]


def read_name(img_path, roi):
    """只 OCR 名字那一小块（整图 9~12 秒，裁小以后 2~4 秒）。"""
    try:
        out_json = os.path.join(tempfile.gettempdir(), "scene-name.json")
        subprocess.run([sys.executable, OCR_RAPID, img_path, roi, "0.6", out_json],
                       capture_output=True, timeout=90,
                       env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        data = json.load(open(out_json, encoding="utf-8"))
        return [it["text"] for it in data.get("items", []) if len(it["text"]) >= 2][:4]
    except Exception as e:
        return [f"（名字没读出来：{e}）"]


def main():
    args = list(sys.argv[1:])
    name_roi = None
    for a in list(args):
        if a.startswith("--name-roi="):
            name_roi = a.split("=", 1)[1]
            args.remove(a)
    path = args[0]
    layout_path = args[1] if len(args) > 1 else None
    cols = int(args[2]) if len(args) > 2 else 64

    img = Image.open(path).convert("RGB")
    W, H = img.size
    rows = max(8, int(round(cols * H / W / 1.6)))
    small = img.resize((cols, rows), Image.BOX)
    a = np.asarray(small).astype(int)
    grid = ["".join(classify(int(a[y, x, 0]), int(a[y, x, 1]), int(a[y, x, 2])) for x in range(cols))
            for y in range(rows)]

    out = [f"画面 {W}x{H}，点阵 {cols}x{rows}，每格约 {W // cols}x{H // rows} 像素",
           "字符：W/w 浅色面板、K/k 黑、B/b 蓝、G/g 绿、R/r 红、Y/y 黄，大写=亮、小写=暗",
           ""]
    out.extend(grid)
    out.append("")

    dots = red_dots(img, W, H, cols, rows)
    out.append("红点/提示：" + ("、".join(f"{c}列{r}行" for c, r, _w, _h, _a in dots) if dots else "无"))

    if name_roi:
        out.append("角色名（OCR 读的）：" + " / ".join(read_name(path, name_roi)))

    if layout_path:
        try:
            data = json.load(open(layout_path, encoding="utf-8-sig"))
        except Exception:
            data = {}
        items = []
        for name, d in (data.get("buttons") or {}).items():
            rx, ry = d["ratio"]
            c, r = int(round(rx * cols)), int(round(ry * rows))
            has_dot = any(abs(c - dc) <= 2 and abs(r - dr) <= 1 for dc, dr, _w, _h, _a in dots)
            items.append((r, c, name, d.get("what", ""), has_dot))
        items.sort()
        out.append("可点区域：" + "；".join(
            f"[{n}]{c}列{r}行" + ("（有红点）" if hd else "") + (f" {w}" if w else "")
            for (_r, _c, n, w, hd) in [(i[0], i[1], i[2], i[3], i[4]) for i in items]
            for (r, c) in [(_r, _c)]))

    text = "\n".join(out)
    print(text)
    print(f"\n[约 {len(text)} 字符]")


if __name__ == "__main__":
    main()
