import sys
import numpy as np
import cv2

img = cv2.imread(sys.argv[1])
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
x0, x1, y0, y1 = 300, 1000, 360, 560
g = gray[y0:y1, x0:x1].astype(np.float32)
cols, rows = 100, 24
bw, bh_ = g.shape[1]/cols, g.shape[0]/rows
print(f'=== dialog area x[{x0}-{x1}] y[{y0}-{y1}] (dark=# bright=.) ===')
for r in range(rows):
    line = ''
    for c in range(cols):
        v = g[int(r*bh_):int((r+1)*bh_), int(c*bw):int((c+1)*bw)].mean()
        ch = '#' if v < 30 else ('@' if v < 45 else ('X' if v < 60 else ('x' if v < 75 else ('+' if v < 90 else (':' if v < 110 else ('.' if v < 140 else ' '))))))
        line += ch
    print(f'{y0+int(r*bh_):3d} {line}')
