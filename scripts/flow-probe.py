#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""flow-probe.py — 给 game-flow 用的"看一眼"探针（零模型、纯图像）。

输出 JSON（stdout 一行）：
  {w,h, mean, dark_ratio, bright_ratio, logo_score,
   button: {x,y,w,h,cx,cy} | null,   # 灰色圆角按钮（登录界面的「开始唤醒」）
   progress: {x,y,w,h} | null,       # 细长的亮条（加载进度）
   kind: "loading"|"login"|"dark"|"unknown"}

坐标是【图片像素】；JS 里加窗口原点变屏幕坐标。

参考 MAA 的思路：识别只做"局部、可解释、便宜"的判断（roi + 颜色/形状），
不要把整屏丢给模型猜。这里用中灰实心块 + 形态学闭运算找按钮。
"""
import json
import sys

import numpy as np
from PIL import Image


def row_runs(mask_row):
    idx = np.flatnonzero(np.diff(np.concatenate(([0], mask_row.astype(np.int8), [0]))))
    return list(zip(idx[0::2], idx[1::2] - 1))


def components(mask):
    """按行游程 + 相邻行合并做连通域（不依赖 scipy）。返回 [(x0,y0,x1,y1,area,last_row)]。"""
    comps = []
    prev = []
    for y in range(mask.shape[0]):
        cur = []
        for (s, e) in row_runs(mask[y]):
            match = None
            for (ps, pe, ci) in prev:
                if s <= pe and ps <= e:
                    match = ci
                    break
            if match is None:
                comps.append([s, y, e, y, e - s + 1, y])
                match = len(comps) - 1
            else:
                c = comps[match]
                c[0] = min(c[0], s)
                c[2] = max(c[2], e)
                c[3] = y
                c[4] += e - s + 1
                c[5] = y
            cur.append((s, e, match))
        prev = cur
    return comps


def morph(mask, r, dilate_first=True):
    """方窗膨胀/腐蚀（用 roll 实现，边缘会绕回，屏幕边缘无所谓）。"""
    out = mask.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if not dx and not dy:
                continue
            shifted = np.roll(np.roll(mask, dy, 0), dx, 1)
            out = (out | shifted) if dilate_first else (out & shifted)
    return out


def close_small(mask, r=2):
    """闭运算：先膨胀再腐蚀，填掉按钮上的字洞，让按钮变成一个实心块。"""
    return morph(morph(mask, r, True), r, False)


def main():
    path = sys.argv[1]
    a = np.asarray(Image.open(path).convert('RGB')).astype(np.int16)
    h, w, _ = a.shape
    mx = a.max(axis=2)
    mn = a.min(axis=2)

    out = {
        'w': w, 'h': h,
        'mean': round(float(a.mean()), 1),
        'dark_ratio': round(float((mx < 45).mean()), 3),
        'bright_ratio': round(float((mn > 170).mean()), 3),
        'logo_score': 0.0,
        'button': None,
        'confirm': None,      # 弹窗底部那个"深色圆 + 白色对勾"
        'progress': None,
        'kind': 'unknown',
    }

    # 「明日方舟」大字 logo：屏幕中部一片高对比的暗像素（登录界面最明显的特征）
    band = mx[int(h * 0.33):int(h * 0.63), int(w * 0.22):int(w * 0.78)]
    if band.size:
        out['logo_score'] = round(float((band < 90).mean()), 4)

    # 中灰、低饱和的实心块 = 登录界面那种按钮（先闭运算把文字洞填上）
    gray = (mx - mn <= 22) & (mx > 70) & (mx < 175)
    solid = close_small(gray, 2)
    best = None
    for (x0, y0, x1, y1, area, _y) in components(solid):
        bw, bh = x1 - x0 + 1, y1 - y0 + 1
        if bw < 0.12 * w or bw > 0.55 * w:
            continue
        if bh < 0.03 * h or bh > 0.16 * h:
            continue
        aspect = bw / max(1, bh)
        if aspect < 2.0 or aspect > 7.0:
            continue
        fill = area / float(bw * bh)
        if fill < 0.8:
            continue
        cx = (x0 + x1) / 2.0
        if abs(cx - w / 2.0) > 0.16 * w:
            continue
        cand = {'x': int(x0), 'y': int(y0), 'w': int(bw), 'h': int(bh),
                'cx': int((x0 + x1) // 2), 'cy': int((y0 + y1) // 2),
                'fill': round(fill, 3)}
        # 按钮一般在画面偏下方：优先取更靠下的那个
        if best is None or cand['cy'] > best['cy']:
            best = cand
    out['button'] = best

    # 弹窗的确认键：底部中央一个"深色圆 + 白色对勾"
    # 2026-11-18：不能只看"白色像素的 bbox"，弹窗上会飘白色三角装饰 → bbox 被拉得很宽。
    # 改成找**连通块**：面积 60~2500、尺寸 8~70px、位置在画面中下。
    try:
        y0, y1 = int(h * 0.76), int(h * 0.93)
        x0, x1 = int(w * 0.40), int(w * 0.60)
        band = mx[y0:y1, x0:x1]
        whites = band > 210
        if int(whites.sum()) > 40:
            best = None
            for (bx0, by0, bx1, by1, area, _yy) in components(whites):
                bw, bh = bx1 - bx0 + 1, by1 - by0 + 1
                if area < 60 or area > 2500:
                    continue
                if bw < 8 or bh < 8 or bw > 70 or bh > 70:
                    continue
                if area / float(bw * bh) < 0.25:
                    continue
                cx_ = x0 + (bx0 + bx1) // 2
                cy_ = y0 + (by0 + by1) // 2
                area = int(area)
                if abs(cx_ - w / 2.0) > w * 0.06:
                    continue                     # 白勾就在正下方中间，偏了就不是它
                ar = bw / float(bh)
                if ar < 0.45 or ar > 2.6:
                    continue
                dist = abs(cx_ - w / 2.0) + abs(cy_ - (y0 + y1) / 2.0) * 0.3
                if best is None or dist < best[3]:
                    best = (int(cx_), int(cy_), area, dist)
            if best:
                # 必须是"深色圆里的白勾"：检查它周围一圈是不是暗的
                bx, by = best[0] - x0, best[1] - y0
                pad = 22
                ry0, ry1 = max(0, by - pad), min(band.shape[0], by + pad)
                rx0, rx1 = max(0, bx - pad), min(band.shape[1], bx + pad)
                ring = band[ry0:ry1, rx0:rx1]
                ring_dark = float((ring < 80).mean()) if ring.size else 0.0
                # 弹窗整体背景也应该是压暗的
                if ring_dark > 0.35 and out['dark_ratio'] > 0.25:
                    out['confirm'] = {'cx': best[0], 'cy': best[1], 'area': best[2], 'ring_dark': round(ring_dark, 2)}
    except Exception:
        pass

    # 加载界面：整个画面很暗
    if out['confirm']:
        # 弹窗：背景是压暗的，别当成"加载中"
        out['kind'] = 'popup'
    elif out['dark_ratio'] > 0.72:
        # 真加载：几乎全黑（实测加载帧 dark=0.83；弹窗因为背景被压暗只有 0.57，不能算加载）
        out['kind'] = 'loading'
    elif out['bright_ratio'] > 0.6 and best is not None:
        # 登录界面：整屏发白 + 中间那个宽的灰色「开始唤醒」。
        # 光看亮度会把「任务面板」也算进来（亮底 0.70、没按钮），所以必须同时有按钮。
        out['kind'] = 'login'
    elif out['dark_ratio'] > 0.3:
        out['kind'] = 'dark'

    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
