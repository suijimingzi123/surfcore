#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""layout-from-ocr.py —— 把 OCR 结果变成"名字 → 窗口比例"的布局表。

比手画框 / 手切模板都准：RapidOCR 直接给出每个词的框，框的中心就是点击点，
除以窗口宽高就是比例，换任何窗口尺寸都能用。

用法：
  python layout-from-ocr.py <ocr.json> <screen名> [输出路径]
"""
import json
import sys

# 大厅里能点的东西：名字 → 匹配用的关键词（OCR 可能把字拼错一两个）
WANTED = {
    "终端": ["终端"],
    "编队": ["编队"],
    "干员": ["干员", "角色管理"],
    "采购中心": ["采购中心"],
    "公开招募": ["公开招募"],
    "干员寻访": ["干员寻访"],
    "任务": ["任务"],
    "基建": ["基建"],
    "仓库": ["仓库"],
    "好友": ["好友"],
    "档案": ["档案"],
    "设置": ["设置"],
    "公告": ["公告"],
    "邮件": ["邮件"],
}


def main():
    src = sys.argv[1]
    screen = sys.argv[2] if len(sys.argv) > 2 else "大厅"
    out = sys.argv[3] if len(sys.argv) > 3 else None

    data = json.load(open(src, encoding="utf-8-sig"))
    items = data["items"]
    W, H = data["size"]

    buttons = {}
    for name, keys in WANTED.items():
        best = None
        for it in items:
            t = it["text"].replace(" ", "")
            if any(k in t for k in keys):
                exact = 0 if t == name else 1
                score = (exact, -it["conf"])
                if best is None or score < best_score:
                    best, best_score = it, score
        if best:
            buttons[name] = {
                "ratio": [round(best["cx"] / W, 4), round(best["cy"] / H, 4)],
                "size": [round(best["box"][2] / W, 4), round(best["box"][3] / H, 4)],
                "conf": best["conf"],
                "from": "ocr",
            }

    result = {
        "note": "由 scripts/ocr-rapid.py + layout-from-ocr.py 自动生成：文字是 RapidOCR 读的，框是它给的，比例 = 框中心/窗口尺寸。",
        "ref": [W, H],
        "buttons": buttons,
    }
    text = json.dumps(result, ensure_ascii=False, indent=1)
    if out:
        open(out, "w", encoding="utf-8").write(text)
        print(f"写入 {out}：{len(buttons)} 个按钮（窗口 {W}x{H}）")
    else:
        print(text)


if __name__ == "__main__":
    main()
