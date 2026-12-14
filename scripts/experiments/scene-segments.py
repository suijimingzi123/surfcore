#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-segments.py —— 按"颜色类 + 黑线切割"自动切区块（主人 2026-11-17 给的规则）。

主人的话：
  「颜色就是颜色的差异，但相同颜色但是不同区块时它还有一条黑线做切割，
    全部靠颜色的差异和相同性来区分」

规则：
  1. 每个像素判一个"颜色类"（白/浅灰/深灰/红/绿/蓝/黄/紫/青/其它）；
  2. **黑像素当墙**（亮度 < 45 不参与任何块）—— 同色的两块之间那条黑线天然把她们切开；
  3. 每一类里做连通域，一个连通域 = 一个区块；
  4. 过滤：太小、太细、填充率太低（纹理碎块）；
  5. 输出格范围 + 像素框 + 颜色，并跟布局库对一下覆盖率。

用法：python scene-segments.py <图片> [布局json] [列数=64]
"""
import json
import sys

import numpy as np
from PIL import Image

COLS_DEFAULT = 64


def runs(row):
    idx = np.flatnonzero(np.diff(np.concatenate(([0], row.astype(np.int8), [0]))))
    return list(zip(idx[0::2], idx[1::2] - 1))


def components(mask):
    comps = []
    prev = []
    for y in range(mask.shape[0]):
        cur = []
        for (s, e) in runs(mask[y]):
            hit = None
            for (ps, pe, ci) in prev:
                if s <= pe and ps <= e:
                    hit = ci
                    break
            if hit is None:
                comps.append([s, y, e, y, e - s + 1])
                hit = len(comps) - 1
            else:
                c = comps[hit]
                c[0] = min(c[0], s)
                c[2] = max(c[2], e)
                c[3] = y
                c[4] += e - s + 1
            cur.append((s, e, hit))
        prev = cur
    return comps


def main():
    path = sys.argv[1]
    layout_path = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != "-" else None
    cols = int(sys.argv[3]) if len(sys.argv) > 3 else COLS_DEFAULT

    img = Image.open(path).convert("RGB")
    W, H = img.size
    sw = 220
    sh = max(80, int(round(H * sw / float(W))))
    small = np.asarray(img.resize((sw, sh), Image.BOX)).astype(np.int16)

    r_, g_, b_ = small[:, :, 0], small[:, :, 1], small[:, :, 2]
    mx = np.maximum(np.maximum(r_, g_), b_)
    mn = np.minimum(np.minimum(r_, g_), b_)
    sat = mx - mn
    wall_thr = int(sys.argv[4]) if len(sys.argv) > 4 else 80
    # 墙 = 纯黑像素 或 强边缘。方舟的面板之间常常是"浅灰细描边"，不是纯黑，
    # 只卡亮度会把整列白面板连成一块（实测只剩 2 块），所以把梯度大的像素也算墙。
    grad = np.abs(np.diff(mx, axis=0, prepend=mx[:1])) + np.abs(np.diff(mx, axis=1, prepend=mx[:, :1]))
    wall = (mx < wall_thr) | (grad > 30)

    gray = (sat < 26) & (~wall)
    classes = {
        "白": gray & (mx > 170),
        "浅灰": gray & (mx > 90) & (mx <= 170),
        "深灰": gray & (mx <= 90),
        "红": (~gray) & (r_ > 140) & (g_ < 110) & (b_ < 110),
        "绿": (~gray) & (g_ >= r_) & (g_ >= b_) & (g_ > 110),
        "蓝": (~gray) & (b_ >= r_) & (b_ >= g_) & (b_ > 110),
        "黄": (~gray) & (r_ > 140) & (g_ > 140) & (b_ < 110),
        "紫": (~gray) & (r_ > 120) & (b_ > 120) & (g_ < 110),
        "青": (~gray) & (g_ > 120) & (b_ > 120) & (r_ < 110),
        "其它": (~gray) & (sat >= 26) & (mx >= 110),
    }

    segs = []
    for cname, cmask in classes.items():
        m = cmask & (~wall)
        if int(m.sum()) < 400:
            continue
        for (x0, y0, x1, y1, cells) in components(m):
            bw, bh = x1 - x0 + 1, y1 - y0 + 1
            if cells < 500:
                continue
            if bw < sw * 0.04 or bh < sh * 0.035:
                continue
            if bw > sw * 0.92 or bh > sh * 0.85:
                continue
            fill = cells / float(bw * bh)
            if fill < 0.55:
                continue
            patch = small[y0:y1 + 1, x0:x1 + 1].reshape(-1, 3)
            mean_rgb = patch.mean(axis=0)
            segs.append({
                "x": int(x0 * W / sw), "y": int(y0 * H / sh),
                "w": int(bw * W / sw), "h": int(bh * H / sh),
                "color": cname,
                "hex": "#%02x%02x%02x" % tuple(int(v) for v in mean_rgb),
                "fill": round(float(fill), 2),
                "cells": int(cells),
            })

    # 去重：同位置同颜色留大的；嵌套的留大的
    segs.sort(key=lambda s: -s["cells"])
    kept = []
    for s in segs:
        dup = False
        for t in kept:
            ix = max(0, min(s["x"] + s["w"], t["x"] + t["w"]) - max(s["x"], t["x"]))
            iy = max(0, min(s["y"] + s["h"], t["y"] + t["h"]) - max(s["y"], t["y"]))
            inter = ix * iy
            if inter and inter / float(min(s["w"] * s["h"], t["w"] * t["h"])) > 0.7:
                dup = True
                break
        if not dup:
            kept.append(s)

    rows = max(8, int(round(cols * H / float(W) / 1.6)))
    for s in kept:
        s["c0"] = int(s["x"] * cols / W)
        s["c1"] = int((s["x"] + s["w"]) * cols / W)
        s["r0"] = int(s["y"] * rows / H)
        s["r1"] = int((s["y"] + s["h"]) * rows / H)

    covered = {}
    total_known = 0
    if layout_path:
        data = json.load(open(layout_path, encoding="utf-8-sig"))
        buttons = data.get("buttons") or {}
        total_known = len(buttons)
        for name, d in buttons.items():
            rx, ry = d["ratio"]
            px, py = rx * W, ry * H
            for s in kept:
                if s["x"] <= px <= s["x"] + s["w"] and s["y"] <= py <= s["y"] + s["h"]:
                    covered[name] = s
                    break

    kept.sort(key=lambda s: (s["y"], s["x"]))
    head = f"画面 {W}x{H}，网格 {cols}x{rows}，自动切出 {len(kept)} 块"
    if layout_path:
        head += f"，布局库 {len(covered)}/{total_known} 个按钮落在某块里"
    print(head)
    for i, s in enumerate(kept):
        names = [n for n, ss in covered.items() if ss is s]
        tag = "/".join(names) if names else "（未命名）"
        print(f"  #{i:2d} 格 {s['c0']}-{s['c1']}列 × {s['r0']}-{s['r1']}行  像素 {s['x']},{s['y']} {s['w']}x{s['h']}  "
              f"{s['color']}{s['hex']} 填充{s['fill']} → {tag}")
    print()
    print(json.dumps(kept, ensure_ascii=False))


if __name__ == "__main__":
    main()
