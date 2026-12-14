import sys
import numpy as np
import cv2

path = sys.argv[1]
img = cv2.imread(path)
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (13, 13))
bh = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, kernel)
_, mask = cv2.threshold(bh, 12, 255, cv2.THRESH_BINARY)

segs = cv2.HoughLinesP(mask, 1, np.pi/180, threshold=40, minLineLength=50, maxLineGap=10)
segs = segs[:, 0, :].astype(np.float64) if segs.ndim == 3 else segs.astype(np.float64)
x1, y1, x2, y2 = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
dx = x2-x1; dy = y2-y1
length = np.hypot(dx, dy)
ang = np.mod(np.degrees(np.arctan2(dy, dx)), 180.0)
afold = np.where(ang > 90, 180-ang, ang)
mx = (x1+x2)/2; my = (y1+y2)/2

rx0, rx1, ry0, ry1 = 400, 950, 220, 460
inroi = (mx > rx0) & (mx < rx1) & (my > ry0) & (my < ry1)

# 列出所有在 ROI 内的线段，按角度分类，方便看哪条是"额外斜线"
print('=== all segments in ROI, sorted by |slope from horizontal| ===')
sel = inroi
idx = np.nonzero(sel)[0]
order = np.argsort([abs(dy[i]/dx[i]) if abs(dx[i])>1e-3 else 999 for i in idx])
for k in order:
    i = idx[k]
    print(f'  ang={ang[i]:6.1f} afold={afold[i]:5.1f} len={length[i]:4.0f} mid=({mx[i]:4.0f},{my[i]:4.0f})  ({x1[i]:.0f},{y1[i]:.0f})->({x2[i]:.0f},{y2[i]:.0f})')
