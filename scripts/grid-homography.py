import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
"""
grid-homography.py — v3：正确保留行/列斜率（不再假设平行），用消失点 + findHomography 解透视。

网格是「横排 + 竖列」，选干员后绕右侧竖直轴做 yaw（左远右近）+ 广角。
行近水平但可微斜，列近竖直且向正上方收敛（消失点在图像上方）。
"""
import sys, json
# 2026-12-11：cv2/numpy 装在 pycv；detect-tiles.py 和 deploy-worker.py 都会自己加，
# 这个脚本当初漏了 → import cv2 直接失败，等于从没跑通过。
add_syspath('pycv')
import numpy as np
import cv2

ROI = (400, 220, 950, 460)
ROW_AFOLD_MAX = 25      # 行：与水平夹角 < 25°
COL_AFOLD_MIN = 65      # 列：与水平夹角 > 65°（即接近竖直）
ROW_GAP = 16
COL_GAP = 22
MIN_W = 90


def _ransac_line(pts, wts, horizontal, thresh=6.0, iters=60):
    """鲁棒拟合直线：RANSAC 踢掉离群点（高台边等遮挡物）。

    horizontal=True 拟合 y=mx+b，否则拟合 x=py+q。
    返回 (m,b) 或 (p,q)，以及内点掩码。
    """
    pts = np.asarray(pts, dtype=np.float64)
    wts = np.asarray(wts, dtype=np.float64)
    n = len(pts)
    if n < 3:
        # 点太少，直接加权最小二乘
        return _lstsq_line(pts, wts, horizontal), np.ones(n, bool)

    rng = np.random.default_rng(0)
    x = pts[:, 0]; y = pts[:, 1]
    best = None
    # 采样权重偏向长线段（更可靠），但至少保证可采样到两点
    probs = wts / wts.sum() if wts.sum() > 0 else None
    for _ in range(iters):
        i, j = rng.choice(n, size=2, replace=False, p=probs)
        if horizontal:
            if abs(x[i] - x[j]) < 1e-3:
                continue
            m = (y[i] - y[j]) / (x[i] - x[j]); b = y[i] - m * x[i]
            d = np.abs(y - (m * x + b))
        else:
            if abs(y[i] - y[j]) < 1e-3:
                continue
            p = (x[i] - x[j]) / (y[i] - y[j]); q = x[i] - p * y[i]
            d = np.abs(x - (p * y + q))
        inl = d < thresh
        score = float(wts[inl].sum())
        if best is None or score > best[0]:
            best = (score, inl)
    if best is None or best[0] <= 0:
        return _lstsq_line(pts, wts, horizontal), np.ones(n, bool)

    score, inl = best
    # 用内点重新加权最小二乘拟合，得到精确结果
    m_p, q_b = _lstsq_line(pts[inl], wts[inl], horizontal)
    return (m_p, q_b), inl


def _lstsq_line(pts, wts, horizontal):
    x = pts[:, 0]; y = pts[:, 1]
    if horizontal:
        A = np.vstack([x, np.ones_like(x)]).T
    else:
        A = np.vstack([y, np.ones_like(y)]).T
    W = np.diag(wts)
    tgt = y if horizontal else x
    coef, *_ = np.linalg.lstsq(A.T @ W @ A, A.T @ W @ (tgt * 1.0), rcond=None)
    return coef[0], coef[1]


def fit_hline(pts, wts):
    """鲁棒拟合 y = m x + b，返回 (m, b)。"""
    return _ransac_line(pts, wts, True, thresh=6.0)[0]


def fit_vline(pts, wts):
    """鲁棒拟合 x = p y + q，返回 (p, q)。"""
    return _ransac_line(pts, wts, False, thresh=8.0)[0]


def cluster_1d(vals, wts, gap, min_w):
    order = np.argsort(vals)
    cl = []
    for i in order:
        if cl and abs(vals[i] - cl[-1]['last']) <= gap:
            cl[-1]['idx'].append(i); cl[-1]['last'] = vals[i]
        else:
            cl.append({'idx': [i], 'last': vals[i]})
    out = []
    for c in cl:
        idx = np.array(c['idx'])
        if wts[idx].sum() < min_w:
            continue
        out.append((float((vals[idx]*wts[idx]).sum()/wts[idx].sum()), float(wts[idx].sum()), idx))
    return out


