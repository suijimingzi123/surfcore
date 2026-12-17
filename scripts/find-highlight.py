#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""find-highlight.py —— 找「教学高光」的两种形态（2026-11-21）。

主人教的：教学关里游戏会标出"点这里"，形态有两种
  · **方形高光框**：一圈白色方框（四角带小刻度、中间基本是空的）
  · **圆形高光环**：套在干员/单位外面的一圈白光（带小刻度）
两者都是 UI 叠加层，跟画面内容无关 ⇒ 用「亮度 + 形状」找，不认内容。

判据（实测）：
  1. **近白像素**：max(R,G,B) >= 185 且 max-min <= 45（彩色排除）
  2. **方框**：膨胀后连通块 bbox >= 70×70、填充率 < 0.32、长宽比 0.6~1.75、落在地图带
  3. **圆环**：霍夫圆找候选（半径 45~150），再要求**环上像素够亮**（灰度 >= 150）
     且**比环外亮 25 以上**（高光环是"亮一圈"；地图上的圆形装饰过不了这道）
  4. **指示图标**：未膨胀掩码里的亮块，离框/环 <= 320px，排除顶部横幅文字区（y < 140）

输出 JSON：{frames:[...], rings:[...], pointers:[...], bright:n}

用法：python find-highlight.py <png>
"""
import json
import sys

add_syspath('pycv')

import numpy as np
import cv2
from PIL import Image


def mask_bright(a, thr=185, spread=45):
    R = a[:, :, 0].astype(np.int16)
    G = a[:, :, 1].astype(np.int16)
    B = a[:, :, 2].astype(np.int16)
    mx = np.maximum(np.maximum(R, G), B)
    mn = np.minimum(np.minimum(R, G), B)
    return ((mx >= thr) & ((mx - mn) <= spread)).astype(np.uint8)


def _comps(m):
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    out = []
    for i in range(1, n):
        x, y, w, h, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                            int(stats[i, 3]), int(stats[i, 4]))
        out.append({'x': x, 'y': y, 'w': w, 'h': h, 'area': area,
                    'cx': int(cent[i][0]), 'cy': int(cent[i][1]),
                    'fill': round(area / max(1, w * h), 3)})
    return out


def find_frames(a, m):
    """方形高光框。"""
    h, w = a.shape[:2]
    md = cv2.dilate(m, np.ones((3, 3), np.uint8), iterations=1)

    def ok(c):
        if not (c['w'] >= 70 and c['h'] >= 70 and c['area'] >= 300):
            return False
        if c['fill'] >= 0.32:
            return False
        ar = c['w'] / max(1, c['h'])
        if not (0.6 <= ar <= 1.75):
            return False
        if c['x'] < 40 or c['x'] + c['w'] > w - 40:
            return False
        if c['y'] < 110 or c['y'] + c['h'] > 610:
            return False
        return True

    frames = [c for c in _comps(md) if ok(c)]
    frames.sort(key=lambda z: -(z['w'] * z['h']))
    return frames[:6]


def find_rings(a, gray_thr=70, min_r=45, max_r=150):
    """圆形高光环：套在单位外面的那一圈白光。

    实测：教学里那圈环其实**不白**（灰度只有 ~85，周围 ~60，差 ~25）——
    因为它是叠在压暗的战场上的一层半透明白光。所以阈值要低；
    真正区分它的是**「整圈都亮」**：把它按 12 等分看，至少 9 个扇区都明显比环外亮。"""
    gray = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)
    cir = cv2.HoughCircles(gray, cv2.HOUGH_GRADIENT, dp=1.2, minDist=70,
                           param1=120, param2=55, minRadius=min_r, maxRadius=max_r)
    out = []
    if cir is None:
        return out
    h, w = gray.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    for c in cir[0][:16]:
        cx, cy, r = float(c[0]), float(c[1]), float(c[2])
        if cx - r < 5 or cy - r < 5 or cx + r > w - 5 or cy + r > h - 5:
            continue
        if cy - r < 110 or cy + r > 610:
            continue
        dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        ring = (dist >= r - 3.0) & (dist <= r + 3.0)
        outer = (dist >= r + 10) & (dist <= r + 28)
        if ring.sum() < 80 or outer.sum() < 80:
            continue
        rb = float(gray[ring].mean())
        ob = float(gray[outer].mean())
        if rb < gray_thr or (rb - ob) < 14:
            continue
        # 整圈亮不亮：按 12 个扇区看
        ang = np.arctan2(yy - cy, xx - cx)
        bright_sectors = 0
        for k in range(12):
            lo = -np.pi + k * (2 * np.pi / 12)
            hi = lo + (2 * np.pi / 12)
            sec = ring & (ang >= lo) & (ang < hi)
            sec_out = outer & (ang >= lo) & (ang < hi)
            if sec.sum() < 4 or sec_out.sum() < 4:
                continue
            if float(gray[sec].mean()) - float(gray[sec_out].mean()) >= 10:
                bright_sectors += 1
        if bright_sectors < 9:      # 不是"亮一圈"（多半是面板边、装饰弧）
            continue
        out.append({'cx': int(cx), 'cy': int(cy), 'r': int(round(r)),
                    'ring_bright': round(rb, 1), 'outer_bright': round(ob, 1),
                    'sectors': bright_sectors})
    out.sort(key=lambda z: (-z['sectors'], -(z['ring_bright'] - z['outer_bright'])))
    return out[:4]


def find(a, thr=185, spread=45, banner_y=140):
    h, w = a.shape[:2]
    m = mask_bright(a, thr, spread)
    frames = find_frames(a, m)
    rings = find_rings(a)
    # 指示图标：未膨胀掩码里的亮块，靠近框或环，排除顶部横幅
    cand = [c for c in _comps(m)
            if c['area'] >= 150 and 20 <= max(c['w'], c['h']) <= 320
            and c['y'] >= banner_y and c['x'] > 4 and c['x'] + c['w'] < w - 4
            and c['y'] + c['h'] < h - 4]
    anchors = [(f['cx'], f['cy'], f['w'] / 2, f['h'] / 2) for f in frames[:3]]
    anchors += [(r['cx'], r['cy'], r['r'], r['r']) for r in rings[:3]]
    for c in cand:
        best = 10 ** 9
        for (ax, ay, aw, ah) in anchors:
            dx = max(0, abs(c['cx'] - ax) - aw)
            dy = max(0, abs(c['cy'] - ay) - ah)
            best = min(best, int((dx * dx + dy * dy) ** 0.5))
        c['near_px'] = best if anchors else 9999
    cand = [c for c in cand if c['near_px'] <= 320]
    cand.sort(key=lambda z: (z['near_px'], -z['area']))
    return {'ok': True, 'bright': int(m.sum()), 'frames': frames,
            'rings': rings, 'pointers': cand[:5]}


def find_auto(a):
    """自动两档：先用绝对阈值，一帧偏暗（被压暗）且没找到时，按比例降阈值再试一次。

    主人 2026-11-24 讲的原理：暂停/费用不够的压暗是**统一系数**，
    所以「白」只是变灰、相对周围仍然更亮 ⇒ 找不到就按整帧亮度比例降门槛。"""
    r1 = find(a)
    if r1.get('frames') or r1.get('rings'):
        r1['pass'] = 'normal'
        return r1
    mx = np.maximum(np.maximum(a[:, :, 0], a[:, :, 1]), a[:, :, 2]).astype(np.int16)
    p97 = float(np.percentile(mx, 97))
    low = max(110, int(min(185, p97 * 0.85)))
    if low >= 160:
        r1['pass'] = 'normal'
        return r1
    r2 = find(a, thr=low, spread=60)
    r2['pass'] = f'dim-fallback(thr={low})'
    return r2


def main():
    png = sys.argv[1]
    arr = np.asarray(Image.open(png).convert('RGB'))
    print(json.dumps(find_auto(arr), ensure_ascii=False))


if __name__ == '__main__':
    main()
