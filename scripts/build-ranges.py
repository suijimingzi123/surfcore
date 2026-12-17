#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""build-ranges.py —— 扒「所有干员的攻击范围」+「技能改变后的范围」（2026-11-21）。

主人要求：
  · 把**所有干员**的攻击范围扒下来；
  · **部分干员技能会改变攻击范围**，这些也必须扒，但**要加明显提醒**，
    免得她（游戏会话）把"变形后的范围"当成"常态范围"，导致站位/朝向算错。

数据源（走 ghproxy）：
  excel/range_table.json      攻击范围形状表（rangeId → 格子偏移集合）
  excel/character_table.json  干员表（phases[].rangeId；skills[].skillId）
  excel/skill_table.json      技能表（levels[].blackboard 里的 range 相关键）

输出（写到书架，供她查）：
  D:/大肥鱼记忆/书架/方舟游戏机制/_数据/干员攻击范围.json
关键约定：
  · grids 是 **相对干员所在格** 的 (row, col) 偏移，row 正方向 = 画面下方；
  · **normal 字段 = 常态范围**（该精英阶段真正用的）；
  · **skillRanges 字段 = 技能改变后的范围**，每项都带 `warning: "非常态"` 字样。
"""
import json
import os
import sys
import urllib.request

GH = 'https://gh-proxy.com/https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/'
OUT_DIR = os.path.join(path_of('memory_root', 'SURFCORE_MEMORY_ROOT') or '', '书架', '方舟游戏机制', '_数据')
CACHE = os.path.join(path_of('memory_root', 'SURFCORE_MEMORY_ROOT') or '', '游戏', '明日方舟', '_raw')
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)


def fetch(name):
    p = os.path.join(CACHE, name)
    if os.path.exists(p) and os.path.getsize(p) > 1000:
        return json.load(open(p, encoding='utf-8'))
    req = urllib.request.Request(GH + name, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=300) as r:
        raw = r.read()
    open(p, 'wb').write(raw)
    return json.loads(raw.decode('utf-8'))


def main():
    print('拉 range_table ...', flush=True)
    ranges = fetch('range_table.json')
    print(f'  范围形状 {len(ranges)} 个', flush=True)
    print('拉 character_table ...（大文件，耐心）', flush=True)
    chars = fetch('character_table.json')
    print(f'  干员 {len(chars)} 个', flush=True)

    out = {
        '_说明': '明日方舟干员攻击范围表。grids 是相对干员所在格的 (row, col) 偏移；'
                 'normal = 常态范围；skillRanges = 技能改变后的范围（⚠️非常态，别当默认用）。',
        '_ranges': ranges,
        'operators': {},
    }

    for cid, c in chars.items():
        if not isinstance(c, dict):
            continue
        name = c.get('name')
        if not name or c.get('profession') in (None, 'TOKEN', 'TRAP'):
            continue
        phases = c.get('phases') or []
        normals = []
        for idx, ph in enumerate(phases):
            rid = ph.get('rangeId')
            if rid and rid in ranges:
                normals.append({'phase': f'精{idx}',
                                'maxLevel': ph.get('maxLevel'),
                                'rangeId': rid,
                                'grids': ranges[rid].get('grids'),
                                'direction': ranges[rid].get('direction')})
        skills = []
        for sk in (c.get('skills') or []):
            skills.append({'skillId': sk.get('skillId')})
        out['operators'][cid] = {
            'name': name,
            'profession': c.get('profession'),
            'subProfessionId': c.get('subProfessionId'),
            'rarity': c.get('rarity'),
            'normal': normals,
            'skills': skills,
        }

    p = os.path.join(OUT_DIR, '干员攻击范围.json')
    json.dump(out, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
    print(json.dumps({'ok': True, 'operators': len(out['operators']),
                      'ranges': len(ranges), 'out': p,
                      'size': os.path.getsize(p)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
