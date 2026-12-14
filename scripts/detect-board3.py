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

# 战场区域（避开顶部信息条与底部卡片栏）
top, bottom = int(h * 0.20), int(h * 0.80)
left, right = int(w * 0.06), int(w * 0.94)
region = gray[top:bottom, left:right]
rh, rw = region.shape

# 边缘
gx = np.zeros_like(region); gy = np.zeros_like(region)
gx[:, 1:-1] = region[:, 2:] - region[:, :-2]
gy[1:-1, :] = region[2:, :] - region[:-2, :]
ex = np.abs(gx); ey = np.abs(gy)

col_prof = ex.sum(axis=0)   # 竖线的证据
row_prof = ey.sum(axis=1)   # 横线的证据

def fit_lattice(prof, s_min=28, s_max=80, min_count=4):
    best = None
    n = len(prof)
    for s in range(s_min, s_max + 1):
        for o in range(0, s):
            idx = np.arange(o, n, s).astype(int)
            if len(idx) < min_count:
                continue
            score = prof[idx].mean()
            if best is None or score > best[0]:
                best = (score, s, o, idx)
    return best

def refine(prof, s, o, n):
    # 每条线在 ±3px 内微调
    lines = []
    for k in range(0, (n - o) // s + 1):
        base = o + k * s
        lo, hi = max(0, base - 3), min(n, base + 4)
        if hi <= lo:
            continue
        j = lo + int(np.argmax(prof[lo:hi]))
        lines.append(int(j))
    return lines

best_x = fit_lattice(col_prof)
best_y = fit_lattice(row_prof)
sx, ox = best_x[1], best_x[2]
sy, oy = best_y[1], best_y[2]
xs = refine(col_prof, sx, ox, rw)
ys = refine(row_prof, sy, oy, rh)

# 偏移回整图坐标
xs_img = [x + left for x in xs]
ys_img = [y + top for y in ys]

# 每个格子取中心颜色/亮度，粗略判断类型
cells = []
for i in range(len(ys_img) - 1):
    for j in range(len(xs_img) - 1):
        cx = (xs_img[j] + xs_img[j + 1]) // 2
        cy = (ys_img[i] + ys_img[i + 1]) // 2
        if not (0 <= cx < w and 0 <= cy < h):
            continue
        patch = a[max(0, cy - 6):cy + 7, max(0, cx - 6):cx + 7]
        if patch.size == 0:
            continue
        mean = patch.reshape(-1, 3).mean(axis=0)
        bright = float(mean.mean())
        cells.append({'gx': j, 'gy': i, 'x': int(cx), 'y': int(cy),
                      'rgb': [round(float(v)) for v in mean],
                      'bright': round(bright)})

res = {
    'image': path, 'size': [w, h],
    'region': {'top': top, 'bottom': bottom, 'left': left, 'right': right},
    'cell_w': sx, 'cell_h': sy,
    'xs': xs_img, 'ys': ys_img,
    'cols': max(0, len(xs_img) - 1), 'rows': max(0, len(ys_img) - 1),
    'cells': cells,
}
print(json.dumps({k: v for k, v in res.items() if k != 'cells'}, ensure_ascii=False))
print('cells:', len(cells))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if overlay:
    d = ImageDraw.Draw(img)
    for x in xs_img:
        d.line([(x, ys_img[0] if ys_img else top), (x, ys_img[-1] if ys_img else bottom)], fill=(255, 0, 255), width=1)
    for y in ys_img:
        d.line([(xs_img[0] if xs_img else left, y), (xs_img[-1] if xs_img else right, y)], fill=(255, 0, 255), width=1)
    for c in cells:
        color = (0, 255, 0) if c['bright'] > 70 else (0, 128, 255)
        d.ellipse([c['x'] - 2, c['y'] - 2, c['x'] + 2, c['y'] + 2], fill=color)
    img.save(overlay)
