import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
import sys, json
from PIL import Image
import numpy as np

path = sys.argv[1]
cx = int(sys.argv[2]); cy = int(sys.argv[3])
r = int(sys.argv[4]) if len(sys.argv) > 4 else 60

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.int16)
h, w = a.shape[:2]
x0, x1 = max(0, cx - r), min(w, cx + r)
y0, y1 = max(0, cy - r), min(h, cy + r)
crop = a[y0:y1, x0:x1]
R, G, B = crop[:, :, 0], crop[:, :, 1], crop[:, :, 2]

green = (G >= 80) & ((G - R) >= 25) & ((G - B) >= 15)
red = (R > 80) & (R - G > 20) & (R - B > 8)

# 2026-11-19：加色相闸门（可放置格是青绿 hue 65~75；草地是黄绿 hue 35~55）
add_syspath('pycv')
try:
    import cv2
    hsv = cv2.cvtColor(crop.astype(np.uint8), cv2.COLOR_RGB2HSV)
    H = hsv[:, :, 0]
    green = green & (H >= 48) & (H <= 100)
except Exception:
    pass

g = int(green.sum()); rd = int(red.sum())
total = crop.shape[0] * crop.shape[1]
label = 'none'
if g > total * 0.02 and g > rd * 1.2:
    label = 'green'
elif rd > total * 0.02 and rd > g * 1.2:
    label = 'red'

print(json.dumps({'label': label, 'green': g, 'red': rd, 'total': total,
                  'ratio': round(max(g, rd) / total, 4)}, ensure_ascii=False))
