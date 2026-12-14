import sys, json, os, urllib.request, re, time

CACHE_DIR = 'D:/大肥鱼记忆/游戏/明日方舟/关卡'
INDEX_FILE = os.path.join(CACHE_DIR, '_index.json')
BASE = 'https://ghproxy.net/https://raw.githubusercontent.com/MaaAssistantArknights/MaaAssistantArknights/dev-v2/resource/Arknights-Tile-Pos/'
API = 'https://api.github.com/repos/MaaAssistantArknights/MaaAssistantArknights/git/trees/dev-v2:resource/Arknights-Tile-Pos'

def http_json(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))

def get_index():
    os.makedirs(CACHE_DIR, exist_ok=True)
    if os.path.exists(INDEX_FILE):
        try:
            return json.load(open(INDEX_FILE, encoding='utf-8'))
        except Exception:
            pass
    tree = http_json(API)['tree']
    idx = [{'file': t['path'], 'size': t.get('size', 0)} for t in tree if t['path'].endswith('.json')]
    json.dump(idx, open(INDEX_FILE, 'w', encoding='utf-8'), ensure_ascii=False)
    return idx

def find_file(query):
    idx = get_index()
    q = query.strip().lower().replace(' ', '')
    # 1) 完全按 stageId 前缀（如 a001_01）
    for e in idx:
        if e['file'].lower().startswith(q):
            return e['file']
    # 2) code 在文件名中（如 GT-1 → 需要先查缓存内的 code 映射）
    for e in idx:
        name = os.path.join(CACHE_DIR, e['file'])
        if os.path.exists(name):
            try:
                j = json.load(open(name, encoding='utf-8'))
                if str(j.get('code', '')).lower() == q or str(j.get('name', '')).lower() == q:
                    return e['file']
            except Exception:
                pass
    return None

def fetch(file):
    os.makedirs(CACHE_DIR, exist_ok=True)
    local = os.path.join(CACHE_DIR, file)
    if os.path.exists(local) and os.path.getsize(local) > 100:
        return json.load(open(local, encoding='utf-8'))
    url = BASE + urllib.parse.quote(file)
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
    open(local, 'wb').write(raw)
    return json.loads(raw.decode('utf-8'))

def render(j):
    sym = {0: ' ', 1: '.', 2: 'x'}
    rows = []
    for row in j['tiles']:
        line = ''
        for t in row:
            if t.get('isEnd'): line += 'E'
            elif t.get('isStart'): line += 'S'
            else:
                bt = t.get('buildableType', 0)
                ht = t.get('heightType', 0)
                if bt == 1:
                    line += 'H' if ht == 1 else '.'
                else:
                    line += sym.get(bt, ' ')
        rows.append(line)
    return '\n'.join(rows)

if __name__ == '__main__':
    q = sys.argv[1]
    file = find_file(q)
    if not file:
        print(json.dumps({'ok': False, 'error': f'没找到关卡：{q}'}, ensure_ascii=False)); sys.exit(1)
    j = fetch(file)
    print(json.dumps({'ok': True, 'code': j.get('code'), 'name': j.get('name'), 'stageId': j.get('stageId'),
                      'width': j.get('width'), 'height': j.get('height'),
                      'map': render(j), 'file': file}, ensure_ascii=False))
