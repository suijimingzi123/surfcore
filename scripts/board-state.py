import sys, json, os
from PIL import Image, ImageDraw
import numpy as np

CAL = 'D:/大肥鱼记忆/游戏/明日方舟/网格.json'
img_path = sys.argv[1]
out_json = sys.argv[2] if len(sys.argv) > 2 else None

cal = json.load(open(CAL, encoding='utf-8'))
img = Image.open(img_path).convert('RGB')
a = np.asarray(img).astype(np.float32)
h, w = a.shape[:2]

# 标定点在“标定分辨率”下的坐标，按分辨率缩放
sx = w / cal['ref_w']; sy = h / cal['ref_h']
pts = [(x * sx, y * sy) for x, y in cal['points']]
A = []; b = []
for (u, v), (x, y) in zip([(0, 0), (1, 0), (1, 1), (0, 1)], pts):
    A.append([u, v, 1, 0, 0, 0, -x * u, -x * v]); b.append(x)
    A.append([0, 0, 0, u, v, 1, -y * u, -y * v]); b.append(y)
H = np.append(np.linalg.solve(np.array(A), np.array(b)), 1).reshape(3, 3)

def proj(u, v):
    p = H @ np.array([u, v, 1.0])
    return p[0] / p[2], p[1] / p[2]

N, M = cal['cols'], cal['rows']
cells = []
for i in range(N):
    for j in range(M):
        u = i / (N - 1); v = j / (M - 1)
        cx, cy = proj(u, v)
        x0, y0 = int(round(cx)), int(round(cy))
        # 取格心 9x9 均值（避开边框）
        patch = a[max(0, y0 - 4):y0 + 5, max(0, x0 - 4):x0 + 5].reshape(-1, 3)
        if patch.size == 0:
            continue
        r, g, b_ = patch.mean(axis=0)
        bright = float((r + g + b_) / 3)
        if bright < 55:
            t = 'void'
        elif b_ > r + 10 and bright > 65:
            t = 'high'
        else:
            t = 'ground'
        cells.append({'i': i, 'j': j, 'x': int(cx), 'y': int(cy), 'type': t,
                      'bright': round(bright), 'rgb': [round(float(r)), round(float(g)), round(float(b_))]})

sym = {'ground': '.', 'high': '#', 'void': ' '}
grid = [['?' for _ in range(N)] for _ in range(M)]
for c in cells:
    grid[c['j']][c['i']] = sym.get(c['type'], '?')
board_text = '\n'.join(''.join(row) for row in grid)

res = {'image': img_path, 'cols': N, 'rows': M, 'cells': cells, 'text': board_text}
print(board_text)
if out_json:
    json.dump(res, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
