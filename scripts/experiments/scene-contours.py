#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-contours.py —— 用 OpenCV 找界面上的矩形区块（标准工具，不手搓阈值）。

2026-11-17 教训：颜色类 + "黑线当墙"两次都不稳（面板之间是浅灰细描边，不是黑）。
找矩形框的标准解法是 Canny → findContours → 近似多边形 → 筛四边形。

用法：python scene-contours.py <图片> [布局json] [最小面积占比=0.0012]
输出：区块列表（格范围 + 像素框 + 轮廓点数 + 矩形度），以及布局库覆盖率
"""
import json
import sys

import cv2
import numpy as np

MIN_AREA_RATIO = 0.0012


def main():
    path = sys.argv[1]
    layout_path = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != "-" else None
    min_area_ratio = float(sys.argv[3]) if len(sys.argv) > 3 else MIN_AREA_RATIO

    img = cv2.imread(path)
    H, W = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    # 缩小一点跑，快且边缘更平滑
    scale = 960.0 / W if W > 960 else 1.0
    small = cv2.resize(gray, (int(W * scale), int(H * scale)), interpolation=cv2.INTER_AREA)
    blur = cv2.bilateralFilter(small, 7, 50, 50)
    edges = cv2.Canny(blur, 40, 110)
    # 把断掉的边连起来（UI 描边常常是 1px 且被文字打断）
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
    edges = cv2.erode(edges, np.ones((3, 3), np.uint8), iterations=1)

    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    sw, sh = small.shape[1], small.shape[0]
    boxes = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < min_area_ratio * sw * sh:
            continue
        x, y, w, h = cv2.boundingRect(c)
        if w < 18 or h < 12:
            continue
        rect_fill = area / float(w * h)
        if rect_fill < 0.7:
            continue
        aspect = w / float(h)
        if aspect < 0.35 or aspect > 7.0:
            continue
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.03 * peri, True)
        boxes.append({
            "x": int(x / scale), "y": int(y / scale), "w": int(w / scale), "h": int(h / scale),
            "rect_fill": round(float(rect_fill), 2), "verts": int(len(approx)), "area": int(area / scale / scale),
        })

    # 去掉嵌套/重复（留大的）
    boxes.sort(key=lambda b: -b["area"])
    kept = []
    for b in boxes:
        dup = False
        for t in kept:
            ix = max(0, min(b["x"] + b["w"], t["x"] + t["w"]) - max(b["x"], t["x"]))
            iy = max(0, min(b["y"] + b["h"], t["y"] + t["h"]) - max(b["y"], t["y"]))
            inter = ix * iy
            if inter and inter / float(min(b["w"] * b["h"], t["w"] * t["h"])) > 0.7:
                dup = True
                break
        if not dup:
            kept.append(b)

    covered = {}
    total = 0
    if layout_path:
        data = json.load(open(layout_path, encoding="utf-8-sig"))
        buttons = data.get("buttons") or {}
        total = len(buttons)
        for name, d in buttons.items():
            rx, ry = d["ratio"]
            px, py = rx * W, ry * H
            for b in kept:
                if b["x"] <= px <= b["x"] + b["w"] and b["y"] <= py <= b["y"] + b["h"]:
                    covered[name] = b
                    break

    cols = 64
    rows = max(8, int(round(cols * H / float(W) / 1.6)))
    kept.sort(key=lambda b: (b["y"], b["x"]))
    head = f"画面 {W}x{H}，Canny+轮廓找到 {len(kept)} 个候选框"
    if total:
        head += f"，布局库 {len(covered)}/{total} 个按钮被框住"
    print(head)
    for i, b in enumerate(kept[:30]):
        names = [n for n, bb in covered.items() if bb is b]
        tag = "/".join(names) if names else ""
        print(f"  #{i:2d} 格 {int(b['x']*cols/W)}-{int((b['x']+b['w'])*cols/W)}列 × {int(b['y']*rows/H)}-{int((b['y']+b['h'])*rows/H)}行  "
              f"像素 {b['x']},{b['y']} {b['w']}x{b['h']}  矩形度{b['rect_fill']} 顶点{b['verts']} {tag}")
    print()
    print(json.dumps(kept, ensure_ascii=False))


if __name__ == "__main__":
    main()
