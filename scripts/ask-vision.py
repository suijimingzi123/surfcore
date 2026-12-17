import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pathcfg import path_of, add_syspath
import json, sys, base64, urllib.request

CFG = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'config.json')
cfg = json.load(open(CFG, encoding="utf-8"))
v = cfg.get("vision") or {}
assert v.get("apiKey"), "no vision apiKey"

img = sys.argv[1]
prompt = sys.argv[2]

b64 = base64.b64encode(open(img, "rb").read()).decode()
models = [v.get("model"), v.get("fallbackModel")]
models = [m for m in models if m]

for model in models:
    body = {
        "model": model,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
            ],
        }],
        "max_tokens": 900,
        "temperature": 0,
    }
    req = urllib.request.Request(
        v["baseUrl"],
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {v['apiKey']}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=int(v.get("timeoutMs", 45000)) / 1000) as r:
            j = json.loads(r.read().decode("utf-8"))
        if "error" in j:
            print(f"[{model}] error: {j['error']}", file=sys.stderr)
            continue
        text = j.get("choices", [{}])[0].get("message", {}).get("content", "")
        print(f"=== model {model} ===\n{text}")
        sys.exit(0)
    except Exception as e:
        print(f"[{model}] failed: {e}", file=sys.stderr)
print("ALL MODELS FAILED", file=sys.stderr)
sys.exit(1)
