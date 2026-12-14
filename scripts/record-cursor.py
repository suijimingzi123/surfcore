# -*- coding: utf-8 -*-
"""录鼠标轨迹：每 25ms 采样 (t, x, y, 左键按下?)，跑 N 秒后写文件。
用法: python record-cursor.py <秒数> <输出文件>
"""
import ctypes
import sys
import time
from ctypes import wintypes

user32 = ctypes.windll.user32
VK_LBUTTON = 0x01


class POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_int), ('y', ctypes.c_int)]


def cursor():
    p = POINT()
    user32.GetCursorPos(ctypes.byref(p))
    return p.x, p.y


def left_down():
    return bool(user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000)


def main():
    secs = float(sys.argv[1]) if len(sys.argv) > 1 else 20.0
    out = sys.argv[2] if len(sys.argv) > 2 else 'cursor-trace.txt'
    t0 = time.time()
    rows = []
    last = None
    while time.time() - t0 < secs:
        t = time.time() - t0
        x, y = cursor()
        lb = left_down()
        cur = (x, y, lb)
        if cur != last:          # 只在变化时记录（省体积）
            rows.append(f'{t:.3f}\t{x}\t{y}\t{1 if lb else 0}')
            last = cur
        time.sleep(0.012)
    with open(out, 'w', encoding='utf-8') as f:
        f.write('\n'.join(rows))
    print(f'OK {len(rows)} samples -> {out}')


if __name__ == '__main__':
    main()
