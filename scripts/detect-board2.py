import sys, json, math
from PIL import Image, ImageDraw
import numpy as np

path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None
overlay = sys.argv[3] if len(sys.argv) > 3 else None

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.float32)
h, w = a.shape[:2]
gray = a.mean(axis=2)
gx = np.zeros_like(gray); gy = np.zeros_like(gray)
gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
mag = np.hypot(gx, gy)

# 只统计战场区域（去掉顶部信息条、底部卡片栏、左右 UI）
top, bottom = int(h * 0.18), int(h * 0.82)
left, right = int(w * 0.05), int(w * 0.95)
sub = slice(top, bottom), slice(left, right)
m = mag[sub]
ang = (np.degrees(np.arctan2(gy[sub], gx[sub])) + 180) % 180

# 方向直方图（按幅值加权），找两个主方向（等距投影通常相差 ~90°）
hist, edges = np.histogram(ang, bins=180, range=(0, 180), weights=m)
# 平滑
k = np.array([1, 2, 3, 2, 1], dtype=np.float32); k /= k.sum()
smooth = np.convolve(hist, k, mode='same')
top_idx = np.argsort(smooth)[::-1]
dirs = []
for i in top_idx:
    d = float(i)
    if all(min(abs(d - x), 180 - abs(d - x)) > 12 for x in dirs):
        dirs.append(d)
    if len(dirs) == 2:
        break
dirs.sort()

def project_peaks(theta_deg, min_gap=20, frac=0.25):
    th = math.radians(theta_deg)
    # 法线方向 n=(sin, -cos)：沿法线投影每条边缘像素
    xs, ys = np.nonzero(m > np.percentile(m, 99.0))
    if len(xs) == 0:
        return [], 0
    vals = xs * math.sin(th) + ys * (-math.cos(th))
    vals = np.round(vals).astype(int)
    lo, hi = vals.min(), vals.max()
    prof = np.zeros(hi - lo + 1)
    np.add.at(prof, vals - lo, 1)
    prof = np.convolve(prof, np.ones(3) / 3, mode='same')
    thr = prof.max() * frac
    peaks = []
    for i, v in enumerate(prof):
        if v < thr:
            continue
        if peaks and i - peaks[-1] < min_gap:
            if v > prof[peaks[-1]]:
                peaks[-1] = i
            continue
        peaks.append(i)
    offsets = [p + lo for p in peaks]
    if len(offsets) < 2:
        return offsets, 0
    d = np.diff(offsets)
    d = d[(d > 20) & (d < 200)]
    spacing = int(np.median(d)) if len(d) else 0
    return offsets, spacing

res = {'image': path, 'size': [w, h], 'region': {'top': top, 'bottom': bottom}, 'families': []}
for d in dirs:
    offs, sp = project_peaks(d)
    res['families'].append({'angle': round(d, 1), 'offsets': [int(x) for x in offs][:30], 'spacing': sp})

print(json.dumps(res, ensure_ascii=False))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if overlay:
    d = ImageDraw.Draw(img)
    # 把两个方向的线画出来（仅示意）
    for fam in res['families']:
        th = math.radians(fam['angle'])
        for off in fam['offsets'][:30]:
            # 线：x*sin(th) - y*cos(th) = off
            pts = []
            for x in range(0, w, 10):
                y = (x * math.sin(th) - off) / math.cos(th) if abs(math.cos(th)) > 1e-3 else None
                if y is not None and 0 <= y < h:
                    pts.append((x, y))
            if len(pts) > 1:
                d.line(pts, fill=(255, 0, 255), width=1)
    img.save(overlay)