def main():
    path = sys.argv[1]
    out_json = sys.argv[2] if len(sys.argv) > 2 else None
    overlay = sys.argv[3] if len(sys.argv) > 3 else None
    img = cv2.imread(path)
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    rx0, ry0, rx1, ry1 = ROI

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (13, 13))
    bh = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, kernel)
    _, mask = cv2.threshold(bh, 12, 255, cv2.THRESH_BINARY)

    segs = cv2.HoughLinesP(mask, 1, np.pi/180, threshold=40, minLineLength=50, maxLineGap=10)
    if segs is None:
        print(json.dumps({'ok': False, 'error': 'no lines'})); return
    segs = segs[:, 0, :].astype(np.float64) if segs.ndim == 3 else segs.astype(np.float64)
    x1, y1, x2, y2 = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
    dx = x2-x1; dy = y2-y1
    length = np.hypot(dx, dy)
    ang = np.mod(np.degrees(np.arctan2(dy, dx)), 180.0)
    afold = np.where(ang > 90, 180-ang, ang)
    mx = (x1+x2)/2; my = (y1+y2)/2
    inroi = (mx > rx0) & (mx < rx1) & (my > ry0) & (my < ry1)

    XC, YC = 620.0, 350.0   # 聚类参考点

    def wmedian(vals, wts):
        order = np.argsort(vals)
        cw = np.cumsum(wts[order])
        return float(vals[order][np.searchsorted(cw, cw[-1] / 2)])

    # ---- 行线：按「线在 x=XC 处的 y」聚类 ----
    hsel = (afold < ROW_AFOLD_MAX) & inroi
    hidx = np.nonzero(hsel)[0]
    rows = []
    if len(hidx):
        keys = np.array([y1[i] + (dy[i]/dx[i])*(XC - x1[i]) if abs(dx[i]) > 1e-3 else my[i] for i in hidx])
        m_common = wmedian(np.array([dy[i]/dx[i] if abs(dx[i]) > 1e-3 else 0.0 for i in hidx]), length[hidx])
        for cy, cw, idx in cluster_1d(keys, length[hidx], ROW_GAP, MIN_W):
            pts = []; wts = []
            for k in idx:
                i = hidx[k]
                pts.append((x1[i], y1[i])); wts.append(length[i])
                pts.append((x2[i], y2[i])); wts.append(length[i])
            m, b = fit_hline(np.array(pts), np.array(wts))
            # 斜率方向与多数一致（踢掉拟合出反斜率的杂簇，如高台边/卡片边）
            if (m_common < 0 and m > 0.02) or (m_common > 0 and m < -0.02):
                continue
            rows.append({'m': m, 'b': b, 'w': cw, 'n': len(idx)})
        rows.sort(key=lambda r: r['b'])
    # 合并过近的行
    merged = []
    for r in rows:
        if merged and abs(r['b'] - merged[-1]['b']) < 30:
            continue
        merged.append(r)
    rows = merged

    # ---- 列线 ----
    vsel = (afold > COL_AFOLD_MIN) & inroi
    vidx = np.nonzero(vsel)[0]
    cols = []
    if len(vidx):
        keys = []
        for i in vidx:
            if abs(dy[i]) < 1e-3:
                keys.append(mx[i])
            else:
                p = dx[i]/dy[i]
                keys.append(x1[i] + p*(YC - y1[i]))
        keys = np.array(keys)
        for cx, cw, idx in cluster_1d(keys, length[vidx], COL_GAP, MIN_W):
            pts = []; wts = []
            for k in idx:
                i = vidx[k]
                pts.append((x1[i], y1[i])); wts.append(length[i])
                pts.append((x2[i], y2[i])); wts.append(length[i])
            p, q = fit_vline(np.array(pts), np.array(wts))
            cols.append({'p': p, 'q': q, 'w': cw, 'n': len(idx)})
        cols.sort(key=lambda c: c['q'])
    merged = []
    for c in cols:
        if merged and abs(c['q'] - merged[-1]['q']) < 26:
            continue
        merged.append(c)
    cols = merged

    # ---- 交点 ----
    corners = []
    for ri, r in enumerate(rows):
        for ci, c in enumerate(cols):
            # 行线 y=m*x+b；列线 x=p*y+q → 交点
            # y = m*(p*y+q) + b -> y = (m*q+b)/(1-m*p)
            denom = 1 - r['m']*c['p']
            if abs(denom) < 1e-6:
                continue
            yy = (r['m']*c['q'] + r['b'])/denom
            xx = c['p']*yy + c['q']
            corners.append((ri, ci, float(xx), float(yy)))

    src = np.array([[ci, ri] for ri, ci, x, y in corners], dtype=np.float64)
    dst = np.array([[x, y] for ri, ci, x, y in corners], dtype=np.float64)
    H = None
    if len(src) >= 4:
        H, inl = cv2.findHomography(src, dst, cv2.RANSAC, 6.0)

    cells = []
    if H is not None and len(rows) >= 2 and len(cols) >= 2:
        R = len(rows)-1; C = len(cols)-1
        for r in range(R):
            for c in range(C):
                p = H @ np.array([c+0.5, r+0.5, 1.0]); p = p/p[2]
                c00 = H @ np.array([c, r, 1.0]); c00 = c00[:2]/c00[2]
                c11 = H @ np.array([c+1, r+1, 1.0]); c11 = c11[:2]/c11[2]
                cells.append({'r': r, 'c': c, 'x': round(float(p[0]),1), 'y': round(float(p[1]),1),
                              'w': round(abs(float(c11[0]-c00[0])),1), 'h': round(abs(float(c11[1]-c00[1])),1)})
        top = [c for c in cells if c['r'] == 0]
        bot = [c for c in cells if c['r'] == R-1]
        left = [c for c in cells if c['c'] == 0]
        right = [c for c in cells if c['c'] == C-1]
        diag = {
            'top_w': round(float(np.mean([c['w'] for c in top])),1),
            'bot_w': round(float(np.mean([c['w'] for c in bot])),1),
            'left_w': round(float(np.mean([c['w'] for c in left])),1),
            'right_w': round(float(np.mean([c['w'] for c in right])),1),
            'top_h': round(float(np.mean([c['h'] for c in top])),1),
            'bot_h': round(float(np.mean([c['h'] for c in bot])),1),
        }
    else:
        diag = {}

    result = {
        'ok': True, 'size': [w, h],
        'rows': [{'i': i, 'm': round(r['m'],4), 'b': round(r['b'],1), 'n': r['n']} for i, r in enumerate(rows)],
        'cols': [{'i': i, 'p': round(c['p'],4), 'q': round(c['q'],1), 'n': c['n']} for i, c in enumerate(cols)],
        'homography': H.tolist() if H is not None else None,
        'grid': [len(rows)-1, len(cols)-1] if len(rows) >= 2 and len(cols) >= 2 else None,
        'cells': cells, 'cell_count': len(cells), 'diag': diag,
    }
    print(json.dumps({k: result[k] for k in ['grid', 'rows', 'cols', 'cell_count', 'diag']}, ensure_ascii=False, indent=1))
    if out_json:
        json.dump(result, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    if overlay:
        vis = img.copy()
        for r in rows:
            m, b = r['m'], r['b']
            y0 = m*rx0+b; y1_ = m*rx1+b
            cv2.line(vis, (rx0, int(y0)), (rx1, int(y1_)), (0,0,255), 2)
        for c in cols:
            p, q = c['p'], c['q']
            x0 = p*ry0+q; x1_ = p*ry1+q
            cv2.line(vis, (int(x0), ry0), (int(x1_), ry1), (0,0,255), 2)
        for ri, ci, x, y in corners:
            cv2.circle(vis, (int(x), int(y)), 3, (0,255,255), -1)
        for cell in cells:
            cv2.circle(vis, (int(cell['x']), int(cell['y'])), 2, (255,0,255), -1)
        cv2.imwrite(overlay, vis)
        print(f'overlay -> {overlay}')


if __name__ == '__main__':
    main()
