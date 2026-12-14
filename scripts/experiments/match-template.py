import sys, json
from PIL import Image, ImageDraw
import numpy as np

img_path, tpl_path = sys.argv[1], sys.argv[2]
thresh = float(sys.argv[3]) if len(sys.argv) > 3 else 0.8
out_json = sys.argv[4] if len(sys.argv) > 4 else None
overlay = sys.argv[5] if len(sys.argv) > 5 else None

# MAA 模板按 1280x720 设计，截图统一放大到该尺寸再匹配
BASE_W, BASE_H = 1280, 720

img0 = Image.open(img_path).convert('L')
scale = BASE_H / img0.height
img = img0.resize((int(round(img0.width * scale)), BASE_H), Image.LANCZOS)
tpl = Image.open(tpl_path).convert('L')

if tpl.width >= img.width or tpl.height >= img.height:
    print(json.dumps({'error': 'template too big'}, ensure_ascii=False)); sys.exit(1)

I = np.asarray(img).astype(np.float32) / 255.0
T = np.asarray(tpl).astype(np.float32) / 255.0

# 零均值归一化互相关（用 FFT 计算）
th, tw = T.shape
ih, iw = I.shape
Tz = T - T.mean()
Tz_norm = np.sqrt((Tz ** 2).sum())

# 局部均值/方差积分图
def box_sum(a, h, w):
    S = np.zeros((a.shape[0] + 1, a.shape[1] + 1), dtype=np.float64)
    S[1:, 1:] = np.cumsum(np.cumsum(a, axis=0), axis=1)
    return S[h:, w:] - S[:-h, w:] - S[h:, :-w] + S[:-h, :-w]

ones = np.ones_like(I)
S1 = box_sum(I, th, tw)
S2 = box_sum(I * I, th, tw)
area = th * tw
mean_I = S1 / area
var_I = S2 / area - mean_I ** 2
var_I[var_I < 1e-6] = 1e-6

# 互相关：convolve via FFT
from numpy.fft import rfft2, irfft2
F = rfft2(I)
Tp = np.zeros_like(I)
Tp[:th, :tw] = Tz[::-1, ::-1]
FT = rfft2(Tp)
corr = irfft2(F * FT, s=I.shape)
corr = corr[th - 1:, tw - 1:]

ncc = corr / (np.sqrt(area) * np.sqrt(var_I) * Tz_norm)

# 峰值
best = np.unravel_index(np.argmax(ncc), ncc.shape)
score = float(ncc[best])
cy = best[0] + th // 2
cx = best[1] + tw // 2
# 转回原图坐标
x = int(round(cx / scale)); y = int(round(cy / scale))

res = {'image': img_path, 'template': tpl_path, 'score': round(score, 3),
       'threshold': thresh, 'found': score >= thresh, 'x': x, 'y': y,
       'tpl': [tw, th], 'scale': round(scale, 3)}
print(json.dumps(res, ensure_ascii=False))
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if overlay:
    im = Image.open(img_path).convert('RGB')
    d = ImageDraw.Draw(im)
    d.rectangle([x - tw // 2 / scale, y - th // 2 / scale, x + tw // 2 / scale, y + th // 2 / scale], outline=(255, 0, 255), width=2)
    im.save(overlay)
