#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""detect-enemies.py —— 敌情检索原型（2026-11-19）。

主人给的战场知识：
  · **红色三角/框 = 入侵点**（敌人从这里出生，第一次出现时右侧会弹敌人信息）
  · **蓝门 = 保护目标**（敌人进去顶部蓝色数字减少，清空 = 战斗失败）
  · 敌人路径是**固定**的，所以只要认出入侵点/蓝门，路线就能对上。

用法：python detect-enemies.py <图片> [--json out.json]
输出一行 JSON：{spawns, gates, ...}，坐标是**图片像素**（窗口内），调用方加窗口原点即屏幕坐标。

判据（都是实测调出来的，不丢给模型猜）：
  1. 颜色：入侵点偏红、蓝门偏青蓝。**暂停时整屏压暗**，所以红阈值要低到 R>60。
  2. 只留战场区：去掉顶部状态栏、底部卡槽（干员卡上也有红蓝）。
  3. 形状：标记是**线框菱形**——框大、填充率低（fill<0.35）、方正（w/h 0.45~2.2）。
  4. 空心：把框分 3x3，红标记的中心格几乎是空的（中心/边缘 < 0.6）；
     干员身上的红布中心是实的（比例约 0.9），靠这条把它们分开。
     蓝门中间有个亮三角（hollow 1.46），所以对蓝色关掉空心这条。
"""
import json
import sys

# cv2 / numpy 装在 pycv；不自己加这条，从 MCP 里 spawn 出来会 ModuleNotFoundError: cv2
add_syspath('pycv')

import numpy as np
import cv2


def components(mask, min_area=80, max_area=80000):
    n, labels, stats, cent = cv2.connectedComponentsWithStats(mask, 8)
    out = []
    for i in range(1, n):
        x, y, w, h, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                            int(stats[i, 3]), int(stats[i, 4]))
        if area < min_area or area > max_area:
            continue
        out.append({'x': x, 'y': y, 'w': w, 'h': h, 'area': area,
                    'cx': x + w // 2, 'cy': y + h // 2})
    out.sort(key=lambda z: -z['area'])
    return out


def hollow_ratio(mask, c):
    """框分 3x3：中心格密度 / 四边格平均密度。线框菱形约 0.2~0.3，实心物体约 0.9。"""
    m = mask[c['y']:c['y'] + c['h'], c['x']:c['x'] + c['w']]
    hh, ww = m.shape
    if hh < 9 or ww < 9:
        return 9.0

    def cell(cy, cx):
        sub = m[int(hh * cy / 3):int(hh * (cy + 1) / 3), int(ww * cx / 3):int(ww * (cx + 1) / 3)]
        return float(sub.mean()) if sub.size else 0.0

    center = cell(1, 1)
    edges = (cell(0, 1) + cell(2, 1) + cell(1, 0) + cell(1, 2)) / 4.0
    return center / max(1e-6, edges)


def marker_like(mask, c, check_hollow=True):
    """check_hollow：红色靠「空心」区分入侵点和干员身上的红布；
    蓝门本身中间有个亮三角，所以对蓝色关掉这条。"""
    if c['w'] < 60 or c['h'] < 60:
        return False
    fill = c['area'] / float(max(1, c['w'] * c['h']))
    # 实测：真标记 fill≈0.13~0.16；地板上那条红色箭头标线 fill≈0.03（太稀），干员红布 fill≈0.36（太实）
    if fill < 0.06 or fill > 0.35:
        return False
    ar = c['w'] / float(max(1, c['h']))
    if not (0.45 <= ar <= 2.2):
        return False
    c['fill'] = round(fill, 3)
    hr = hollow_ratio(mask, c)
    c['hollow'] = round(hr, 2)
    if check_hollow and hr > 0.60:
        return False
    return True


def main():
    path = sys.argv[1]
    out_path = None
    if '--json' in sys.argv:
        out_path = sys.argv[sys.argv.index('--json') + 1]

    img = cv2.imread(path)
    if img is None:
        print(json.dumps({'ok': False, 'error': 'read image failed: ' + path}))
        return
    a = img.astype(np.int16)
    B, G, R = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    h, w = img.shape[:2]

    red_mask = ((R > 60) & (R - G > 20) & (R - B > 20)).astype(np.uint8)
    blue_mask = ((B > 100) & (B - R > 30) & (B - G > 8)).astype(np.uint8)
    red_mask = cv2.morphologyEx(red_mask, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    blue_mask = cv2.morphologyEx(blue_mask, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))

    my0, my1 = int(h * 0.09), int(h * 0.82)
    mx0, mx1 = int(w * 0.02), int(w * 0.98)

    def on_map(c):
        return mx0 <= c['cx'] <= mx1 and my0 <= c['cy'] <= my1

    spawns_raw = [c for c in components(red_mask) if on_map(c)]
    gates_raw = [c for c in components(blue_mask) if on_map(c)]
    spawns = [c for c in spawns_raw if marker_like(red_mask, c, True)][:4]
    gates = [c for c in gates_raw if marker_like(blue_mask, c, False)][:4]

    res = {
        'ok': True,
        'image': path,
        'size': [w, h],
        'spawns': spawns,
        'gates': gates,
        'spawn_candidates': len(spawns_raw),
        'gate_candidates': len(gates_raw),
        'red_pixels': int(red_mask.sum()),
        'blue_pixels': int(blue_mask.sum()),
    }
    print(json.dumps(res, ensure_ascii=False))
    if out_path:
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(res, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
