import sys, json
from PIL import Image, ImageDraw
import numpy as np

path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None
overlay = sys.argv[3] if len(sys.argv) > 3 else None

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.int16)
R, G, B = a[:, :, 0], a[:, :, 1], a[:, :, 2]

# READY 条：亮黄绿
mask = (G > 175) & (R > 120) & (B < 130) & (G - B > 70) & (R - B > 40)

def components(mask, min_area=60):
    ys, xs = np.nonzero(mask)
    coords = set(zip(ys.tolist(), xs.tolist()))
    out = []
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
            out.append((minx, miny, maxx, maxy, area))
        if len(out) > 100:
            break
    return out

bars = []
for (minx, miny, maxx, maxy, area) in components(mask):
    w = maxx - minx + 1; h = maxy - miny + 1
    if 18 <= w <= 90 and 4 <= h <= 30 and area / float(w * h) > 0.35:
        bars.append({'x': (minx + maxx) // 2, 'y': (miny + maxy) // 2, 'w': w, 'h': h})

# 上面必须有红色爆发图标，否则只是绿色色块误报
red = (R > 110) & (R - G > 45) & (R - B > 45)
skills = []
for b in bars:
    x0 = max(0, b['x'] - 45); x1 = min(a.shape[1], b['x'] + 45)
    y0 = max(0, b['y'] - 75); y1 = max(0, b['y'] - 12)
    red_core = int(red[y0:y1, x0:x1].sum())
    if red_core >= 150:
        skills.append({'x': b['x'], 'y': max(0, b['y'] - 35), 'bar': b, 'red_core': red_core})
res = {'image': path, 'count': len(skills), 'skills': skills}
print(json.dumps({'count': len(skills), 'skills': skills[:4]}, ensure_ascii=False))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if overlay:
    d = ImageDraw.Draw(img)
    for s in skills:
        d.ellipse([s['x'] - 40, s['y'] - 40, s['x'] + 40, s['y'] + 40], outline=(255, 0, 255), width=2)
        d.text((s['x'] - 10, s['y'] - 10), 'SKILL', fill=(255, 255, 0))
    img.save(overlay)
