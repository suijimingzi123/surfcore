#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""grid-text.py —— 把一关的「点阵图」打印成文本（主人 2026-11-19 要的效果）。

合成三份数据：
  1. `fetch-level.py` 抓的关卡数据（routes：起点/拐点/终点，**格子坐标**）
  2. MAA 的瓦片数据（`stage-lib.py` 缓存的 Arknights-Tile-Pos：地形/可部署类型/起终点）
  3. 锚点（入侵点＝route.start，保护点＝route.end）

输出：每格拆成 **3×3 子格**的字符画
  · 地形：`.` 地面(可放近战)  `^` 高台(可放远程)  `#` 不可部署  ` ` 地图外
  · 路线：`*`（把折线栅格化到子格，所以斜线也画得出来）
  · 锚点：`S` 入侵点  `E` 保护点(蓝门)
  · 我方：`@`（留空，运行时填）

⚠️ 两个数据源的行方向是**相反**的：
      MAA 瓦片数据 row0 在**下方**，关卡数据 routes 的 row0 在**上方**
      ⇒ 瓦片行要翻转 `row_flipped = (height-1) - row` 才能和 routes 对上。
  实测校验（0-1）：MAA 的 isStart(3,8) 翻过来 = (2,8) = routes 的起点 ✔；
                   isEnd(2,0) 翻过来 = (3,0) = routes 的终点 ✔。

用法：
  python grid-text.py main_00-01
  python grid-text.py main_00-01 --sub 3      # 每格几种子格（默认 3）
  python grid-text.py main_00-01 --all        # 打印所有路线（默认只打第一条 WALK 路线）
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import importlib.util  # noqa: E402

