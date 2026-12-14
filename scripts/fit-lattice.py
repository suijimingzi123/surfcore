import sys, json, itertools
from PIL import Image, ImageDraw
import numpy as np

path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None
overlay = sys.argv[3] if len(sys.argv) > 3 else None
ax0 = int(sys.argv[4]); ay0 = int(sys.argv[5])  # 粗略原点（图内坐标）

img = Image.open(path).convert('RGB')
a = np.asarray(img).astype(np.float32)
gray = a.mean(axis=2)
h, w = gray.shape

gx = np.zeros_like(gray); gy = np.zeros_like(gray)
gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
mag = np.hypot(gx, gy)

def score(origin, v1, v2, i_range=range(-1, 12), j_range=range(-1, 7)):
    ox, oy = origin
    total = 0.0; n = 0
    for i in i_range:
        for j in j_range:
            cx = ox + i * v1[0] + j * v2[0]
            cy = oy + i * v1[1] + j * v2[1]
            # 在格点附近取梯度能量（角点处最强）
            x0 = int(round(cx)); y0 = int(round(cy))
            if 2 <= x0 < w - 2 and 2 <= y0 < h - 2:
                patch = mag[y0 - 2:y0 + 3, x0 - 2:x0 + 3]
                total += float(patch.max())
                n += 1
    return total / max(1, n)

best = None
for dx in range(56, 72, 2):
    for dy in range(44, 62, 2):
        for shx in range(-6, 4, 2):
            for shy in range(-4, 5, 2):
                for ox in range(ax0 - 6, ax0 + 7, 3):
                    for oy in range(ay0 - 6, ay0 + 7, 3):
                        v1 = (dx, shy)
                        v2 = (shx, dy)
                        s = score((ox, oy), v1, v2)
                        if best is None or s > best[0]:
                            best = (s, (ox, oy), v1, v2)
s, origin, v1, v2 = best
res = {'score': round(s, 2), 'origin': origin, 'v1': v1, 'v2': v2}
print(json.dumps(res, ensure_ascii=False))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if overlay:
    d = ImageDraw.Draw(img)
    ox, oy = origin
    for i in range(-1, 12):
        for j in range(-1, 7):
            cx = ox + i * v1[0] + j * v2[0]
            cy = oy + i * v1[1] + j * v2[1]
            if 0 <= cx < w and 0 <= cy < h:
                d.ellipse([cx - 2, cy - 2, cx + 2, cy + 2], fill=(255, 0, 255))
    img.save(overlay)
