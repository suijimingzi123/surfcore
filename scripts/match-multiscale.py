#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""match-multiscale.py — 多尺度模板匹配（窗口大小变了也能认出来）。

为什么需要它（2026-11-17）：
  match-template.py 把图缩到"高 720"再匹配，只有当窗口**宽高比不变**时才准。
  主人改窗口大小 / 换成 16:9 时，UI 会被拉伸或加黑边，单尺度就废了。

这里的做法（MAA 的思路：一切按基准分辨率归一化 + 多尺度兜底）：
  1. 先裁掉纯黑边（16:9 内容塞进 3:2 窗口时会有黑边）；
  2. 图缩到工作高度 work_h，模板按 ref_h → work_h 的比例缩放（模板设计时的图像高 ref_h）；
  3. 在 scale 列表上各匹配一次，取代价最小那个；
  4. NCC 走 FFT，360 高的工作图跑 7 个尺度约 0.3 秒。

用法：
  python match-multiscale.py <图> <模板> [ref_h=720] [scales=0.85,0.95,1.0,1.05,1.15]
输出：{...} 一行 JSON：score / x / y / scale / tpl / bars
"""
import json
import sys

import numpy as np
from PIL import Image
from numpy.fft import rfft2, irfft2


def box_sum(a, h, w):
    S = np.zeros((a.shape[0] + 1, a.shape[1] + 1), dtype=np.float64)
    S[1:, 1:] = np.cumsum(np.cumsum(a, axis=0), axis=1)
    return S[h:, w:] - S[:-h, w:] - S[h:, :-w] + S[:-h, :-w]


def ncc(I, T):
    """归一化互相关：返回 (score, x, y)，x/y 是模板中心在 I 里的坐标。"""
    th, tw = T.shape
    ih, iw = I.shape
    if th >= ih or tw >= iw or th < 4 or tw < 4:
        return None
    Tz = T - T.mean()
    Tz_norm = float(np.sqrt((Tz ** 2).sum()))
    if Tz_norm < 1e-6:
        return None
    S1 = box_sum(I, th, tw)
    S2 = box_sum(I * I, th, tw)
    area = float(th * tw)
    mean_I = S1 / area
    var_I = S2 / area - mean_I ** 2
    var_I[var_I < 1e-6] = 1e-6
    Tp = np.zeros_like(I)
    Tp[:th, :tw] = Tz[::-1, ::-1]
    corr = irfft2(rfft2(I) * rfft2(Tp), s=I.shape)[th - 1:, tw - 1:]
    grid = corr / (np.sqrt(area) * np.sqrt(var_I) * Tz_norm)
    by, bx = np.unravel_index(np.argmax(grid), grid.shape)
    return float(grid[by, bx]), int(bx) + tw // 2, int(by) + th // 2


def crop_bars(im):
    """裁掉四周的纯黑边（长条形的 letterbox）。返回 (crop_box, im)。"""
    a = np.asarray(im.convert('L')).astype(np.float32)
    thresh = 8.0
    rows = a.mean(axis=1) > thresh
    cols = a.mean(axis=0) > thresh
    if not rows.any() or not cols.any():
        return (0, 0, im.width, im.height), im
    y0, y1 = int(np.argmax(rows)), int(len(rows) - np.argmax(rows[::-1]))
    x0, x1 = int(np.argmax(cols)), int(len(cols) - np.argmax(cols[::-1]))
    if (x1 - x0) < im.width * 0.5 or (y1 - y0) < im.height * 0.5:
        return (0, 0, im.width, im.height), im
    return (x0, y0, x1, y1), im.crop((x0, y0, x1, y1))


def main():
    img_path, tpl_path = sys.argv[1], sys.argv[2]
    ref_h = float(sys.argv[3]) if len(sys.argv) > 3 else 720.0
    scales = [float(s) for s in (sys.argv[4].split(',') if len(sys.argv) > 4 else
                                 ['0.85', '0.92', '1.0', '1.08', '1.15'])]
    # roi="rx,ry,rw,rh"（0~1 的图像比例）：只在这块里找，返回的坐标仍是整图坐标。
    # 逐按钮识别用它：范围小 → 假阳性少、也快。
    roi_arg = sys.argv[5] if len(sys.argv) > 5 else '-'
    roi = [float(v) for v in roi_arg.split(',')] if roi_arg and roi_arg != '-' else None
    # ref_aspect：模板设计时窗口的宽高比（方舟 720x480 = 1.5）。游戏会把 UI 横向拉伸来填满窗口，
    # 窗口比例一变（比如 1512x832 = 1.817），模板就会被拉宽 21% —— 不修这个，分数会从 0.98 掉到 0.73。
    ref_aspect = float(sys.argv[6]) if len(sys.argv) > 6 else 0.0
    work_h = 360

    raw = Image.open(img_path).convert('L')
    full_h = float(raw.height)
    img_aspect = raw.width / float(raw.height)
    stretch = (img_aspect / ref_aspect) if ref_aspect > 0 else 1.0

    if roi:
        x0 = max(0, min(raw.width - 8, int(round(roi[0] * raw.width))))
        y0 = max(0, min(raw.height - 8, int(round(roi[1] * raw.height))))
        x1 = max(x0 + 8, min(raw.width, int(round((roi[0] + roi[2]) * raw.width))))
        y1 = max(y0 + 8, min(raw.height, int(round((roi[1] + roi[3]) * raw.height))))
        box = (x0, y0, x1, y1)
        cropped = raw.crop(box)
    else:
        box, cropped = crop_bars(raw)

    f = work_h / float(cropped.height)          # 裁完再缩放：工作图 ← 图，缩放比
    I = np.asarray(cropped.resize((max(8, int(round(cropped.width * f))), work_h), Image.LANCZOS)).astype(np.float32) / 255.0

    tpl = Image.open(tpl_path).convert('L')
    # 模板是按"整窗高 ref_h"裁的。元素在工作图里的尺寸 = 模板 × (整窗高/ref_h) × f
    base = (full_h / ref_h) * f

    best = None
    for s in scales:
        k = base * s
        tw, th = int(round(tpl.width * k * stretch)), int(round(tpl.height * k))
        if tw < 6 or th < 6 or tw >= I.shape[1] or th >= I.shape[0]:
            continue
        T = np.asarray(tpl.resize((tw, th), Image.LANCZOS)).astype(np.float32) / 255.0
        r = ncc(I, T)
        if r is None:
            continue
        score, cx, cy = r
        if best is None or score > best['score']:
            # 工作图 → 裁块图 → 整图
            best = {'score': round(score, 3), 'x': int(round(box[0] + cx / f)), 'y': int(round(box[1] + cy / f)),
                    'scale': round(s, 3), 'stretch': round(stretch, 3), 'tpl': [tw, th],
                    'bars': [int(v) for v in box], 'work': [int(I.shape[1]), int(I.shape[0])]}

    if best is None:
        print(json.dumps({'error': 'no valid scale', 'image': img_path, 'template': tpl_path}, ensure_ascii=False))
        return
    best['image'] = img_path
    best['template'] = tpl_path
    best['ref_h'] = ref_h
    print(json.dumps(best, ensure_ascii=False))


if __name__ == '__main__':
    main()
