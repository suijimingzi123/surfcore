#!/usr/bin/env python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
# -*- coding: utf-8 -*-
"""mark-skill-ranges.py —— 标出「哪些技能会改变攻击范围」（2026-11-21）。

主人要求：技能改变后的范围也要扒，但**必须加提醒**，
免得把"变形后的范围"当成常态，站位/朝向算错。

做法（不靠猜）：
  · 拉 excel/skill_table.json；
  · 每个技能的 levels[].blackboard 里，找 key 含 `range` 的项
    （如 range_extend / attack@range / range 等）；
  · 命中的技能 → 用它所属干员的 skills 列表反查是哪个干员；
  · 输出到 干员攻击范围.json 的 operators[*].skillRanges，每项带 ⚠️ warning。
"""
import json
import os
import urllib.request

GH = 'https://gh-proxy.com/https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/'
CACHE = os.path.join(path_of('memory_root', 'SURFCORE_MEMORY_ROOT') or '', '游戏', '明日方舟', '_raw')
OUT_DIR = os.path.join(path_of('memory_root', 'SURFCORE_MEMORY_ROOT') or '', '书架', '方舟游戏机制', '_数据')
TARGET = os.path.join(OUT_DIR, '干员攻击范围.json')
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


def range_keys(skill):
    """从技能各等级的黑板里找 range 相关键。"""
    keys = set()
    for lv in (skill.get('levels') or []):
        for bb in (lv.get('blackboard') or []):
            k = str(bb.get('key') or '')
            if 'range' in k.lower():
                keys.add(k)
    return sorted(keys)


def main():
    print('拉 skill_table ...', flush=True)
    skills = fetch('skill_table.json')
    print(f'  技能 {len(skills)} 个', flush=True)
    data = json.load(open(TARGET, encoding='utf-8'))
    ops = data.get('operators') or {}

    # skillId -> 命中信息
    hit = {}
    for sid, sk in skills.items():
        if not isinstance(sk, dict):
            continue
        ks = range_keys(sk)
        if ks:
            hit[sid] = {'skillName': sk.get('levels', [{}])[0].get('name') or sk.get('skillId'),
                        'rangeKeys': ks}
    print(f'  命中「改范围」技能 {len(hit)} 个', flush=True)

    marked = 0
    for cid, op in ops.items():
        sr = []
        for s in (op.get('skills') or []):
            sid = s.get('skillId')
            if sid in hit:
                sr.append({
                    'skillId': sid,
                    'skillName': hit[sid]['skillName'],
                    'rangeKeys': hit[sid]['rangeKeys'],
                    'warning': '⚠️ 非常态：这是该技能开启/充能期间才有的攻击范围，'
                               '不要把它的格子当成这个干员的默认范围。',
                })
        if sr:
            op['skillRanges'] = sr
            marked += 1
        else:
            op['skillRanges'] = []

    data['_skillRange说明'] = ('operators[*].skillRanges 非空 = 该干员有会改变攻击范围的技能。'
                              '⚠️ 这些范围不是常态：常态永远是 normal 字段。')
    json.dump(data, open(TARGET, 'w', encoding='utf-8'), ensure_ascii=False)
    print(json.dumps({'ok': True, 'operators': len(ops), 'rangeChangingSkills': len(hit),
                      'operatorsWithSkillRange': marked,
                      'size': os.path.getsize(TARGET)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
