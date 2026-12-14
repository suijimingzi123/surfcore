#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-blocks.py —— 点阵当骨架：从截图里切出「区块」（形状/大小/位置），内容由别的工具填。

主人 2026-11-17 的思路：
  「直接按照截图靠点阵图识别区块大小、东西和战斗部分，信息靠别的工具识别往里填」
  ——点阵只负责画框（外形和位置），是什么、有什么状态，由 OCR / 布局库 / 状态探针填。

做法（纯 numpy，几十毫秒）：
  1. 压成网格（默认 64x22），每格判一个颜色类（W 浅面板 / B 蓝 / K 黑 / Y 黄 …）；
  2. 把"像面板"的格子（浅色、或高饱和彩色）做连通域 → 每个连通域就是一个候选区块；
  3. 过滤：面积太小、太细长、填充率太低（那是人物/背景的碎块）都不要；
  4. 输出每个区块：编号、格范围、像素框、主色、填充率。
     如果给了布局表，顺便把名字贴上去（贴不上的就是"新东西/不认识"）。

用法：
  python scene-blocks.py <图片> [布局json] [列数=64]
输出：一行 JSON + 一段人能读的文字
"""
import json
import sys

import numpy as np
from PIL import Image

PANEL_CLASSES = set("WBGYCM")      # 可能是面板/按钮的亮色类
BG_CLASSES = set("Kk")             # 纯黑边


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


def runs(row):
    idx = np.flatnonzero(np.diff(np.concatenate(([0], row.astype(np.int8), [0]))))
    return list(zip(idx[0::2], idx[1::2] - 1))


def components(mask):
    comps = []
    prev = []
    for y in range(mask.shape[0]):
        cur = []
        for (s, e) in runs(mask[y]):
            hit = next((ci for (ps, pe, ci) in prev if s <= pe and ps <= e), None)
            if hit is None:
                comps.append([s, y, e, y, e - s + 1])
                hit = len(comps) - 1
            else:
                c = comps[hit]
                c[0] = min(c[0], s); c[2] = max(c[2], e); c[3] = y; c[4] += e - s + 1
            cur.append((s, e, hit))
        prev = cur
    return comps


def main():
    path = sys.argv[1]
    layout_path = sys.argv[2] if len(sys.argv) > 2 else None
    cols = int(sys.argv[3]) if len(sys.argv) > 3 else 64

    img = Image.open(path).convert("RGB")
    W, H = img.size
    rows = max(8, int(round(cols * H / W / 1.6)))

    # 面板 = 又亮又"平"的格子；人物/背景纹理多、方差大，会被 86 掉
    A = np.asarray(img).astype(np.float32)
    rh, rw = H / float(rows), W / float(cols)
    cell_mean = np.zeros((rows, cols), np.float32)
    cell_std = np.zeros((rows, cols), np.float32)
    for y in range(rows):
        y0 = int(y * rh); y1 = max(y0 + 1, int((y + 1) * rh))
        for x in range(cols):
            x0 = int(x * rw); x1 = max(x0 + 1, int((x + 1) * rw))
            blk = A[y0:y1, x0:x1]
            cell_mean[y, x] = blk.mean()
            cell_std[y, x] = blk.reshape(-1, 3).std(axis=0).mean()
        # 每格再取一次颜色类，给"主色"用
    small = img.resize((cols, rows), Image.BOX)
    a = np.asarray(small).astype(int)
    cls = [[classify(int(a[y, x, 0]), int(a[y, x, 1]), int(a[y, x, 2])) for x in range(cols)] for y in range(rows)]

    # 亮而平（白面板） 或 彩色而平（蓝按钮）
    sat = np.zeros_like(cell_mean)
    mx = a.max(axis=2); mn = a.min(axis=2)
    sat = (mx - mn).astype(np.float32)
    mask = ((cell_mean > 135) & (cell_std < 30)) | ((sat > 70) & (cell_mean > 90) & (cell_std < 34))

    raw = []
    for (x0, y0, x1, y1, area) in components(mask):
        bw, bh = x1 - x0 + 1, y1 - y0 + 1
        if area < 4 or bw < 2 or bh < 1:
            continue
        if bh > rows * 0.9 or bw > cols * 0.9:      # 铺满全屏的是背景
            continue
        fill = area / float(bw * bh)
        if fill < 0.55:
            continue
        # 主色
        counts = {}
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if mask[y, x]:
                    counts[cls[y][x]] = counts.get(cls[y][x], 0) + 1
        main = max(counts, key=counts.get) if counts else "W"
        raw.append({"c0": x0, "c1": x1, "r0": y0, "r1": y1, "cells": area,
                    "fill": round(fill, 2), "main": main})

    raw.sort(key=lambda b: (b["r0"], b["c0"]))
    for i, b in enumerate(raw):
        b["id"] = i
        b["px"] = [int(b["c0"] * W / cols), int(b["r0"] * H / rows),
                   int((b["c1"] - b["c0"] + 1) * W / cols), int((b["r1"] - b["r0"] + 1) * H / rows)]

    # 贴名字（布局表里有就贴，没有就是"新东西"）
    if layout_path:
        try:
            data = json.load(open(layout_path, encoding="utf-8-sig"))
        except Exception:
            data = {}
        for name, d in (data.get("buttons") or {}).items():
            rx, ry = d["ratio"]
            c, r = int(round(rx * cols)), int(round(ry * rows))
            hit = next((b for b in raw if b["c0"] - 1 <= c <= b["c1"] + 1 and b["r0"] <= r <= b["r1"]), None)
            if hit:
                hit.setdefault("names", []).append(name)
                hit.setdefault("what", d.get("what", ""))

    lines = [f"画面 {W}x{H}，网格 {cols}x{rows}，每格约 {W // cols}x{H // rows} 像素，扫到 {len(raw)} 个区块"]
    for b in raw:
        names = "/".join(b.get("names", [])) or "（工具暂不认识）"
        what = f" | {b['what']}" if b.get("what") else ""
        lines.append(f"  #{b['id']} 格 {b['c0']}-{b['c1']}列 × {b['r0']}-{b['r1']}行 "
                     f"像素 {b['px'][0]},{b['px'][1]} {b['px'][2]}x{b['px'][3]} "
                     f"主色{b['main']} 填充{b['fill']} → {names}{what}")
    print("\n".join(lines))
    print()
    print(json.dumps(raw, ensure_ascii=False, default=int))


if __name__ == "__main__":
    main()
