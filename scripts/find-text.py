import sys, json
from PIL import Image
import subprocess
import os

path = sys.argv[1]
query = sys.argv[2]
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 3.0
out_json = sys.argv[4] if len(sys.argv) > 4 else None

TESS = r'C:\Program Files\Tesseract-OCR\tesseract.exe'
img = Image.open(path).convert('RGB')
if scale != 1:
    img = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
tmp = path + f'.x{scale}.png'
img.save(tmp)
base = tmp[:-4]
subprocess.run([TESS, tmp, base, '-l', 'chi_sim_best+eng', '--psm', '11', 'tsv'],
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
tsv = base + '.tsv'

hits = []
try:
    rows = open(tsv, encoding='utf-8').read().replace('\r', '').split('\n')
    header = rows[0].split('\t')
    idx = {n: i for i, n in enumerate(header)}
    for line in rows[1:]:
        c = line.split('\t')
        if len(c) < 12 or c[idx['level']] != '5':
            continue
        text = c[idx['text']].strip()
        if not text:
            continue
        if query.lower() in text.lower() or text.lower() in query.lower():
            left = float(c[idx['left']]); top = float(c[idx['top']])
            w = float(c[idx['width']]); h = float(c[idx['height']])
            hits.append({'text': text,
                         'x': int((left + w / 2) / scale),
                         'y': int((top + h / 2) / scale),
                         'conf': float(c[idx['conf']])})
except Exception as e:
    print(json.dumps({'error': str(e)}, ensure_ascii=False))

for f in (tmp, tsv):
    try: os.remove(f)
    except Exception: pass

print(json.dumps({'query': query, 'count': len(hits), 'hits': hits[:8]}, ensure_ascii=False))
if out_json:
    json.dump({'query': query, 'hits': hits}, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
