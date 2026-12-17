import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
import cv2, numpy as np

path = os.path.join(__import__('tempfile').gettempdir(), 'taskui.png')
img = cv2.imread(path)
H, W = img.shape[:2]
sw = 320
small = cv2.resize(img, (sw, int(round(H * sw / W))), interpolation=cv2.INTER_AREA).astype(np.float32)
sh = small.shape[0]
g = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)

# 每一列：左右两侧内容差多少（"抽刀断水"的水面落差）
dx = np.abs(np.diff(g, axis=1))          # shape (sh, sw-1)
dy = np.abs(np.diff(g, axis=0))          # shape (sh-1, sw)

col_score = dx.mean(axis=0)              # 每一列的分界强度
row_score = dy.mean(axis=1)

def peaks(score, min_gap, k=2.0):
    thr = score.mean() + k * score.std()
    idx = [i for i, v in enumerate(score) if v > thr]
    out = []
    for i in idx:
        if not out or i - out[-1] >= min_gap:
            out.append(i)
        elif score[i] > score[out[-1]]:
            out[-1] = i
    return out, thr

cols, cthr = peaks(col_score, max(6, sw // 30))
rows, rthr = peaks(row_score, max(4, sh // 20))
print(f"竖切割线 {len(cols)} 条 (阈值{cthr:.1f})  横切割线 {len(rows)} 条 (阈值{rthr:.1f})")
print("竖线(x, 强度):", [(c, round(float(col_score[c]),1)) for c in cols])
print("横线(y, 强度):", [(r, round(float(row_score[r]),1)) for r in rows])