_sp = importlib.util.spec_from_file_location(
    'fetch_level', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fetch-level.py'))
fetch_level = importlib.util.module_from_spec(_sp)
_sp.loader.exec_module(fetch_level)

TILE_CACHE = 'D:/大肥鱼记忆/游戏/明日方舟/关卡'
CACHE_DIR = fetch_level.CACHE_DIR


def find_tile_file(stage_id):
    """在 MAA 瓦片缓存里找这个 stageId 的文件。"""
    if not os.path.isdir(TILE_CACHE):
        return None
    for f in os.listdir(TILE_CACHE):
        if f.startswith('_'):
            continue
        if stage_id in f and f.endswith('.json'):
            return os.path.join(TILE_CACHE, f)
    return None


def load_tiles(stage_id):
    p = find_tile_file(stage_id)
    if not p:
        return None
    d = json.load(open(p, encoding='utf-8'))
    rows = d.get('tiles') or []
    h = len(rows)
    grid = []
    for r in range(h):
        # 翻转行（瓦片数据 row0 在下方）
        src = rows[h - 1 - r]
        grid.append(src)
    return {'width': d.get('width'), 'height': d.get('height'), 'grid': grid,
            'view': d.get('view'), 'file': os.path.basename(p)}


def terrain_char(t):
    bt = t.get('buildableType')
    if bt == 0:
        return '#'
    if bt == 2:
        return '^'
    return '.'


def raster_route(points, sub, width, height):
    """把格子坐标的折线栅格化到子格。points=[{row,col},...]"""
    cells = set()
    if not points:
        return cells
    # 折线按格子中心连线，细步长采样
    segs = []
    for i in range(len(points) - 1):
        a, b = points[i], points[i + 1]
        segs.append(((a['col'] + 0.5, a['row'] + 0.5), (b['col'] + 0.5, b['row'] + 0.5)))
    for (x1, y1), (x2, y2) in segs:
        n = int(max(abs(x2 - x1), abs(y2 - y1)) * sub * 4) + 2
        for k in range(n + 1):
            x = x1 + (x2 - x1) * k / n
            y = y1 + (y2 - y1) * k / n
            sx = int(x * sub)
            sy = int(y * sub)
            if 0 <= sx < width * sub and 0 <= sy < height * sub:
                cells.add((sx, sy))
    return cells


def render(stage, sub=3, show_all=False):
    lvl = fetch_level.load(stage)
    tiles = load_tiles(stage)
    routes = lvl.get('routes') or []
    walks = [r for r in routes if r.get('motionMode') == 'WALK'] or routes
    picks = walks if show_all else walks[:1]

    if tiles:
        W, H = tiles['width'], tiles['height']
        grid = tiles['grid']
    else:
        # 没有瓦片数据时，用路线里的最大坐标推断尺寸
        mx = max([r['start']['col'] for r in routes] + [r['end']['col'] for r in routes] + [0])
        my = max([r['start']['row'] for r in routes] + [r['end']['row'] for r in routes] + [0])
        W, H = mx + 1, my + 1
        grid = None

    canvas = [[' '] * (W * sub) for _ in range(H * sub)]
    # 地形
    for r in range(H):
        for c in range(W):
            ch = terrain_char(grid[r][c]) if grid and r < len(grid) and c < len(grid[r]) else '.'
            for dy in range(sub):
                for dx in range(sub):
                    canvas[r * sub + dy][c * sub + dx] = ch

    # 路线
    route_no = 0
    for route in picks:
        pts = [route['start']] + (route.get('points') or []) + [route['end']]
        cells = raster_route(pts, sub, W, H)
        for (sx, sy) in cells:
            y, x = sy, sx
            if 0 <= y < len(canvas) and 0 <= x < len(canvas[y]):
                canvas[y][x] = '*'
        route_no += 1

    # 锚点（入侵点/保护点）
    def mark(pos, ch):
        y, x = int(pos['row'] * sub + sub // 2), int(pos['col'] * sub + sub // 2)
        if 0 <= y < len(canvas) and 0 <= x < len(canvas[y]):
            canvas[y][x] = ch

    if picks:
        mark(picks[0]['start'], 'S')
        mark(picks[0]['end'], 'E')

    lines = [''.join(row) for row in canvas]
    if '--space' in sys.argv:
        # 地形留空格，只让路线/锚点显眼（主人 2026-11-19 要的「用空格把位置对应上」）
        lines = [ln.replace('.', ' ').replace('^', ' ') for ln in lines]
    legend = ("图例：'.' 地面  '^' 高台  '#' 不可部署  '*' 路线  'S' 入侵点  'E' 保护点  "
              f"（每格 {sub}×{sub} 子格）")
    return {'stage': stage, 'width': W, 'height': H, 'sub': sub,
            'routes': len(routes), 'walk_routes': len(walks),
            'shown_routes': [p['i'] for p in picks],
            'route_points': [[p['start']] + (p.get('points') or []) + [p['end']] for p in picks],
            'lines': lines, 'legend': legend,
            'tile_file': tiles['file'] if tiles else None}


def main():
    stage = sys.argv[1] if len(sys.argv) > 1 else 'main_00-01'
    sub = 3
    if '--sub' in sys.argv:
        sub = int(sys.argv[sys.argv.index('--sub') + 1])
    show_all = '--all' in sys.argv
    out = render(stage, sub, show_all)
    print(f"# {out['stage']}  {out['width']}×{out['height']} 格"
          f"（每格 {out['sub']}×{out['sub']}） 路线 {out['walk_routes']} 条"
          f"{'（显示全部）' if show_all else '（只显示第 1 条）'}")
    print(f"# 瓦片数据：{out['tile_file'] or '无（用路线坐标推断）'}")
    print()
    width_chars = len(out['lines'][0]) if out['lines'] else 0
    for i, line in enumerate(out['lines']):
        print(f"row{(i // sub):<2d} |{line}|")
    print()
    print(out['legend'])
    print()
    for pts in out['route_points']:
        print('路线: ' + ' → '.join(f"({p['row']},{p['col']})" for p in pts))


if __name__ == '__main__':
    main()
