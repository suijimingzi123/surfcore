import sys, json
import numpy as np
from PIL import Image

# find-deploy-diamond.py —— 放干员后找「选朝向菱形」的中心
# 用法: python find-deploy-diamond.py <image> <x0> <y0> <x1> <y1>
# 输出: {"ok":true,"cx":..,"cy":..,"area":..,"bbox":[..]} 或 {"ok":false,"n":..}

path = sys.argv[1]
x0, y0, x1, y1 = (int(v) for v in sys.argv[2:6])

im = Image.open(path).convert('RGB')
W, H = im.size
x0 = max(0, x0); y0 = max(0, y0); x1 = min(W, x1); y1 = min(H, y1)
if x1 <= x0 or y1 <= y0:
    print(json.dumps({'ok': False, 'n': 0}))
    sys.exit(0)
a = np.asarray(im).astype(np.int16)
sub = a[y0:y1, x0:x1]
white = (sub[:, :, 0] > 190) & (sub[:, :, 1] > 190) & (sub[:, :, 2] > 190)
ys, xs = np.nonzero(white)
if len(xs) < 40:
    print(json.dumps({'ok': False, 'n': int(len(xs))}))
    sys.exit(0)

pts = set(zip(xs.tolist(), ys.tolist()))
boxes = []
while pts:
    px, py = pts.pop()
    stack = [(px, py)]
    minx = maxx = px; miny = maxy = py; area = 0
    while stack:
        cx, cy = stack.pop(); area += 1
        minx = min(minx, cx); maxx = max(maxx, cx); miny = min(miny, cy); maxy = max(maxy, cy)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                p = (cx + dx, cy + dy)
                if p in pts:
                    pts.discard(p); stack.append(p)
    if area >= 40:
        boxes.append((minx, miny, maxx, maxy, area))
if not boxes:
    print(json.dumps({'ok': False, 'n': int(len(xs))}))
    sys.exit(0)
boxes.sort(key=lambda b: -b[4])
bx0, by0, bx1, by1, area = boxes[0]
print(json.dumps({
    'ok': True,
    'cx': int(x0 + (bx0 + bx1) // 2),
    'cy': int(y0 + (by0 + by1) // 2),
    'area': int(area),
    'bbox': [int(x0 + bx0), int(y0 + by0), int(x0 + bx1), int(y0 + by1)],
}))
