import sys, json
from PIL import Image
import numpy as np

path = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else None

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.float32)
h, w = a.shape[:2]
gray = a.mean(axis=2)

# Sobel 近似（numpy 版）
gx = np.zeros_like(gray); gy = np.zeros_like(gray)
gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
mag = np.hypot(gx, gy)

# 棋盘区域大致在画面中间：先裁掉顶部信息条和底部卡片栏
top = int(h * 0.20); bottom = int(h * 0.80)
left = int(w * 0.08); right = int(w * 0.92)
band = mag[top:bottom, left:right]

col_energy = band.sum(axis=0)
row_energy = band.sum(axis=1)

def peaks(profile, min_gap=15, frac=0.35):
    th = profile.max() * frac
    idx = [i for i, v in enumerate(profile) if v >= th]
    picked = []
    for i in idx:
        if not picked or i - picked[-1] >= min_gap:
            picked.append(i)
    return picked

col_peaks = peaks(col_energy)
row_peaks = peaks(row_energy)

def spacing(ps):
    if len(ps) < 2: return 0
    d = np.diff(ps)
    d = d[(d > 10) & (d < 200)]
    return int(np.median(d)) if len(d) else 0

cw = spacing(col_peaks)
ch = spacing(row_peaks)

result = {
    'image': path, 'size': [w, h],
    'region': {'top': top, 'bottom': bottom, 'left': left, 'right': right},
    'col_peaks': [int(x + left) for x in col_peaks][:40],
    'row_peaks': [int(y + top) for y in row_peaks][:40],
    'cell_w': cw, 'cell_h': ch,
}
print(json.dumps(result, ensure_ascii=False))
if out:
    json.dump(result, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
