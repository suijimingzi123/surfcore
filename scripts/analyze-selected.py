import sys
import numpy as np
import cv2

path = sys.argv[1]
img = cv2.imread(path)
h, w = img.shape[:2]
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
bgr = img.astype(np.int16)
B, G, R = bgr[:, :, 0], bgr[:, :, 1], bgr[:, :, 2]

# 1) green deployable mask (relaxed) — green density ASCII
green = ((G > 65) & (G - R > 12) & (G - B > 12)).astype(np.uint8)
x0, x1, y0, y1 = 380, 950, 200, 480
sub = (green > 0).astype(np.float32)[y0:y1, x0:x1]
cols, rows = 114, 40
bw, bh_ = sub.shape[1]/cols, sub.shape[0]/rows
print(f'=== green density x[{x0}-{x1}] y[{y0}-{y1}] ===')
for r in range(rows):
    line = ''
    for c in range(cols):
        d = sub[int(r*bh_):int((r+1)*bh_), int(c*bw):int((c+1)*bw)].mean()
        line += ' ' if d < 0.05 else ('.' if d < 0.2 else (':' if d < 0.4 else ('o' if d < 0.6 else ('O' if d < 0.8 else '#'))))
    print(f'{y0+int(r*bh_):3d} {line}')

# 2) line detection
kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (13, 13))
bh = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, kernel)
_, mask = cv2.threshold(bh, 12, 255, cv2.THRESH_BINARY)
segs = cv2.HoughLinesP(mask, 1, np.pi/180, threshold=40, minLineLength=50, maxLineGap=10)
segs = segs[:, 0, :].astype(np.float64) if segs.ndim == 3 else segs.astype(np.float64)
x1, y1, x2, y2 = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
dx = x2 - x1; dy = y2 - y1
length = np.hypot(dx, dy)
ang = np.mod(np.degrees(np.arctan2(dy, dx)), 180.0)
mx = (x1 + x2) / 2; my = (y1 + y2) / 2

print()
print('=== angle histogram (deployable region x400-950 y220-460) ===')
inroi = (mx > 400) & (mx < 950) & (my > 220) & (my < 460)
for lo in range(0, 180, 10):
    cnt = int(((ang >= lo) & (ang < lo+10) & inroi).sum())
    if cnt:
        print(f'  {lo:3d}-{lo+10:3d}  {cnt}')

# 3) near-horizontal family: fit each row's slope, check slant
print()
print('=== near-horizontal segments (ang<12 or >168) in ROI ===')
hsel = inroi & ((ang < 12) | (ang > 168))
hidx = np.nonzero(hsel)[0]
for i in sorted(hidx, key=lambda k: my[k]):
    print(f'  y={my[i]:5.0f} x={mx[i]:5.0f} len={length[i]:4.0f} ang={ang[i]:5.1f}')
