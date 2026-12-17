#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""record-demo.py —— 录「主人的手势演示」（2026-11-21）。

目的：把主人操作那一步的**光标轨迹 + 左键按下/松开**逐帧记下来，
       这样能精确还原「从哪按、往哪拖、在哪松手」，再写成自动化动作。

记录内容（每帧）：
  t    —— 相对开始毫秒
  x,y  —— 光标屏幕绝对坐标
  lb   —— 左键是否按下（GetAsyncKeyState 轮询）
  png  —— 该帧截图（可选，每 N 帧存一张）

用法：python record-demo.py <秒数> [输出目录] [存图间隔=2]
输出：目录里 demo-000.png... + timeline.json
"""
import ctypes
import json
import os
import sys
import time

add_syspath('pycv')

import mss
import numpy as np
import cv2

user32 = ctypes.windll.user32


class POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]


def cursor_pos():
    p = POINT()
    user32.GetCursorPos(ctypes.byref(p))
    return int(p.x), int(p.y)


def left_down():
    return bool(user32.GetAsyncKeyState(0x01) & 0x8000)


WIN = {'left': 423, 'top': 64, 'width': 1280, 'height': 720}


def main():
    secs = float(sys.argv[1]) if len(sys.argv) > 1 else 12.0
    outdir = sys.argv[2] if len(sys.argv) > 2 else r'D:/1/demo'
    every = int(sys.argv[3]) if len(sys.argv) > 3 else 2
    os.makedirs(outdir, exist_ok=True)
    for f in os.listdir(outdir):
        if f.startswith('demo-') or f == 'timeline.json':
            try:
                os.unlink(os.path.join(outdir, f))
            except Exception:
                pass

    timeline = []
    frames_saved = 0
    t0 = time.time()
    factory = getattr(mss, 'MSS', None) or mss.mss
    with factory() as sct:
        while time.time() - t0 < secs:
            raw = sct.grab(WIN)
            arr = np.asarray(raw)[:, :, :3]
            x, y = cursor_pos()
            lb = left_down()
            rec = {'t': round((time.time() - t0) * 1000), 'x': x - WIN['left'], 'y': y - WIN['top'],
                   'sx': x, 'sy': y, 'lb': lb}
            if len(timeline) % every == 0:
                p = os.path.join(outdir, f'demo-{len(timeline):03d}.png')
                cv2.imwrite(p, arr)
                rec['png'] = os.path.basename(p)
                frames_saved += 1
            timeline.append(rec)
    json.dump({'window': WIN, 'frames': len(timeline), 'saved': frames_saved,
               'timeline': timeline}, open(os.path.join(outdir, 'timeline.json'), 'w', encoding='utf-8'),
              ensure_ascii=False)
    # 摘要：按下/松开的时刻、移动距离
    down = [r for r in timeline if r['lb']]
    print(json.dumps({'ok': True, 'frames': len(timeline), 'saved': frames_saved,
                      'down_frames': len(down),
                      'first_down': down[0] if down else None,
                      'last_down': down[-1] if down else None,
                      'secs': round(time.time() - t0, 2)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
