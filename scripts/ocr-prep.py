#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""ocr-prep.py — 给 OCR 用的裁剪+放大（PIL，约 0.3 秒；比 powershell 调 System.Drawing 快 5 倍）。

用法：python ocr-prep.py <in> <out> <x> <y> <w> <h> <scale>
"""
import sys

from PIL import Image


def main():
    src, dst = sys.argv[1], sys.argv[2]
    x, y, w, h = (int(v) for v in sys.argv[3:7])
    scale = float(sys.argv[7]) if len(sys.argv) > 7 else 1.0

    im = Image.open(src).convert('RGB')
    x = max(0, min(im.width - 1, x))
    y = max(0, min(im.height - 1, y))
    w = max(1, min(im.width - x, w))
    h = max(1, min(im.height - y, h))
    crop = im.crop((x, y, x + w, y + h))
    if scale != 1.0:
        crop = crop.resize((max(1, int(crop.width * scale)), max(1, int(crop.height * scale))), Image.LANCZOS)
    crop.save(dst)
    print('OK %d %d %d %d %s' % (crop.width, crop.height, x, y, scale))


if __name__ == '__main__':
    main()
