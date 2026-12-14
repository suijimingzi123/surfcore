#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""scene-glyphs.py —— 截图 → 带颜色的字符场，每格展开成 3x3（九宫格）画边界。

主人 2026-11-17 的要求：
  「一个 # 形容的变成九宫格的九个 # 去表达，用带颜色的字符去边界」
即：每个逻辑格拆 3x3 个子格，子格里画的是这一格的局部结构（边、角、平），
颜色由这一格的主色决定 —— 于是颜色标区域，字符画边界，信息量涨 9 倍。

两层信息：
  · 结构字符：空格 · - | / \ + = #      （按子格的梯度方向和亮度）
  · 颜色家族：橙红 X/x/@   蓝 o/O/~   绿 V/v   黄 Y/y   青 C/c   紫 M/m
             这些颜色字符专门出现在边界上，所以"边界是彩色的、内部是白的"。

用法：python scene-glyphs.py <图片> [逻辑列数=40] [子格=3] [输出txt]
"""
import sys

import cv2
import numpy as np

DIR_GLYPH = ["-", "/", "|", "\\", "-", "/", "|", "\\"]


def color_of(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    if mx < 45:
        return "K"
    if mx - mn < 30:
        return "N"
    if r >= g and r >= b:
        return "Y" if g > 140 else "R"
    if g >= r and g >= b:
        return "G"
    if b >= r and b >= g:
        return "C" if g > 120 else "B"
    return "N"


COLOR_GLYPH = {
    "R": ("x", "X", "@"),
    "B": ("o", "O", "~"),
    "G": ("v", "V", "V"),
    "Y": ("y", "Y", "Y"),
    "C": ("c", "C", "C"),
    "M": ("m", "M", "M"),
}


def main():
    path = sys.argv[1]
    cells = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    sub = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    out_path = sys.argv[4] if len(sys.argv) > 4 else None

    bgr = cv2.imread(path)
    H, W = bgr.shape[:2]
    rows = max(6, int(round(cells * H / float(W) / 1.9)))
    gw, gh = cells * sub, rows * sub          # 字符场尺寸

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    # 子格亮度 + 子格梯度（直接在字符场上算，等价于细粒度采样）
    g_small = cv2.resize(gray, (gw, gh), interpolation=cv2.INTER_AREA)
    gx = cv2.Sobel(g_small, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(g_small, cv2.CV_32F, 0, 1, ksize=3)
    mag = cv2.magnitude(gx, gy)
    ang = (np.degrees(np.arctan2(gy, gx)) + 180) % 180

    # 每个逻辑格的主色 + 平均亮度
    cell_rgb = cv2.resize(bgr, (cells, rows), interpolation=cv2.INTER_AREA)
    cell_lum = cv2.resize(gray, (cells, rows), interpolation=cv2.INTER_AREA)

    lines = []
    for cy in range(rows):
        for sy in range(sub):
            row = []
            for cx in range(cells):
                b, g, r = (int(v) for v in cell_rgb[cy, cx])
                col = color_of(r, g, b)
                cmean = float(cell_lum[cy, cx])
                for sx in range(sub):
                    yy, xx = cy * sub + sy, cx * sub + sx
                    m = float(mag[yy, xx])
                    v = float(g_small[yy, xx])
                    edge = m > 60 or abs(v - cmean) > 26
                    if col == "K":
                        row.append(" ")
                        continue
                    if col == "N" or not edge:
                        # 中性/内部：只画结构，不染色
                        if col == "K":
                            row.append(" ")
                        elif m < 40:
                            row.append("#" if v > 205 else ("=" if v > 150 else ("·" if v > 70 else " ")))
                        else:
                            bucket = int(((float(ang[yy, xx]) + 22.5) % 180) // 45) % 8
                            row.append(DIR_GLYPH[bucket] if m > 110 else "+")
                        continue
                    # 有色 + 在边界上：用该颜色的字符画边界
                    sets = COLOR_GLYPH.get(col)
                    if not sets:
                        bucket = int(((float(ang[yy, xx]) + 22.5) % 180) // 45) % 8
                        row.append(DIR_GLYPH[bucket])
                        continue
                    weak, strong, top = sets
                    row.append(top if m > 420 else (strong if m > 200 else weak))
            lines.append("".join(row))

    head = (f"画面 {W}x{H}，逻辑格 {cells}x{rows}，字符场 {gw}x{gh}（每格 {sub}x{sub} 字）\n"
            "结构：空格 · - | / \\ + = #    颜色：X=橙红 o=蓝 V=绿 Y=黄 C=青 M=紫（只在边界上出现）")
    text = "\n".join([head, ""] + lines)
    print(text)
    print(f"\n[约 {len(text)} 字符]")
    if out_path:
        open(out_path, "w", encoding="utf-8").write(text)


if __name__ == "__main__":
    main()
