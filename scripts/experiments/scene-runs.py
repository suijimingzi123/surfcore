#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-runs.py —— 按"连贯性 + 颜色 + 起止对齐"切区块（主人 2026-11-17 的规则）。

主人的话：
  「你判断到的区块，内容不同颜色相似，而刚才的区块是能连上别的区块的，这个就是连贯性」
  「判断连贯性、颜色、和特点位置的方块大小来做边界区分」

翻译成算法（行游程 + 起止对齐）：
  1. 网格化，每格判颜色类；
  2. 每行切成"同色游程"：一段连续同色的格子 = 一个横条；
  3. **上下相邻两行，只有色类相同、且起止位置对得上（±2 格），才算同一块**；
     对不上就是新块 —— 这就是"连贯性"；
  4. 块高 ≥2 行、宽 ≥5 格才算数（太细的是噪声）；
  5. 输出：格范围 + 像素框 + 颜色 + 高宽。

用法：python scene-runs.py <图片> [列数=160] [容差=2]
"""
import sys

import numpy as np
from PIL import Image


def cls_of(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    if mx < 40:
        return "K"
    if mx - mn < 24:
        return "W" if mx > 175 else ("w" if mx > 95 else "k")
    if r >= g and r >= b:
        return "Y" if g > 145 else "R"
    if g >= r and g >= b:
        return "G"
    if b >= r and b >= g:
        return "C" if g > 120 else "B"
    return "o"


def runs_of_row(row_cls):
    out = []
    s = 0
    for i in range(1, len(row_cls) + 1):
        if i == len(row_cls) or row_cls[i] != row_cls[s]:
            out.append((s, i - 1, row_cls[s]))
            s = i
    return out


def main():
    path = sys.argv[1]
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 160
    tol = int(sys.argv[3]) if len(sys.argv) > 3 else 2

    img = Image.open(path).convert("RGB")
    W, H = img.size
    rows = max(8, int(round(cols * H / float(W) / 1.6)))
    px = np.asarray(img.resize((cols, rows), Image.BOX)).astype(int)
    grid = [[cls_of(int(px[y, x, 0]), int(px[y, x, 1]), int(px[y, x, 2])) for x in range(cols)]
            for y in range(rows)]

    active = []   # 正在生长的块：[x0, x1, y0, y1, cls]
    done = []
    for y in range(rows):
        used = [False] * len(active)
        for (s, e, c) in runs_of_row(grid[y]):
            if e - s + 1 < 3:      # 太短的游程不要（噪声）
                continue
            hit = None
            for i, b in enumerate(active):
                if used[i] or b[4] != c:
                    continue
                if abs(b[0] - s) <= tol and abs(b[1] - e) <= tol:
                    hit = i
                    break
            if hit is None:
                active.append([s, e, y, y, c])
                used.append(False)
                used[hit if hit is not None else len(active) - 1] = True
            else:
                b = active[hit]
                b[0] = min(b[0], s)
                b[1] = max(b[1], e)
                b[3] = y
                used[hit] = True
        # 这一行没被续上的块就此结束
        still = []
        for i, b in enumerate(active):
            if i < len(used) and used[i]:
                still.append(b)
            else:
                done.append(b)
        active = still
    done.extend(active)

    boxes = []
    for (x0, x1, y0, y1, c) in done:
        w, h = x1 - x0 + 1, y1 - y0 + 1
        if h < 2 or w < 5:
            continue
        boxes.append({
            "c0": x0, "c1": x1, "r0": y0, "r1": y1,
            "x": int(x0 * W / cols), "y": int(y0 * H / rows),
            "w": int(w * W / cols), "h": int(h * H / rows),
            "cls": c, "cells": int(w * h),
        })
    # 去掉被完全包含的小块
    boxes.sort(key=lambda b: -b["cells"])
    kept = []
    for b in boxes:
        if any(b["x"] >= t["x"] and b["y"] >= t["y"] and b["x"] + b["w"] <= t["x"] + t["w"]
               and b["y"] + b["h"] <= t["y"] + t["h"] for t in kept):
            continue
        kept.append(b)

    kept.sort(key=lambda b: (b["y"], b["x"]))
    print(f"画面 {W}x{H}，网格 {cols}x{rows}，连贯性切出 {len(kept)} 块")
    for i, b in enumerate(kept[:24]):
        print(f"  #{i:2d} 格 {b['c0']}-{b['c1']}列 × {b['r0']}-{b['r1']}行  像素 {b['x']},{b['y']} {b['w']}x{b['h']}  "
              f"{b['cls']}  比例{b['w']/max(1,b['h']):.2f}")


if __name__ == "__main__":
    main()
