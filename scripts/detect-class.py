#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""detect-class.py —— 认「卡片左上角的职业图标」（2026-11-24 v3，实测版）。

主人强调的特征：图标 = **白底 + 黑图标**（白色梯形底，黑色职业字）；
**费用够亮、不够暗**（同一张图）⇒ 比形状不比亮度。

做法（就在图标行里做多尺度模板匹配，取全部命中再 NMS）：
  1. 只找**底部卡槽的图标行**（y 625~702）；
  2. 灰度 → 局部归一化（消掉亮/暗）；
  3. 9 个模板（26~29px）在 0.8~2.3 倍之间多尺度匹配；
  4. **取所有 >= 0.45 的点**（只取最大点会让同职业第二张卡永远漏）→ 46px NMS；
  5. 分数 ≥ 0.75 才报职业；**召唤物门槛放宽到 0.68**（实测它就 0.71）；
     **不输出"不确定"**（主人说橙框基本全错，报不准不如不报）。

用法：python detect-class.py <png>
输出：{cards:[{class, score, x, y}], note}
"""
import json
import os
import sys

add_syspath('pycv')

import numpy as np
import cv2

TEMPLATE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'game', 'classes')
CLASSES = ['先锋', '近卫', '重装', '狙击', '术师', '医疗', '辅助', '特种', '召唤物']
SCALES = (0.8, 1.0, 1.2, 1.4, 1.7, 2.0, 2.3)
FIND_THRESH = 0.45
CLS_THRESH = 0.75
SUMMON_THRESH = 0.68      # 召唤物（障碍物/道具卡）实测分数偏低，单独放宽
# 图标行按**窗口高度的比例**取（不同窗口高度下绝对 y 会变：720 高时 ~600，752 高时 ~640）
ROW_TOP_RATIO, ROW_BOTTOM_RATIO = 0.80, 0.97


def load_templates():
    out = []
    for name in CLASSES:
        p = os.path.join(TEMPLATE_DIR, f'{name}.png')
        if not os.path.exists(p):
            continue
        im = cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
        if im is not None:
            out.append((name, im))
    return out


def find_all(row, templates, thresh=FIND_THRESH, nms=46):
    g = row.astype(np.float32)
    g = (g - g.mean()) / (g.std() + 1e-6) * 40 + 128
    g = np.clip(g, 0, 255).astype(np.uint8)
    raw = []
    for name, tpl in templates:
        for sc in SCALES:
            t = cv2.resize(tpl, (max(8, int(tpl.shape[1] * sc)), max(8, int(tpl.shape[0] * sc))))
            if t.shape[0] >= g.shape[0] or t.shape[1] >= g.shape[1]:
                continue
            res = cv2.matchTemplate(g, t, cv2.TM_CCOEFF_NORMED)
            ys, xs = np.where(res >= thresh)
            for yy, xx in zip(ys, xs):
                raw.append({'class': name, 'score': float(res[yy, xx]),
                            'x': int(xx), 'y': int(yy)})
    raw.sort(key=lambda z: -z['score'])
    kept = []
    for h0 in raw:
        if all(abs(h0['x'] - k['x']) > nms or abs(h0['y'] - k['y']) > nms for k in kept):
            kept.append(h0)
    return kept


def detect_cards(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    hgt = gray.shape[0]
    top = int(hgt * ROW_TOP_RATIO)
    bot = int(hgt * ROW_BOTTOM_RATIO)
    row = gray[top:bot, :]
    cands = find_all(row, load_templates())
    cards = []
    for c in cands:
        thr = SUMMON_THRESH if c['class'] == '召唤物' else CLS_THRESH
        if c['score'] < thr:
            continue
        cards.append({'class': c['class'], 'score': round(c['score'], 3),
                      'x': c['x'], 'y': c['y'] + top})    # y 换成图片绝对坐标
    cards.sort(key=lambda z: z['x'])
    return {'ok': True, 'cards': cards,
            'note': f'认出 {len(cards)} 张（职业阈值 {CLS_THRESH}，召唤物 {SUMMON_THRESH}）'}


# ===== 费用（DP）与每张卡的费用数字（2026-11-24 加）=====
# 主人这条线卡在「费用不够的卡拖不动」——所以把 DP 和每张卡的费用读出来给她对比。
# 注意：卡片上的费用数字又小又暗，OCR 是**尽力而为**，读不到就留空，不要编。

_OCR = None


def _ocr():
    global _OCR
    if _OCR is None:
        add_syspath('pyocr')
        from rapidocr_onnxruntime import RapidOCR
        _OCR = RapidOCR()
    return _OCR


def read_costs(img, cards):
    """读 DP + 每张卡的费用。返回 (dp, {x: cost})。"""
    try:
        import cv2
        ocr = _ocr()
        h, w = img.shape[:2]
        # DP 在右下角（battle 界面）：裁一小块放大读
        dp = None
        dp_box = img[int(h * 0.74):int(h * 0.82), int(w * 0.90):w]
        big = cv2.resize(dp_box, (dp_box.shape[1] * 3, dp_box.shape[0] * 3), interpolation=cv2.INTER_CUBIC)
        res, _ = ocr(big)
        for r in (res or []):
            t = str(r[1]).replace(' ', '')
            if t.isdigit():
                dp = int(t)
        # 卡片费用：图标右边一点（+35~+75px），y 跟图标同一行
        costs = {}
        top = int(h * 0.80)
        strip = img[top:int(h * 0.92), :]
        big2 = cv2.resize(strip, (strip.shape[1] * 3, strip.shape[0] * 3), interpolation=cv2.INTER_CUBIC)
        res2, _ = ocr(big2)
        for r in (res2 or []):
            t = str(r[1]).replace(' ', '')
            if not t.isdigit():
                continue
            xs = [p[0] for p in r[0]]
            cx = int(min(xs) / 3)
            # 归属到最近的那张卡（费用数字在图标右侧 20~90px）
            best = None
            for c in cards:
                d = cx - c['x']
                if 0 <= d <= 95 and (best is None or abs(d - 45) < abs((cx - best['x']) - 45)):
                    best = c
            if best is not None:
                costs[best['x']] = int(t)
        return dp, costs
    except Exception:
        return None, {}


def main():
    png = sys.argv[1]
    img = cv2.imdecode(np.fromfile(png, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        print(json.dumps({'ok': False, 'error': '读不到图'}))
        return
    out = detect_cards(img)
    dp, costs = read_costs(img, out['cards'])
    out['dp'] = dp
    for c in out['cards']:
        c['cost'] = costs.get(c['x'])
    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
