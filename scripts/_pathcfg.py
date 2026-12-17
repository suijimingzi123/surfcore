# SPDX-License-Identifier: MIT
# 本机额外路径配置（local-paths.json 不入库；也可用环境变量覆盖）
import json, os, sys

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def path_of(key, env=None):
    v = os.environ.get(env or ('SURFCORE_' + key.upper()))
    if v:
        return v
    try:
        with open(os.path.join(_BASE, 'local-paths.json'), encoding='utf-8') as f:
            return json.load(f).get(key) or None
    except Exception:
        return None

def add_syspath(key, env=None):
    v = path_of(key, env)
    if v and v not in sys.path:
        sys.path.insert(0, v)
    return v
