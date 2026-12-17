#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""route-line.py —— 从一帧里找回「出怪红线」的完整走向（2026-11-19）。

背景（主人教的）：
  · 每种怪出现前约 1.2 秒，会先**走出一条红线**，那就是它要走的路线；
  · 红线**很长、是长直线**；只有**飞行敌人**是斜线（也很长）；
  · 红线只走一次 —— 所以要在它出现时**暂停**，把画面冻住慢慢量。

难点：红线跨格子时会被地形/光照切断成好几段碎片，单段识别只能拿到几十~一百多像素。
所以这里做两件事：
  1. 用**两套阈值**：运行态（亮红带白芯）/ 暂停态（被 PAUSE 压暗约 60%）；
  2. 把细碎片**按共线合并**（水平 / 垂直 / 斜向分别处理），还原成"长直线"。

用法（被 deploy-worker.py 调用，也可单独跑）：
  python route-line.py <png> [paused]
输出：{"lines": [{len, angle_deg, x1,y1,x2,y2, pieces}], ...}
"""
import json
import sys

add_syspath('pycv')

import numpy as np
import cv2

# 色相判据（2026-11-19 晚实测，比 RGB 阈值可靠）：
#   红线 hue = 0~12 或 168~180（红色在 OpenCV 里跨 0 点）
#   橙黄虚线 hue = 12~19  —— 小于 12 就基本排除它
#   技能火焰橙 hue ≈ 13~20、饱和度高
LIVE = dict(r=150, min_len=45, thin=16, sat=70, hue_lo=12, hue_hi=168)
PAUSED = dict(r=45, min_len=45, thin=16, sat=35, hue_lo=15, hue_hi=165)


def red_mask(a, p):
    """红色掩码：色相优先（红在 0 附近跨 180），再要求够亮、够饱和。"""
    R = a[:, :, 0].astype(np.int32)
    hsv = cv2.cvtColor(a.astype(np.uint8), cv2.COLOR_RGB2HSV)
    H = hsv[:, :, 0]
    S = hsv[:, :, 1]
    hue_ok = (H <= p['hue_lo']) | (H >= p['hue_hi'])
    return ((R > p['r']) & hue_ok & (S > p['sat'])).astype(np.uint8)


def thin_segments(a, paused=False, limit_top=0.08, limit_bottom=0.84):
    p = PAUSED if paused else LIVE
    m = red_mask(a, p)
    h, w = a.shape[:2]
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    segs = []
    for i in range(1, n):
        x, y, ww, hh, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                              int(stats[i, 3]), int(stats[i, 4]))
        if area < 25:
            continue
        ln = max(ww, hh)
        sh = min(ww, hh)
        if ln < p['min_len'] or sh > p['thin']:
            continue
        if y + hh <= int(h * limit_top) or y >= int(h * limit_bottom):
            continue
        cx, cy = cent[i]
        segs.append({'x': x, 'y': y, 'w': ww, 'h': hh, 'area': area,
                     'len': ln, 'thin': sh, 'cx': cx, 'cy': cy})
    return segs


def _merge_axis(segs, axis, tol=7):
    """把近似共线的水平/垂直碎片合并成长线。axis='h' 水平、'v' 垂直。"""
    used = [False] * len(segs)
    merged = []
    order = sorted(range(len(segs)), key=lambda i: -segs[i]['len'])
    for idx in order:
        if used[idx]:
            continue
        s = segs[idx]
        if axis == 'h':
            base = s['cy']
            lo, hi = s['x'], s['x'] + s['w']
        else:
            base = s['cx']
            lo, hi = s['y'], s['y'] + s['h']
        group = [(lo, hi)]
        used[idx] = True
        changed = True
        while changed:
            changed = False
            for j, t in enumerate(segs):
                if used[j]:
                    continue
                if axis == 'h':
                    if abs(t['cy'] - base) > tol:
                        continue
                    tlo, thi = t['x'], t['x'] + t['w']
                else:
                    if abs(t['cx'] - base) > tol:
                        continue
                    tlo, thi = t['y'], t['y'] + t['h']
                # 与已有区间有重叠或间隔很小 -> 并入
                if any(not (thi < a - 12 or tlo > b + 12) for a, b in group):
                    group.append((tlo, thi))
                    used[j] = True
                    changed = True
        lo = min(g[0] for g in group)
        hi = max(g[1] for g in group)
        if hi - lo >= 80:
            merged.append({'axis': axis, 'coord': base, 'lo': lo, 'hi': hi,
                           'len': hi - lo, 'pieces': len(group)})
    return merged


def analyze(a, paused=False):
    segs = thin_segments(a, paused)
    hsegs = [s for s in segs if s['w'] >= s['h']]
    vsegs = [s for s in segs if s['h'] > s['w']]
    hlines = _merge_axis(hsegs, 'h')
    vlines = _merge_axis(vsegs, 'v')
    lines = hlines + vlines
    # 斜线：单独用 minAreaRect 估算角度（飞行敌人用）
    diag = []
    p = PAUSED if paused else LIVE
    m = red_mask(a, p)
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    for i in range(1, n):
        x, y, ww, hh, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                              int(stats[i, 3]), int(stats[i, 4]))
        if max(ww, hh) < 120 or area < 60:
            continue
        pts = cv2.findNonZero((lbl[y:y + hh, x:x + ww] == i).astype(np.uint8))
        if pts is None or len(pts) < 20:
            continue
        rect = cv2.minAreaRect(pts)
        (cx_, cy_), (rw, rh), ang = rect
        long_side, short_side = max(rw, rh), max(1.0, min(rw, rh))
        if long_side < 150 or short_side > 18:
            continue
        ang_norm = ang if rw >= rh else (ang + 90) % 180
        if 12 < ang_norm < 78:      # 真正的斜线
            diag.append({'axis': 'd', 'angle_deg': round(float(ang_norm), 1),
                         'len': round(float(long_side), 1),
                         'cx': int(x + cx_), 'cy': int(y + cy_),
                         'x': x, 'y': y, 'w': ww, 'h': hh})
    lines.sort(key=lambda z: -z['len'])
    diag.sort(key=lambda z: -z['len'])
    return {'ok': True, 'paused': paused, 'segs': len(segs),
            'lines': lines[:8], 'diag': diag[:4]}


if __name__ == '__main__':
    from PIL import Image
    png = sys.argv[1]
    paused = len(sys.argv) > 2 and sys.argv[2] in ('1', 'true', 'paused')
    arr = np.asarray(Image.open(png).convert('RGB'))
    print(json.dumps(analyze(arr, paused), ensure_ascii=False))
