import sys
import numpy as np
import cv2

path = sys.argv[1]
img = cv2.imread(path)
h, w = img.shape[:2]
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (13, 13))
bh = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, kernel)
_, mask = cv2.threshold(bh, 12, 255, cv2.THRESH_BINARY)

segs = cv2.HoughLinesP(mask, 1, np.pi/180, threshold=40, minLineLength=50, maxLineGap=10)
segs = segs[:, 0, :].astype(np.float64) if segs.ndim == 3 else segs.astype(np.float64)
x1, y1, x2, y2 = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
dx = x2 - x1; dy = y2 - y1
length = np.hypot(dx, dy)
ang = np.mod(np.degrees(np.arctan2(dy, dx)), 180.0)
afold = np.where(ang > 90, 180 - ang, ang)
mx = (x1 + x2) / 2; my = (y1 + y2) / 2

rx0, rx1, ry0, ry1 = 400, 950, 220, 460
inroi = (mx > rx0) & (mx < rx1) & (my > ry0) & (my < ry1)

def line_abc(p1, p2):
    a = p1[1] - p2[1]; b = p2[0] - p1[0]; c = p1[0]*p2[1] - p2[0]*p1[1]
    n = np.hypot(a, b) or 1.0
    return a/n, b/n, c/n

def fit_vp(lines_abc):
    A = np.array([[a, b] for a, b, c in lines_abc])
    rhs = np.array([-c for a, b, c in lines_abc])
    sol, *_ = np.linalg.lstsq(A, rhs, rcond=None)
    return sol

def vp_residual(lines_abc, vp):
    vx, vy = vp
    res = []
    for a, b, c in lines_abc:
        d = abs(a*vx + b*vy + c)
        res.append(d)
    return res

# family B (columns): near-vertical
vsel = (afold > 70) & inroi
vidx = np.nonzero(vsel)[0]
print(f'=== columns: {len(vidx)} segments ===')
for i in sorted(vidx, key=lambda k: mx[k]):
    print(f'  x={mx[i]:5.0f} y={my[i]:5.0f} len={length[i]:4.0f} ang={ang[i]:5.1f}')

abc_v = [line_abc((x1[i], y1[i]), (x2[i], y2[i])) for i in vidx]
if len(abc_v) >= 3:
    vp_v = fit_vp(abc_v)
    res = vp_residual(abc_v, vp_v)
    print(f'  col VP = ({vp_v[0]:.1f}, {vp_v[1]:.1f})')
    print(f'  col residuals (mean/std/max) = {np.mean(res):.1f} / {np.std(res):.1f} / {np.max(res):.1f} px')

# family A (rows): near-horizontal
hsel = (afold < 25) & inroi
hidx = np.nonzero(hsel)[0]
abc_h = [line_abc((x1[i], y1[i]), (x2[i], y2[i])) for i in hidx]
print(f'=== rows: {len(hidx)} segments ===')
if len(abc_h) >= 3:
    vp_h = fit_vp(abc_h)
    res = vp_residual(abc_h, vp_h)
    print(f'  row VP = ({vp_h[0]:.1f}, {vp_h[1]:.1f})')
    print(f'  row residuals (mean/std/max) = {np.mean(res):.1f} / {np.std(res):.1f} / {np.max(res):.1f} px')
