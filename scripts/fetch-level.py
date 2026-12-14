#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""fetch-level.py —— 从公开数据源扒「关卡完整数据」（路线 + 波次 + 敌人）。

数据源：Kengxxiao/ArknightsGameData（社区维护的游戏数据仓库）
  zh_CN/gamedata/levels/obt/<章节>/level_<stageId>.json
直连 GitHub 会被墙，所以走 ghproxy.net。

主人 2026-11-19 说的「网站有一整套现在方舟所有地图、所有敌人在什么时候出现、路径是什么」
就是这套数据。用途：
  · **背板**：每关的路线/波次存本地，玩过一次就有了；
  · **校验**：视觉抓到的红线，应当与数据里的某条 route 吻合（起点/终点/拐点）。

用法：
  python fetch-level.py main_00-01          # 查某关
  python fetch-level.py main_00-01 --raw    # 打印原始 routes/waves 摘要
输出：JSON（含 routes 的格子坐标、waves 的波次）
缓存：D:/大肥鱼记忆/游戏/明日方舟/关卡数据/<stageId>.json
"""
import json
import os
import sys
import urllib.request

CACHE_DIR = 'D:/大肥鱼记忆/游戏/明日方舟/关卡数据'
GH = 'https://ghproxy.net/https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/levels/obt/'

# 章节目录猜测：main / activities / etc.
CHAPTER_DIRS = ['main', 'activities', 'sub', 'campaign']


def http_json(url, timeout=60):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def try_fetch(stage_id):
    """按常见目录挨个试，返回 (data, url)。"""
    # stageId 形如 main_00-01 / a001_01 / main_01-07#f#
    sid = stage_id.replace('#f#', '')
    if sid.startswith('main_'):
        files = [f'{GH}main/level_{sid}.json']
    elif sid[:1] == 'a' and '_' in sid:
        # a001_01 -> activities/a001/level_a001_01.json
        act = sid.split('_')[0]
        files = [f'{GH}activities/{act}/level_{sid}.json']
    else:
        files = []
        for d in CHAPTER_DIRS:
            files.append(f'{GH}{d}/level_{sid}.json')
    last = None
    for u in files:
        try:
            return http_json(u), u
        except Exception as e:      # noqa: BLE001
            last = e
    raise RuntimeError(f'抓不到 {stage_id}（最后错误：{last}）')


def simplify(data, stage_id):
    """抽出：地图尺寸、路线（格子坐标）、波次（出怪时间 + 路线/敌人）。"""
    out = {'stageId': stage_id, 'levelId': data.get('levelId'),
           'mapId': data.get('mapId'), 'options': data.get('options')}
    map_data = data.get('mapData') or {}
    out['map'] = {'width': map_data.get('width'), 'height': map_data.get('height'),
                  'matrix': (map_data.get('map') or [])}

    routes = []
    for i, r in enumerate(data.get('routes') or []):
        # 实测结构：checkpoints 是 **list**，每项 {type, time, position:{row,col}, ...}
        cps = r.get('checkpoints') or []
        pts = []
        if isinstance(cps, list):
            for f in cps:
                if isinstance(f, dict) and 'position' in f:
                    p = f['position']
                    pts.append({'row': p.get('row'), 'col': p.get('col'),
                                'type': f.get('type')})
        routes.append({
            'i': i,
            'motionMode': r.get('motionMode'),
            'allowDiagonal': r.get('allowDiagonalMove'),
            'start': r.get('startPosition'),
            'end': r.get('endPosition'),
            'points': pts,
            'pointCount': len(pts),
        })
    out['routes'] = routes

    waves = []
    for wi, w in enumerate(data.get('waves') or []):
        actions = []
        acts = list(w.get('actions') or [])
        for fr in (w.get('fragments') or []):
            acts.extend(fr.get('actions') or [])
        for a in acts:
            act = {'type': a.get('actionType')}
            if a.get('actionType') == 'spawn':
                act.update({
                    'route': a.get('routeIndex'),
                    'enemy': a.get('enemyKey') or a.get('enemyId'),
                    'time': a.get('time'),
                    'preDelay': a.get('preDelay'),
                    'count': a.get('count'),
                    'interval': a.get('interval'),
                })
            elif a.get('actionType') in ('predefined', 'dispatch', 'wave'):
                act['time'] = a.get('time')
            actions.append(act)
        waves.append({'i': wi, 'actions': actions})
    out['waves'] = waves
    out['enemyCount'] = len(data.get('enemies') or [])
    return out


def load(stage_id, force=False):
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, f'{stage_id}.json')
    if os.path.exists(path) and not force:
        try:
            return json.load(open(path, encoding='utf-8'))
        except Exception:           # noqa: BLE001
            pass
    data, url = try_fetch(stage_id)
    simp = simplify(data, stage_id)
    simp['_source'] = url
    json.dump(simp, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    return simp


def main():
    sid = sys.argv[1] if len(sys.argv) > 1 else 'main_00-01'
    force = '--force' in sys.argv
    try:
        d = load(sid, force)
    except Exception as e:          # noqa: BLE001
        print(json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False))
        return
    print(json.dumps({
        'ok': True, 'stageId': d['stageId'], 'levelId': d.get('levelId'),
        'map': {'w': (d.get('map') or {}).get('width'), 'h': (d.get('map') or {}).get('height')},
        'routes': [{k: r[k] for k in ('i', 'motionMode', 'allowDiagonal', 'start', 'end', 'pointCount')}
                   for r in d['routes']],
        'waves': len(d['waves']),
        'spawns': sum(1 for w in d['waves'] for a in w['actions'] if a.get('type') == 'spawn'),
        'source': d.get('_source'),
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
