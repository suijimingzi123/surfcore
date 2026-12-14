import sys, json, os, time
from PIL import Image
import numpy as np

LIB = 'D:/大肥鱼记忆/游戏/明日方舟/界面库.json'
SIZE = (64, 36)
THRESH = 0.14      # 距离小于它算认识
MAX_PER_LABEL = 12

def feat(path):
    im = Image.open(path).convert('L').resize(SIZE, Image.BILINEAR)
    a = np.asarray(im).astype(np.float32) / 255.0
    # 轻微对比度归一化，抵消亮度差异
    a = (a - a.mean()) / (a.std() + 1e-6)
    return a

def load():
    if os.path.exists(LIB):
        try:
            return json.load(open(LIB, encoding='utf-8'))
        except Exception:
            pass
    return {'labels': {}}

def save(d):
    os.makedirs(os.path.dirname(LIB), exist_ok=True)
    json.dump(d, open(LIB, 'w', encoding='utf-8'), ensure_ascii=False)

def cmd_learn(path, label, note=''):
    f = feat(path)
    d = load()
    arr = d['labels'].setdefault(label, [])
    arr.append({'at': int(time.time()), 'v': [round(float(x), 3) for x in f.ravel()[:SIZE[0]*SIZE[1]]], 'note': note[:60]})
    d['labels'][label] = arr[-MAX_PER_LABEL:]
    save(d)
    mats = {k: np.array([s['v'] for s in v]) for k, v in d['labels'].items()}
    # 顺便报告与其它类的最近距离，方便发现冲突
    dists = {}
    for k, m in mats.items():
        dists[k] = round(float(np.abs(m - f.ravel()[:SIZE[0]*SIZE[1]]).mean()), 4)
    print(json.dumps({'ok': True, 'label': label, 'samples': len(arr), 'dists': dists}, ensure_ascii=False))

def heuristics(path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    h, w = a.shape[:2]
    strip = a[int(h*0.87):int(h*0.995), :, :].mean(axis=2)
    col = (strip > 85).sum(axis=0)
    runs = 0; inrun = False
    for v in col:
        if v > strip.shape[0] * 0.5 and not inrun:
            runs += 1; inrun = True
        elif v <= strip.shape[0] * 0.5:
            inrun = False
    mean_b = float(a.mean())
    return {'bottom_runs': runs, 'mean': round(mean_b, 1), 'bottom_bright': round(float(strip.mean()), 1)}

def cmd_predict(path):
    hf = heuristics(path)
    f = feat(path).ravel()[:SIZE[0]*SIZE[1]]
    d = load()
    best = None
    per = {}
    for label, samples in d['labels'].items():
        m = np.array([s['v'] for s in samples])
        dist = float(np.abs(m - f).mean(axis=1).min())
        per[label] = round(dist, 4)
        if best is None or dist < best[0]:
            best = (dist, label, len(samples))
    if best is None:
        print(json.dumps({'label': 'unknown', 'reason': '库是空的'}, ensure_ascii=False)); return
    dist, label, n = best
    forced = None
    if hf['bottom_runs'] >= 6:
        forced = 'battle'
    elif hf['mean'] < 42 and hf['bottom_runs'] == 0:
        forced = 'loading'
    out = {'label': forced or (label if dist <= THRESH else 'unknown'), 'best': label, 'heuristic': hf,
           'dist': round(dist, 3), 'threshold': THRESH, 'samples': n, 'all': per}
    print(json.dumps(out, ensure_ascii=False))

def cmd_list():
    d = load()
    out = {k: len(v) for k, v in d['labels'].items()}
    print(json.dumps({'labels': out, 'total': sum(out.values())}, ensure_ascii=False))

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'learn':
        cmd_learn(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else '')
    elif cmd == 'predict':
        cmd_predict(sys.argv[2])
    elif cmd == 'list':
        cmd_list()
    else:
        print('用法: state-lib.py learn <img> <label> [note] | predict <img> | list')
