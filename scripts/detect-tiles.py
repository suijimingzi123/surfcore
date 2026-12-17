import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
import sys, json, statistics
from PIL import Image, ImageDraw
import numpy as np

path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None
overlay = sys.argv[3] if len(sys.argv) > 3 else None

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.int16)
R, G, B = a[:, :, 0], a[:, :, 1], a[:, :, 2]

# 绿格判据（三次迭代调出来的）：
#  ① 2026-11-18：暂停时整屏压暗，原来 G>100/G-R>25 把绿格整片筛掉 → 降到 G>70 一档；
#  ② 2026-11-19：加**色相闸门 H 55~100**（关键）——可放置格高亮是青绿 hue≈65~75，
#     地图草地/植被是黄绿 hue≈35~55，光靠 RGB 分不开 → 主人踩的「假绿」就是草地；
#  ③ 2026-11-19 傍晚：0-1 演习（暂停+深色地板）里绿格只有 G≈52 / G-R≈30 / G-B≈20，
#     G>70 会全灭；色相已经能分开草地，亮度门槛就放心降到 G>45。
import sys as _sys
add_syspath('pycv')
import cv2 as _cv2  # noqa: E402

hsv = _cv2.cvtColor(a.astype(np.uint8), _cv2.COLOR_RGB2HSV)
H = hsv[:, :, 0]
green = (G >= 80) & ((G - R) >= 25) & ((G - B) >= 15) & (H >= 48) & (H <= 100)

def erode(mask, iters=6):
    m = mask.copy()
    for _ in range(iters):
        s = m.copy()
        s[1:, :] &= m[:-1, :]; s[:-1, :] &= m[1:, :]
        s[:, 1:] &= m[:, :-1]; s[:, :-1] &= m[:, 1:]
        m = s
    return m

def components(mask, min_area=20):
    ys, xs = np.nonzero(mask)
    coords = set(zip(ys.tolist(), xs.tolist()))
    boxes = []
    while coords:
        y0, x0 = coords.pop()
        stack = [(y0, x0)]
        miny = maxy = y0; minx = maxx = x0; area = 0
        while stack:
            y, x = stack.pop()
            area += 1
            miny = min(miny, y); maxy = max(maxy, y)
            minx = min(minx, x); maxx = max(maxx, x)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    p = (y + dy, x + dx)
                    if p in coords:
                        coords.discard(p); stack.append(p)
        if area >= min_area:
            boxes.append((minx, miny, maxx, maxy, area))
        if len(boxes) > 400:
            break
    return boxes

seed = erode(green, 6)
boxes = components(seed, 20)
rawAll = [{'x': (b[0] + b[2]) // 2, 'y': (b[1] + b[3]) // 2, 'w': b[2] - b[0], 'h': b[3] - b[1], 'area': b[4]} for b in boxes]

# 2026-11-19 修：腐蚀后还会剩一堆面积 20~100 的碎渣（格子线的残片），
# 它们会把「单格尺寸」的中位数拖到 11x13（真实 ~65x72）→ 合并块被切成一堆碎片。
# 先按面积滤掉碎渣：只留面积 >= max(120, 4% 最大块) 的块。
max_area = max([b['area'] for b in rawAll], default=0)
keep_min = max(120, 0.04 * max_area)
raw = [b for b in rawAll if b['area'] >= keep_min]
if not raw:
    raw = rawAll

# 2026-11-18 修：选干员后战场是透视的（越靠下格子越大）。
# 原来用全局中位数去切合并块 -> 上下两端算歪 -> 有些位置放不上去。
# 2026-11-19 修：`seed = erode(green, 6)` 会把每块每边啃掉 6px，所以量出来的 w/h
# 都比真实格子小 12px → 估尺寸时把 PAD 加回去。
import numpy as _np
ERODE_ITERS = 6
PAD = ERODE_ITERS * 2   # 每边 6px，两边 12px

# 估单格尺寸：优先用「方一点」的块（横竖比例 0.55~1.8）。
# 合并块（128x66，比例 1.94）和被切掉一半的块（31x63，比例 0.49）都排除。
squareish = [b for b in raw if 0.55 <= (b['w'] / max(1, b['h'])) <= 1.8]
basis = squareish if squareish else raw
if basis:
    tw = int(statistics.median([b['w'] for b in basis])) + PAD
    th = int(statistics.median([b['h'] for b in basis])) + PAD
else:
    tw, th = 68, 62
tw = max(30, min(90, tw)); th = max(28, min(84, th))

singles = [b for b in basis if b['w'] < 85 and b['h'] < 85]
if len(singles) >= 4:
    ys = _np.array([b['y'] for b in singles], float)
    hs = _np.array([b['h'] + PAD for b in singles], float)
    ws = _np.array([b['w'] + PAD for b in singles], float)
    A = _np.vstack([ys, _np.ones_like(ys)]).T
    ah, bh_ = _np.linalg.lstsq(A, hs, rcond=None)[0]
    aw, bw_ = _np.linalg.lstsq(A, ws, rcond=None)[0]
else:
    ah, bh_, aw, bw_ = 0.0, float(th), 0.0, float(tw)

def local_size(y):
    w = aw * y + bw_
    h = ah * y + bh_
    return max(20.0, min(95.0, w)), max(20.0, min(90.0, h))

tiles = []
for b in raw:
    lw, lh = local_size(b['y'])
    nx = max(1, round(b['w'] / lw)); ny = max(1, round(b['h'] / lh))
    for i in range(nx):
        for k in range(ny):
            cx = int(b['x'] - b['w'] / 2 + (i + 0.5) * b['w'] / nx)
            cy = int(b['y'] - b['h'] / 2 + (k + 0.5) * b['h'] / ny)
            tiles.append({'x': cx, 'y': cy, 'w': int(lw), 'h': int(lh)})

dedup = []
for t in sorted(tiles, key=lambda t: (round(t['y'] / 25), t['x'])):
    if not any(abs(t['x'] - d['x']) < t['w'] * 0.6 and abs(t['y'] - d['y']) < t['h'] * 0.6 for d in dedup):
        dedup.append(t)
tiles = sorted(dedup, key=lambda t: (round(t['y'] / 25), t['x']))

res = {'image': path, 'size': [img.width, img.height], 'tile_w': tw, 'tile_h': th,
       'count': len(tiles), 'tiles': tiles, 'green_pixels': int(green.sum())}
print(json.dumps({'count': len(tiles), 'tile': [tw, th], 'first': tiles[:5]}, ensure_ascii=False))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if overlay:
    d = ImageDraw.Draw(img)
    for t in tiles:
        d.rectangle([t['x'] - t['w'] // 2, t['y'] - t['h'] // 2, t['x'] + t['w'] // 2, t['y'] + t['h'] // 2], outline=(255, 0, 255), width=2)
    img.save(overlay)
