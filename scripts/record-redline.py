#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""record-redline.py —— 高速抓「出怪前的红线」（2026-11-19）。

主人给的规律：**每种怪出现前约 1.2 秒**，会先走出一条红线，那就是它要走的路线。

为什么单独写：这一招要 67fps 才抓得稳（红线一闪而过）。
  · 抓帧用 mss（~15ms/帧；PIL ImageGrab 要 60~80ms）
  · 判据：亮红偏粉（R>170 且 R-G>55 且 B>95）——**B>95 是与技能火焰（B≈70）的分水岭**
  · 形状：细长（长>=60、长/短>=2.2），顶栏/底栏的红条排除
  · 命中的帧存 png，最后输出时间线（哪一帧、线段坐标）

用法：python record-redline.py <秒数> [输出前缀] [最小长度] [R阈值] [B阈值]
输出：前缀-000.png... + 一行 JSON 摘要（stdout）
"""
import json
import os
import sys
import time
import warnings

warnings.filterwarnings('ignore')

add_syspath('pycv')

import numpy as np
import cv2

try:
    import mss
except Exception:
    mss = None

WIN = {'left': 265, 'top': 31, 'width': 1280, 'height': 720}


def find_lines(a, min_len=60, min_ratio=2.2, r_min=170, b_min=95, dg=55):
    R = a[:, :, 0].astype(np.int32)
    G = a[:, :, 1].astype(np.int32)
    B = a[:, :, 2].astype(np.int32)
    m = ((R > r_min) & (R - G > dg) & (B > b_min)).astype(np.uint8)
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    out = []
    h = a.shape[0]
    for i in range(1, n):
        x, y, w, hh, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                             int(stats[i, 3]), int(stats[i, 4]))
        if area < 30:
            continue
        ln = max(w, hh)
        sh = max(1, min(w, hh))
        if ln < min_len or (ln / sh) < min_ratio:
            continue
        if y + hh <= int(h * 0.08) or y >= int(h * 0.84):
            continue
        out.append({'len': ln, 'x': x, 'y': y, 'w': w, 'h': hh, 'area': area,
                    'cx': int(cent[i][0]), 'cy': int(cent[i][1])})
    out.sort(key=lambda z: -z['len'])
    return out


def main():
    secs = float(sys.argv[1]) if len(sys.argv) > 1 else 20.0
    prefix = sys.argv[2] if len(sys.argv) > 2 else r'D:/1/rl'
    min_len = int(sys.argv[3]) if len(sys.argv) > 3 else 60
    r_min = int(sys.argv[4]) if len(sys.argv) > 4 else 170
    b_min = int(sys.argv[5]) if len(sys.argv) > 5 else 95

    if mss is None:
        print(json.dumps({'ok': False, 'error': 'mss 不可用（pip install mss --target D:\\llama\\pycv）'}))
        return

    hits = []
    frames = 0
    t0 = time.time()
    factory = getattr(mss, 'MSS', None) or mss.mss
    with factory() as sct:
        while time.time() - t0 < secs:
            raw = sct.grab(WIN)
            a = np.asarray(raw)[:, :, :3]          # BGRA -> BGR
            rgb = cv2.cvtColor(a, cv2.COLOR_BGR2RGB)
            frames += 1
            lines = find_lines(rgb, min_len, 2.2, r_min, b_min)
            if lines:
                path = f'{prefix}-{len(hits):03d}.png'
                try:
                    cv2.imwrite(path, a)
                except Exception:
                    path = None
                hits.append({'ms': round((time.time() - t0) * 1000), 'f': frames,
                             'n': len(lines), 'top': lines[:4], 'png': path})

    # ── 时间过滤：同一位置反复出现的 = 背景（入侵点红框、敌人特效）；一闪而过的 = 真红线 ──
    groups = []          # [{x,y,len,cnt,frames:[ms]}]
    for h in hits:
        for l in h['top']:
            placed = False
            for g in groups:
                if abs(g['x'] / g['cnt'] - l['x']) < 40 and abs(g['y'] / g['cnt'] - l['y']) < 40:
                    g['x'] += l['x']
                    g['y'] += l['y']
                    g['cnt'] += 1
                    g['len'] = max(g['len'], l['len'])
                    g['frames'].append(h['ms'])
                    placed = True
                    break
            if not placed:
                groups.append({'x': l['x'], 'y': l['y'], 'cnt': 1, 'len': l['len'],
                               'frames': [h['ms']]})
    for g in groups:
        g['cx'] = int(g['x'] / g['cnt'])
        g['cy'] = int(g['y'] / g['cnt'])
        g['ratio'] = round(g['cnt'] / max(1, frames), 3)
    groups.sort(key=lambda g: -g['len'])
    transient = [g for g in groups if g['ratio'] < 0.25]
    static = [g for g in groups if g['ratio'] >= 0.25]

    print(json.dumps({'ok': True, 'frames': frames, 'secs': round(time.time() - t0, 2),
                      'fps': round(frames / max(0.01, time.time() - t0), 1),
                      'hits': len(hits),
                      'static': [{k: g[k] for k in ('cx', 'cy', 'len', 'cnt', 'ratio')} for g in static[:10]],
                      'transient': [{k: g[k] for k in ('cx', 'cy', 'len', 'cnt', 'ratio')} for g in transient[:20]],
                      'transient_detail': [{'cx': g['cx'], 'cy': g['cy'], 'len': g['len'],
                                            'ms': g['frames'][:6]} for g in transient[:8]]},
                     ensure_ascii=False))


if __name__ == '__main__':
    main()
