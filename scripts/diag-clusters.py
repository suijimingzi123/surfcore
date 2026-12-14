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
XC = 620.0

# 跟 grid-homography.py 一样，按 y at x=620 聚类近水平线段
hsel = (afold < 25) & inroi
hidx = np.nonzero(hsel)[0]
keys = []
for i in hidx:
    m = dy[i]/dx[i] if abs(dx[i]) > 1e-3 else 0.0
    keys.append(y1[i] + m*(XC - x1[i]))
keys = np.array(keys)

def cluster_1d(vals, idx):
    order = np.argsort(vals)
    cl = []
    for i in order:
        if cl and abs(vals[i] - cl[-1]['last']) <= 16:
            cl[-1]['idx'].append(i); cl[-1]['last'] = vals[i]
        else:
            cl.append({'idx': [i], 'last': vals[i]})
    return cl

print('=== 近水平线段按 y@x=620 聚类（gap=16）===')
for c in cluster_1d(keys, hidx):
    members = [hidx[k] for k in c['idx']]
    members.sort(key=lambda i: mx[i])
    cy = float(np.mean([keys[k] for k in c['idx']]))
    print(f'--- 簇 y@620≈{cy:.0f} ({len(members)} 段) ---')
    for i in members:
        print(f'    x={mx[i]:4.0f} y={my[i]:4.0f} len={length[i]:3.0f} ang={ang[i]:5.1f}  ({x1[i]:.0f},{y1[i]:.0f})->({x2[i]:.0f},{y2[i]:.0f})')
