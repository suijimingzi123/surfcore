import sys, json
from PIL import Image, ImageDraw
import numpy as np

path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None
overlay = sys.argv[3] if len(sys.argv) > 3 else None

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.float32)
h, w = a.shape[:2]
gray = a.mean(axis=2)

top, bottom = int(h * 0.18), int(h * 0.80)
left, right = int(w * 0.05), int(w * 0.95)
region = gray[top:bottom, left:right]
rh, rw = region.shape

gx = np.zeros_like(region); gy = np.zeros_like(region)
gx[:, 1:-1] = region[:, 2:] - region[:, :-2]
gy[1:-1, :] = region[2:, :] - region[:-2, :]
col_prof = np.abs(gx).sum(axis=0)
row_prof = np.abs(gy).sum(axis=1)

def fit(prof, s_min=30, s_max=75, min_count=4):
    best = None
    n = len(prof)
    for s in range(s_min, s_max + 1):
        for o in range(0, s):
            idx = np.arange(o, n, s).astype(int)
            if len(idx) < min_count:
                continue
            # 取线上能量均值 × 覆盖密度
            score = prof[idx].mean() * (len(idx) / (n / s))
            if best is None or score > best[0]:
                best = (score, s, o)
    return best

bx = fit(col_prof)
by = fit(row_prof)
sx, ox = bx[1], bx[2]
sy, oy = by[1], by[2]

xs = [left + ox + k * sx for k in range(0, (rw - ox) // sx + 1)]
ys = [top + oy + k * sy for k in range(0, (rh - oy) // sy + 1)]

cells = []
for i in range(len(ys) - 1):
    for j in range(len(xs) - 1):
        cx = (xs[j] + xs[j + 1]) // 2
        cy = (ys[i] + ys[i + 1]) // 2
        if not (0 <= cx < w and 0 <= cy < h):
            continue
        patch = a[max(0, cy - 8):cy + 9, max(0, cx - 8):cx + 9].reshape(-1, 3)
        if patch.size == 0:
            continue
        mean = patch.mean(axis=0)
        bright = float(mean.mean())
        r, g, b = [float(v) for v in mean]
        if bright < 55:
            t = 'void'
        elif b > r + 12 and bright > 70:
            t = 'high'
        else:
            t = 'ground'
        cells.append({'gx': j, 'gy': i, 'x': int(cx), 'y': int(cy), 'type': t,
                      'bright': round(bright), 'rgb': [round(r), round(g), round(b)]})

res = {'image': path, 'size': [w, h], 'cell_w': sx, 'cell_h': sy,
       'xs': [int(x) for x in xs], 'ys': [int(y) for y in ys],
       'cols': max(0, len(xs) - 1), 'rows': max(0, len(ys) - 1), 'cells': cells}
print(json.dumps({k: v for k, v in res.items() if k != 'cells'}, ensure_ascii=False))

# 文字棋盘
sym = {'ground': '.', 'high': '#', 'void': ' '}
rows = res['rows']; cols = res['cols']
grid = [['?' for _ in range(cols)] for _ in range(rows)]
for c in cells:
    if 0 <= c['gy'] < rows and 0 <= c['gx'] < cols:
        grid[c['gy']][c['gx']] = sym.get(c['type'], '?')
print('\n'.join(''.join(r) for r in grid))

if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if overlay:
    d = ImageDraw.Draw(img)
    for x in xs:
        d.line([(x, ys[0]), (x, ys[-1])], fill=(255, 0, 255), width=1)
    for y in ys:
        d.line([(xs[0], y), (xs[-1], y)], fill=(255, 0, 255), width=1)
    colors = {'ground': (0, 255, 0), 'high': (0, 160, 255), 'void': (120, 120, 120)}
    for c in cells:
        d.rectangle([c['x'] - 4, c['y'] - 4, c['x'] + 4, c['y'] + 4], fill=colors.get(c['type'], (255, 255, 0)))
    img.save(overlay)
