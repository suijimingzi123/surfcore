import sys, json
import numpy as np
from PIL import Image

img = sys.argv[1]
a = np.asarray(Image.open(img).convert('RGB')).astype(np.int16)
h, w, _ = a.shape
mx = a.max(axis=2)
mn = a.min(axis=2)

# 底部对话带（y 60%~96%，x 5%~95%）
y0, y1 = int(h*0.60), int(h*0.96)
x0, x1 = int(w*0.05), int(w*0.95)
band_mn = mn[y0:y1, x0:x1]
band_mx = mx[y0:y1, x0:x1]
bright_frac = float((band_mn > 160).mean())
dark_frac = float((band_mx < 45).mean())
mid_frac = float((band_mn > 110).mean())

# 上 1/3 和中 1/3 的亮像素（对比）
top_bright = float((mn[int(h*0.02):int(h*0.33), x0:x1] > 160).mean())
mid_bright = float((mn[int(h*0.33):int(h*0.60), x0:x1] > 160).mean())

print(json.dumps({
    'bottom_bright160': round(bright_frac, 4),
    'bottom_dark45': round(dark_frac, 4),
    'bottom_mid110': round(mid_frac, 4),
    'top_bright': round(top_bright, 4),
    'mid_bright': round(mid_bright, 4),
}))
