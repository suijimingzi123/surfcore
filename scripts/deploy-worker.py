#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""deploy-worker.py —— 常驻部署工作进程（2026-11-18）。

为什么：原来的拖拽流程每步都 spawn 进程（screenshot.exe 368ms/次、python 280ms/次、
mouse.exe 128ms/次），整条部署要 6 秒以上。改成**一个常驻进程**后：
  - 抓图：PIL ImageGrab（窗口可见时 ~40ms）
  - 分析：cv2 只 import 一次，之后每次 ~5ms
  - 鼠标：ctypes SendInput（~2ms/次，不起进程）

协议：stdin/stdout 各一行一个 JSON。
请求：{"cmd":"ping"} / {"cmd":"deploy","card":{"x","y"},"tiles":[{"x","y"}],"dir":"left","maxTries":2}
响应：{"ok":true,...} / {"ok":false,"error":...}
"""
import os
import sys, json, time, ctypes
from ctypes import wintypes

# cv2 / numpy 装在 pycv；自己加一条，别指望调用方一定传 PYTHONPATH
add_syspath('pycv')

import numpy as np
import cv2
from PIL import ImageGrab

user32 = ctypes.windll.user32
TITLE = '明日方舟'
PAUSE_TEMPLATE = cv2.imread(
    r'D:/dafeiyu-code/default-workspace/surfcore-main/scripts/assets/pause-play.png')


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def find_window(title=TITLE):
    return user32.FindWindowW(None, title)


def client_rect(hwnd):
    r = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(r))
    pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    return pt.x, pt.y, r.right, r.bottom


# ---- 鼠标（ctypes 直接调，零 spawn）----
def m_move(x, y):
    user32.SetCursorPos(int(x), int(y))


def m_down(x, y):
    user32.SetCursorPos(int(x), int(y))
    user32.mouse_event(0x0002, 0, 0, 0, 0)   # LEFTDOWN


def m_up(x, y):
    user32.SetCursorPos(int(x), int(y))
    user32.mouse_event(0x0004, 0, 0, 0, 0)   # LEFTUP


def r_click(x, y):
    user32.SetCursorPos(int(x), int(y))
    user32.mouse_event(0x0008, 0, 0, 0, 0)   # RIGHTDOWN
    user32.mouse_event(0x0010, 0, 0, 0, 0)   # RIGHTUP


# ---- 抓图 ----
def grab(rect):
    x, y, w, h = rect
    img = ImageGrab.grab(bbox=(x, y, x + w, y + h))
    return np.asarray(img).astype(np.int16)   # RGB


def masks(a):
    B, G, R = a[:, :, 2], a[:, :, 1], a[:, :, 0]   # ImageGrab 给的是 RGB
    # 2026-11-19：加**色相闸门**。可放置格高亮是青绿（hue 65~75），地图上的草地是
    # 黄绿（hue 35~55），光靠 G/R/B 分不开 → 主人踩的「假绿」就是草地，
    # 而且草地会让「绿格没了=放上了」的验证永远失败。H 55~100 能干净分开。
    try:
        hsv = cv2.cvtColor(a.astype(np.uint8), cv2.COLOR_RGB2HSV)
        H = hsv[:, :, 0]
        green = (G >= 80) & ((G - R) >= 25) & ((G - B) >= 15) & (H >= 48) & (H <= 100)
    except Exception:
        green = (G >= 80) & ((G - R) >= 25) & ((G - B) >= 15)
    red = (R > 140) & (R > G + 60) & (R > B + 60)
    return green, red


def green_tiles(a, min_area=1200, max_area=9000):
    """在**已经按住卡片**的画面里，把亮起来的绿格找出来（返回窗口内中心坐标）。

    2026-11-24 教训：游戏只有在**按着卡片**时才高亮可放置格，
    所以在「还没按卡」的阶段去调 game_tiles 永远是 0 个 —— 必须在按下之后再找。
    """
    g, _ = masks(a)
    m = (g.astype(np.uint8)) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    # 2026-11-24 实测：按住卡片时，相邻格子的绿色**完全连成一片**（腐蚀 21px 还是一个 700x230 的大块），
    # 所以**不能靠连通块切格子**。改成：取绿区的最大外接矩形 → 按格距铺栅格 → 每格中心再验一次是不是绿的。
    n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    if n <= 1:
        return []
    big = max(range(1, n), key=lambda i: stats[i, 4])
    bx, by, bw, bh = (int(stats[big, 0]), int(stats[big, 1]),
                      int(stats[big, 2]), int(stats[big, 3]))
    if bw < 60 or bh < 50:
        return []
    PITCH_W, PITCH_H = 92, 72           # 实测格距（透视下略有变化，靠游戏的自动吸附兜底）
    h, w = a.shape[:2]
    out = []
    y = by + PITCH_H // 2
    while y < by + bh:
        x = bx + PITCH_W // 2
        while x < bx + bw:
            if y < h * 0.15 or y > h * 0.85:
                break
            patch = m[max(0, y - 12):y + 12, max(0, x - 12):x + 12]
            if patch.size and patch.mean() > 140:      # 这一格中心确实是绿的
                out.append({'x': x, 'y': y, 'area': int(patch.sum() / 255)})
            x += PITCH_W
        y += PITCH_H
    return out


def counts(a):
    g, r = masks(a)
    return int(g.sum()), int(r.sum())


def cancel_red(a):
    """只看**顶部取消按钮区**（窗口 x 400-850, y 0-200）的红。
    2026-11-18：全屏红会被「入侵点」（红色三角/框，3000+ 像素）污染，
    导致「选朝向界面出没出」误判。取消按钮只在这个区域。"""
    h, w = a.shape[:2]
    sub = a[0:min(200, h), 400:min(850, w)]
    _, r = masks(sub)
    return int(r.sum())


def frame_ok(a):
    """粗检：画面不是全黑/空白。窗口被别的东西挡住时 ImageGrab 会抓到错的画面，
    这时候绿/红计数可能都是 0，会误判成「放上了」——所以先验一下画面本身。"""
    gray = cv2.cvtColor(a.astype(np.uint8), cv2.COLOR_RGB2GRAY)
    return float(gray.std()) > 12.0


def pause_score(a):
    """右上角暂停按钮图标匹配分：暂停中显示 ▶（模板），运行中显示 ‖。
    2026-11-18 主人要求：每次行动前先暂停、干完再恢复；这是快判据（~3ms）。

    ⚠️ 2026-11-18 晚修：grab() 返回的是 **int16**，而 cv2.matchTemplate 只接受
    CV_8U / CV_32F，传 int16 会抛 AssertionError。以前 except 直接吞成 0.0，
    结果「暂停判定永远失败」→ game_deploy 一直报「没在暂停状态」堵回来。
    现在：转 uint8 再匹配；异常也不再吞掉，打到 stderr 方便排查。"""
    if PAUSE_TEMPLATE is None:
        return 0.0
    h, w = a.shape[:2]
    region = a[0:min(110, h), max(0, w - 150):w]
    try:
        res = cv2.matchTemplate(region.astype(np.uint8), PAUSE_TEMPLATE, cv2.TM_CCOEFF_NORMED)
        return float(res.max())
    except Exception as e:
        log(f'[pause_score] 匹配失败: {e}')
        return 0.0


def is_paused(a):
    return pause_score(a) > 0.72


def pause_button_xy():
    hwnd = find_window()
    rect = client_rect(hwnd)
    return (rect[0] + int(rect[2] * 0.955), rect[1] + int(rect[3] * 0.055))


def red_lines(a, min_len=80, min_ratio=2.5):
    """找「出怪前划过的红线」（2026-11-19 主人给的规律：**每种怪出现前约 1.2 秒**
    会先走出一条红线，那就是它要走的路）。

    实测红线是**亮红偏粉、发光带白芯**的细条：R≈215~250、G≈130、**B≈105~120**
      ⇒ 判据：R>170 且 R-G>55 且 **B>95**
    为什么强调 B：技能火焰特效也是"亮红"（R≈255、G≈160、**B≈70**），只有 B 能把它们分开——
      实测同一帧：旧判据（R-B>35）会框出 5 段火焰，新判据（B>95）是 **0 段**，
      而主人给的两张红线样本仍然是 1 段 / 2 段。
    形状：细长（长/短 >= 2.5、长 >= 80）；拐弯的红线会断成 2~3 段，调用方自己接。
    返回 [{area,x,y,w,h,len,cx,cy}]，长的在前。"""
    R = a[:, :, 0].astype(np.int32)
    G = a[:, :, 1].astype(np.int32)
    B = a[:, :, 2].astype(np.int32)
    red = ((R > 170) & (R - G > 55) & (B > 95)).astype(np.uint8)
    n, labels, stats, cent = cv2.connectedComponentsWithStats(red, 8)
    out = []
    for i in range(1, n):
        x, y, w, h, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                            int(stats[i, 3]), int(stats[i, 4]))
        if area < 40:
            continue
        ln = max(w, h)
        sh = max(1, min(w, h))
        if ln < min_len or (ln / sh) < min_ratio:
            continue
        # 顶部状态栏 / 底部卡槽里的红条别算
        if y + h <= int(a.shape[0] * 0.08) or y >= int(a.shape[0] * 0.84):
            continue
        out.append({'area': area, 'x': x, 'y': y, 'w': w, 'h': h, 'len': ln,
                    'cx': int(cent[i][0]), 'cy': int(cent[i][1])})
    out.sort(key=lambda z: -z['len'])
    return out


def toggle_pause():
    hwnd = find_window()
    if not hwnd:
        return False
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.03)
    rect = client_rect(hwnd)
    x, y = pause_button_xy()
    m_down(x, y)
    time.sleep(0.05)
    m_up(x, y)
    time.sleep(0.35)
    return True


# ---- OCR（RapidOCR 常驻：模型只加载一次，之后 3.5~5 秒/屏，比每次 9~12 秒快得多）----
# 为什么要它：Tesseract 在方舟的 UI 上只读得出 1/3 的行（同一帧 Tesseract 2 行 vs RapidOCR 13 行），
# 主人的 QQ 助手「整屏读不出字」就是它造成的。
_OCR = None
_OCR_TRIED = False


def get_ocr():
    global _OCR, _OCR_TRIED
    if _OCR is not None:
        return _OCR
    if _OCR_TRIED:
        return None
    _OCR_TRIED = True
    try:
        add_syspath('pyocr')
        from rapidocr_onnxruntime import RapidOCR
        t0 = time.time()
        _OCR = RapidOCR()
        log(f'[ocr] RapidOCR 加载完成 {round((time.time()-t0)*1000)}ms')
    except Exception as e:
        log(f'[ocr] RapidOCR 不可用: {e}')
        _OCR = None
    return _OCR


def ocr_frame(a, region=None, min_conf=0.5):
    """对一帧做 OCR。region=[x,y,w,h] 是**窗口内像素**（None=整帧）。
    返回 [{text, conf, x, y}]，x/y 是窗口内坐标；引擎不可用返回 None。"""
    engine = get_ocr()
    if engine is None:
        return None
    h, w = a.shape[:2]
    img = a
    ox = oy = 0
    if region and len(region) == 4:
        ox, oy, rw, rh = [int(v) for v in region]
        ox = max(0, min(w - 8, ox))
        oy = max(0, min(h - 8, oy))
        rw = max(8, min(w - ox, rw))
        rh = max(8, min(h - oy, rh))
        img = a[oy:oy + rh, ox:ox + rw]
    try:
        from PIL import Image
        im = Image.fromarray(img.astype(np.uint8))
        res, _ = engine(im)
    except Exception as e:
        log(f'[ocr] 识别出错: {e}')
        return None
    items = []
    for box, text, conf in (res or []):
        if conf < min_conf or not str(text).strip():
            continue
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        items.append({
            'text': str(text),
            'conf': round(float(conf), 3),
            'x': int(ox + (min(xs) + max(xs)) / 2),
            'y': int(oy + (min(ys) + max(ys)) / 2),
        })
    return items


def cursor_label(a, cx, cy, radius=6):
    """看光标周围是不是绿格：返回 green / none。"""
    h, w = a.shape[:2]
    x0, x1 = max(0, cx - radius), min(w, cx + radius)
    y0, y1 = max(0, cy - radius), min(h, cy + radius)
    g, _ = masks(a[y0:y1, x0:x1])
    return 'green' if g.mean() > 0.5 else 'none'


def find_diamond(a, tx, ty, half=320):
    """找选朝向白色菱形的 bbox/中心（区域以格子中心为准）。"""
    h, w = a.shape[:2]
    x0, x1 = max(0, tx - half), min(w, tx + half)
    y0, y1 = max(0, ty - half), min(h, ty + half)
    sub = a[y0:y1, x0:x1]
    white = (sub[:, :, 0] > 190) & (sub[:, :, 1] > 190) & (sub[:, :, 2] > 190)
    # 排除顶部/底部 UI（相对窗口）
    if white.sum() < 40:
        return None
    n, labels, stats, cent = cv2.connectedComponentsWithStats(white.astype(np.uint8), 8)
    best = None
    for i in range(1, n):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < 300:
            continue
        # 只认地图区域内的（避开顶部 UI）
        if stats[i, cv2.CC_STAT_TOP] + y0 < 60:
            continue
        if best is None or area > best[4]:
            bx, by = stats[i, cv2.CC_STAT_LEFT], stats[i, cv2.CC_STAT_TOP]
            bw, bh = stats[i, cv2.CC_STAT_WIDTH], stats[i, cv2.CC_STAT_HEIGHT]
            best = (x0 + bx, y0 + by, x0 + bx + bw, y0 + by + bh, area)
    if not best:
        return None
    bx0, by0, bx1, by1, area = best
    return {'cx': (bx0 + bx1) // 2, 'cy': (by0 + by1) // 2, 'bbox': [bx0, by0, bx1, by1], 'area': area}


def deploy(req):
    """外层：**真实战斗里必须运行中才放**（2026-11-19 实测反转）。

    主人最早的规则是「行动前先暂停」，那是在教程 TR-1 里行的；但真实战斗里：
      · 暂停时「可放置格高亮」是冻住的、屏幕上根本看不到（我实测：运行中拖住干员
        能认到一万多亮绿；暂停状态下同一操作认到 0）；
      · 所以要么先取消暂停把格子录下来，要么直接按候选格硬放（放不放得上由
        「松手后有没有出选朝向」决定）。
    这里不再因为「没暂停」拒绝；暂停中也能放（只是看不见格子）。
    另外注意：暂停时 PrintWindow 抓的是游戏糊版，但 worker 用 ImageGrab 抓屏幕，没问题。"""
    hwnd = find_window()
    if not hwnd:
        return {'ok': False, 'error': '没找到游戏窗口'}
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.03)
    rect = client_rect(hwnd)
    a0 = grab(rect)
    if not frame_ok(a0):
        return {'ok': False, 'error': '抓到的画面异常（窗口可能被遮挡/没在前台）'}
    paused = is_paused(a0)
    res = _deploy_inner(req, rect)
    res['wasPaused'] = paused
    return res


def _deploy_inner(req, rect):
    t0 = time.time()
    win = {'x': rect[0], 'y': rect[1], 'w': rect[2], 'h': rect[3]}

    card = req['card']
    tiles = req.get('tiles') or []
    direction = req.get('dir', 'up')

    t_press0 = time.time()
    m_down(card['x'], card['y'])
    # 2026-11-21 真战场实测：从**卡片**起手才有效（在地图上直接拖全废）。
    # 2026-11-24 主人确认：**必须有延迟**，给太快游戏判断不到。
    time.sleep(0.25)
    m_move(card['x'] - 10, card['y'] - 15)
    time.sleep(0.08)
    press_ms = (time.time() - t_press0) * 1000

    # 2026-11-24 修：**按下卡片之后**才能看到绿格（游戏只在按住时才高亮）。
    # 以前是先找格子再按卡 → 永远找不到 → 退回网格兜底 → 全部放空。
    if not tiles:
        time.sleep(0.20)
        a0 = grab(rect)
        found = green_tiles(a0) if frame_ok(a0) else []
        if not found:
            m_up(card['x'], card['y'])
            return {'ok': False,
                    'error': '按住卡片后没找到亮起来的绿格（可能这关不能放人，或画面被挡）',
                    'timing': {'totalMs': round((time.time() - t0) * 1000)}}
        tiles = [{'x': win['x'] + t['x'], 'y': win['y'] + t['y']} for t in found]

    max_tries = max(1, min(int(req.get('maxTries', 2)), len(tiles) or 1))
    # 排序：优先靠中间（简单、可复现）
    cx = sum(t['x'] for t in tiles) / len(tiles)
    cy = sum(t['y'] for t in tiles) / len(tiles)
    ordered = sorted(tiles, key=lambda t: (t['x'] - cx) ** 2 + (t['y'] - cy) ** 2)
    attempts = ordered[:max_tries]

    tried = []
    for idx, t in enumerate(attempts):
        # 2026-11-18 实测：绿色判据不可靠（高台/受阻的格子也会绿，松手会取消），
        # 唯一可靠信号 = 松手后红色「取消」按钮出没出。所以直接松手试，不再先看颜色。
        # 2026-11-24 关键：**必须分段移动**！一次瞬移到目标点会被游戏判成「拖出去 → 取消」，
        # 表现为松手后既没有菱形、也没放上（我手动 10 步拖同样的点就成功，瞬移必失败）。
        sx, sy = card['x'] - 10, card['y'] - 15
        for st in range(1, 11):
            m_move(int(sx + (t['x'] - sx) * st / 10), int(sy + (t['y'] - sy) * st / 10))
            time.sleep(0.03)
        time.sleep(0.18)
        m_up(t['x'], t['y'])
        time.sleep(0.45)
        a = grab(rect)
        if not frame_ok(a):
            return {'ok': False, 'error': '抓到的画面异常（窗口可能被遮挡/没在前台）',
                    'timing': {'totalMs': round((time.time() - t0) * 1000)}}
        g, r = counts(a)
        cr = cancel_red(a)
        tried.append({'tile': t, 'label': 'dir-ui' if cr >= 1500 else 'none'})
        if cr < 1500:
            # 这格放不了 → 重新拿卡，试下一格
            if idx < len(attempts) - 1:
                m_down(card['x'], card['y'])
                time.sleep(0.07)
                m_move(card['x'] - 10, card['y'] - 15)
                time.sleep(0.03)
            continue

        # 选朝向：**从格子中心拖**（菱形中心会被取消按钮带偏），拖到对应方向的边缘。
        # 2026-11-21 实测：**方向拖太短不生效**（100px 没反应、250px 成功），
        # 所以下限锁 200px；上限 330px（拖出画面反而会取消）。
        d = find_diamond(a, t['x'] - win['x'], t['y'] - win['y'])
        dist = 220
        if d and d.get('bbox'):
            bx0, by0, bx1, by1 = d['bbox']
            txw, tyw = t['x'] - win['x'], t['y'] - win['y']
            if direction in ('left', 'right'):
                edge = bx0 if direction == 'left' else bx1
                dist = max(200, min(330, abs(txw - edge))) + 14
            else:
                edge = by0 if direction == 'up' else by1
                dist = max(200, min(300, abs(tyw - edge))) + 14
        dist = max(200, dist)
        D = {'up': (0, -dist), 'down': (0, dist), 'left': (-dist, 0), 'right': (dist, 0)}.get(direction, (0, -dist))
        m_down(t['x'], t['y'])
        time.sleep(0.12)
        STEPS = 5
        for s in range(1, STEPS + 1):
            m_move(t['x'] + D[0] * s // STEPS, t['y'] + D[1] * s // STEPS)
            time.sleep(0.025)
        time.sleep(0.15)
        m_up(t['x'] + D[0], t['y'] + D[1])
        time.sleep(0.45)

        a = grab(rect)
        g, r = counts(a)
        cr = cancel_red(a)
        if frame_ok(a) and g < 1500 and cr < 1500:
            return {'ok': True, 'placed': t, 'tried': tried, 'dir': direction,
                    'timing': {'pressMs': round(press_ms), 'totalMs': round((time.time() - t0) * 1000)},
                    'pixels': {'green': g, 'red': r, 'cancelRed': cr}, 'win': win}
        # 还在选朝向 → 右键取消，试下一格
        if cr >= 1500:
            r_click(win['x'] + 700, win['y'] + 600)
            time.sleep(0.12)
        if idx < len(attempts) - 1:
            m_down(card['x'], card['y'])
            time.sleep(0.07)
            m_move(card['x'] - 10, card['y'] - 15)
            time.sleep(0.03)

    m_up(attempts[-1]['x'], attempts[-1]['y'])
    return {'ok': False, 'error': '没放上', 'tried': tried,
            'timing': {'totalMs': round((time.time() - t0) * 1000)}}


def main():
    # 预热：先 import 完 cv2（已在顶部），再 report ready
    print(json.dumps({'ok': True, 'ready': True}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            print(json.dumps({'ok': False, 'error': 'bad json'}), flush=True)
            continue
        cmd = req.get('cmd')
        try:
            if cmd == 'ping':
                res = {'ok': True, 'pong': time.time()}
            elif cmd == 'bench':
                t0 = time.time()
                hwnd = find_window()
                rect = client_rect(hwnd)
                t1 = time.time()
                a = grab(rect)
                t2 = time.time()
                g, r = counts(a)
                t3 = time.time()
                res = {'ok': True, 'grabMs': round((t2 - t1) * 1000), 'analyzeMs': round((t3 - t2) * 1000),
                       'green': g, 'red': r, 'rect': rect}
            elif cmd == 'pause_status':
                hwnd = find_window()
                rect = client_rect(hwnd)
                a = grab(rect)
                res = {'ok': True, 'paused': is_paused(a), 'score': round(pause_score(a), 3)}
            elif cmd in ('pause', 'resume'):
                want = (cmd == 'pause')
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    rect = client_rect(hwnd)
                    a = grab(rect)
                    already = (is_paused(a) == want)
                    if not already:
                        toggle_pause()
                        a = grab(rect)
                    res = {'ok': is_paused(a) == want, 'paused': is_paused(a), 'already': already,
                           'score': round(pause_score(a), 3)}
            elif cmd == 'grab':
                # 抓游戏窗口（抓的是**屏幕区域**）。2026-11-19 实测：游戏失焦时
                # screenshot.exe 的 PrintWindow 抓到的是游戏糊版（清晰度 10.4），
                # 而屏幕合成是清晰的（3173.5）——所以工具抓图改走这里。
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    rect = client_rect(hwnd)
                    a = grab(rect)
                    out = req.get('path') or 'D:/1/worker-grab.png'
                    try:
                        from PIL import Image
                        Image.fromarray(a.astype(np.uint8)).save(out)
                        res = {'ok': True, 'path': out,
                               'window': {'x': rect[0], 'y': rect[1], 'w': rect[2], 'h': rect[3]}}
                    except Exception as e:
                        res = {'ok': False, 'error': f'存图失败: {e}'}
            elif cmd == 'watch':
                # 盯红线：连续看 N 秒，把出现「细长红线」的帧存下来（不存其它帧，省 IO）
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    user32.SetForegroundWindow(hwnd)
                    time.sleep(0.03)
                    rect = client_rect(hwnd)
                    secs = max(2.0, min(float(req.get('secs') or 20), 120.0))
                    gap = max(0.0, float(req.get('gapMs') or 50) / 1000.0)
                    prefix = req.get('prefix') or 'D:/1/watch'
                    hits = []
                    frames = 0
                    maxlen = 0
                    t0 = time.time()
                    while time.time() - t0 < secs:
                        a = grab(rect)
                        frames += 1
                        lines = red_lines(a, min_len=110, min_ratio=3.0)
                        if lines:
                            maxlen = max(maxlen, lines[0]['len'])
                            # 只在「这次比之前最长还长」或者数量多时存帧，避免刷爆磁盘
                            if len(hits) < 40:
                                path = f'{prefix}-{len(hits):03d}.png'
                                try:
                                    from PIL import Image
                                    Image.fromarray(a.astype(np.uint8)).save(path)
                                except Exception:
                                    path = None
                                hits.append({'ms': round((time.time() - t0) * 1000), 'n': len(lines),
                                             'top': lines[:3], 'path': path})
                        time.sleep(gap)
                    res = {'ok': True, 'frames': frames, 'hits': hits, 'maxlen': maxlen,
                           'ms': round((time.time() - t0) * 1000)}
            elif cmd == 'burst':
                # 连拍 + 就地找红线（不落盘，所以快：~40ms/帧）
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    user32.SetForegroundWindow(hwnd)
                    time.sleep(0.03)
                    rect = client_rect(hwnd)
                    n = max(1, min(int(req.get('count') or 40), 120))
                    gap = max(0.0, float(req.get('gapMs') or 40) / 1000.0)
                    want_save = req.get('save')
                    frames = []
                    best = None
                    t0 = time.time()
                    for i in range(n):
                        a = grab(rect)
                        lines = red_lines(a)
                        frames.append({'i': i, 'ms': round((time.time() - t0) * 1000),
                                       'n': len(lines),
                                       'top': lines[:4]})
                        if lines and (best is None or len(lines) > best['n']):
                            best = {'i': i, 'n': len(lines), 'lines': lines[:4]}
                            if want_save:
                                try:
                                    from PIL import Image
                                    Image.fromarray(a.astype(np.uint8)).save(str(want_save))
                                    best['saved'] = str(want_save)
                                except Exception:
                                    pass
                        time.sleep(gap)
                    res = {'ok': True, 'frames': frames, 'best': best,
                           'ms': round((time.time() - t0) * 1000), 'count': len(frames)}
            elif cmd == 'route_diff':
                # 帧差法找红线（2026-11-19 晚）：不靠固定颜色阈值，靠"动"。
                # 红线是唯一会在一瞬间划过地板的东西；连拍两帧相减，
                # 「变化 且 发红」的像素连起来就是它。暂停/压暗没关系（暂停时它不画）。
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    user32.SetForegroundWindow(hwnd)
                    time.sleep(0.03)
                    rect = client_rect(hwnd)
                    secs = max(2.0, min(float(req.get('secs') or 25), 180.0))
                    gap = max(0.02, float(req.get('gapMs') or 90) / 1000.0)
                    hits = []
                    frames = 0
                    prev = grab(rect)
                    t0 = time.time()
                    while time.time() - t0 < secs:
                        time.sleep(gap)
                        cur = grab(rect)
                        frames += 1
                        if is_paused(cur):
                            prev = cur
                            continue
                        d = np.abs(cur.astype(np.int16) - prev.astype(np.int16)).sum(axis=2)
                        R = cur[:, :, 0].astype(np.int32)
                        G = cur[:, :, 1].astype(np.int32)
                        B = cur[:, :, 2].astype(np.int32)
                        redish = (R > 70) & (R - G > 15) & (R - B > 10)
                        m = ((d > 55) & redish).astype(np.uint8)
                        if m.sum() < 120:
                            prev = cur
                            continue
                        m = cv2.dilate(m, np.ones((3, 3), np.uint8), iterations=1)
                        n, lbl, stats, cent = cv2.connectedComponentsWithStats(m, 8)
                        cand = []
                        for i in range(1, n):
                            x, y, w, h, area = (int(stats[i, 0]), int(stats[i, 1]), int(stats[i, 2]),
                                                int(stats[i, 3]), int(stats[i, 4]))
                            if area < 80:
                                continue
                            ln = max(w, h)
                            sh = max(1, min(w, h))
                            if ln < 90:
                                continue
                            if ln / sh < 2.0 and area < 600:
                                continue
                            if y + h <= 57 or y >= 604:
                                continue
                            cand.append({'len': ln, 'x': x, 'y': y, 'w': w, 'h': h,
                                         'area': area, 'cx': int(cent[i][0]), 'cy': int(cent[i][1])})
                        if cand:
                            cand.sort(key=lambda z: -z['len'])
                            path = f"D:/1/rdiff-{len(hits):03d}.png"
                            try:
                                from PIL import Image as _PImg
                                _PImg.fromarray(cur.astype(np.uint8)).save(path)
                            except Exception:
                                path = None
                            hits.append({'ms': round((time.time() - t0) * 1000),
                                         'changed': int(d.sum() and m.sum()),
                                         'cand': cand[:4], 'png': path})
                        prev = cur
                    res = {'ok': True, 'frames': frames, 'secs': round(time.time() - t0, 2),
                           'hits': hits}
            elif cmd == 'route_watch':
                # 盯「出怪红线」（主人 2026-11-19 给的规律 + 建议的做法）：
                #   每种怪出现前约 1.2 秒会走出一条**长直线**红线（飞行怪是斜线）；
                #   它只走一次、一闪而过 —— 所以：**一发现就暂停**，把画面冻住再量，
                #   量完恢复继续盯。
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    user32.SetForegroundWindow(hwnd)
                    time.sleep(0.03)
                    rect = client_rect(hwnd)
                    try:
                        import importlib.util as _ilu
                        _sp = _ilu.spec_from_file_location(
                            'route_line', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'route-line.py'))
                        route_line = _ilu.module_from_spec(_sp)
                        _sp.loader.exec_module(route_line)
                    except Exception as e:
                        route_line = None
                        _rl_err = str(e)
                    if route_line is None:
                        res = {'ok': False, 'error': f'route-line.py 加载失败: {_rl_err}'}
                    else:
                        secs = max(2.0, min(float(req.get('secs') or 30), 180.0))
                        gap = max(0.0, float(req.get('gapMs') or 60) / 1000.0)
                        hits = []
                        frames = 0
                        t0 = time.time()
                        while time.time() - t0 < secs:
                            a = grab(rect)
                            frames += 1
                            if is_paused(a):
                                time.sleep(0.12)
                                continue
                            cand = route_line.thin_segments(a, paused=False)
                            if not cand:
                                time.sleep(gap)
                                continue
                            # 有候选 → 立刻暂停，冻结画面
                            toggle_pause()
                            time.sleep(0.32)
                            a2 = grab(rect)
                            if not is_paused(a2):
                                toggle_pause()      # 暂停没成功，恢复并跳过
                                time.sleep(0.25)
                                continue
                            info = route_line.analyze(a2, paused=True)
                            path = f"D:/1/route-{len(hits):03d}.png"
                            try:
                                from PIL import Image as _Img
                                _Img.fromarray(a2.astype(np.uint8)).save(path)
                            except Exception:
                                path = None
                            info['ms'] = round((time.time() - t0) * 1000)
                            info['png'] = path
                            hits.append(info)
                            toggle_pause()          # 恢复
                            time.sleep(0.25)
                        res = {'ok': True, 'frames': frames, 'secs': round(time.time() - t0, 2),
                               'hits': hits}
            elif cmd == 'ocr':
                hwnd = find_window()
                if not hwnd:
                    res = {'ok': False, 'error': '没找到游戏窗口'}
                else:
                    user32.SetForegroundWindow(hwnd)
                    time.sleep(0.05)
                    rect = client_rect(hwnd)
                    a = grab(rect)
                    t_ocr = time.time()
                    items = ocr_frame(a, req.get('region'), float(req.get('minConf') or 0.5))
                    if items is None:
                        res = {'ok': False, 'error': 'OCR 引擎不可用（RapidOCR 没装上或加载失败）'}
                    else:
                        res = {'ok': True, 'items': items, 'ms': round((time.time() - t_ocr) * 1000),
                               'window': {'x': rect[0], 'y': rect[1], 'w': rect[2], 'h': rect[3]}}
            elif cmd == 'deploy':
                res = deploy(req)
            elif cmd == 'quit':
                print(json.dumps({'ok': True}), flush=True)
                break
            else:
                res = {'ok': False, 'error': f'unknown cmd {cmd}'}
        except Exception as e:
            res = {'ok': False, 'error': str(e)}
        print(json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
