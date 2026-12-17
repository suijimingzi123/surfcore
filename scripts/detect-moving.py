#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""detect-moving.py —— 用「帧差」找**正在移动的敌人**（2026-11-21）。

为什么这么干（主人指出的核心问题：她看不见敌人）：
  · 我们没有任何敌人模板（gallery 图和游戏里的斜广告牌对不上）；
  · 但**我方干员站着不动**、地图不动，只有敌人在走 ⇒ 连续两帧相减，
    变化区域的连通块就是敌人。
  · 前提：**游戏必须在运行中**（暂停时画面冻住，什么都检测不到）。
  · 注意：技能特效也会动 ⇒ 用「形状 + 位置」过滤：敌人是**小方块（30~110px）**，
    特效通常连成大片；再要求该块**不在我方干员脚底**（可选，先不做）。

输出：{ok, enemies:[{cx,cy,w,h,area,score}], moving_px, note}
"""
import json
import sys
import time

add_syspath('pycv')

import numpy as np
import cv2

try:
    import mss
except Exception:
    mss = None

WIN = {'left': 423, 'top': 64, 'width': 1280, 'height': 720}
MAP_TOP = 110          # 地图带（避开顶栏）
MAP_BOTTOM = 610       # 避开底部卡槽


def grab(sct):
    raw = sct.grab(WIN)
    return np.asarray(raw)[:, :, :3].copy()      # BGR


def find_moving(a1, a2, diff_thr=42, min_area=120, max_area=26000):
    d = cv2.absdiff(a1, a2)
    g = cv2.cvtColor(d, cv2.COLOR_BGR2GRAY)
    _, m = cv2.threshold(g, diff_thr, 255, cv2.THRESH_BINARY)
    m[:MAP_TOP, :] = 0
    m[MAP_BOTTOM:, :] = 0
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8), iterations=1)
    m = cv2.dilate(m, np.ones((5, 5), np.uint8), iterations=2)
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    out = []
    for i in range(1, n):
        x, y, w, h, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                            int(stats[i, 3]), int(stats[i, 4]))
        if area < min_area or area > max_area:
            continue
        if w < 14 or h < 14 or w > 220 or h > 220:
            continue
        ar = w / max(1, h)
        if ar < 0.25 or ar > 4.0:
            continue
        # 「实心度」：敌人是有体积的小块，细长的线/箭头不算
        fill = area / max(1, w * h)
        if fill < 0.18:
            continue
        out.append({'cx': int(cent[i][0]), 'cy': int(cent[i][1]), 'x': x, 'y': y,
                    'w': w, 'h': h, 'area': area, 'fill': round(fill, 2)})
    out.sort(key=lambda z: -z['area'])
    return out, int(m.sum())


def main():
    gap = float(sys.argv[1]) / 1000 if len(sys.argv) > 1 else 0.10
    if mss is None:
        print(json.dumps({'ok': False, 'error': 'mss 不可用'}))
        return
    factory = getattr(mss, 'MSS', None) or mss.mss
    with factory() as sct:
        a1 = grab(sct)
        time.sleep(gap)
        a2 = grab(sct)
    enemies, mv = find_moving(a1, a2)
    print(json.dumps({'ok': True, 'gap_ms': round(gap * 1000), 'moving_px': mv,
                      'count': len(enemies), 'enemies': enemies[:15]}, ensure_ascii=False))


if __name__ == '__main__':
    main()
