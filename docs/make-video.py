# -*- coding: utf-8 -*-
"""生成 SurfCore 1.0 纯文字幻灯片视频（2026-12-14）。
用法：python make-video.py
输出：D:/dafeiyu-code/default-workspace/surfcore-main/docs/SurfCore-1.0-文字版.mp4
"""
import os, subprocess, textwrap
from PIL import Image, ImageDraw, ImageFont

W, H = 1920, 1080
FONT = "C:/Windows/Fonts/msyh.ttc"
FONT_B = "C:/Windows/Fonts/msyhbd.ttc"
OUT_DIR = "D:/dafeiyu-code/default-workspace/surfcore-main/docs/_video_frames"
os.makedirs(OUT_DIR, exist_ok=True)

BG = (11, 18, 32)
ACCENT = (96, 165, 250)
WHITE = (235, 240, 250)
GRAY = (150, 160, 180)
GREEN = (74, 222, 128)
ORANGE = (251, 146, 60)

slides = [
    ("SurfCore 1.0.1", ["给角色一套像人脑一样的记忆", "", "MIT  ·  本地运行  ·  开源"], 7),
    ("功能 · 记忆分五区", [
        "工作记忆 wm   刚刚发生的事，容量小、掉得快",
        "情景记忆 em   经历和对话，按遗忘曲线衰减",
        "语义记忆 sm   长期事实（生日、忌口），不衰减",
        "程序记忆 pm   承诺和约定",
        "技能     so   学会的做法，只增不删",
    ], 9),
    ("功能 · 注入不是塞整本", [
        "每次只带：索引 + 当前用得上的 + 最近的事 + 长期事实",
        "",
        "标准档实测 196 字（旧做法 4000+ 字）",
    ], 8),
    ("功能 · 档位可调", [
        "省 320 字   /   标准 480 字   /   高 720 字",
        "",
        "浮窗里拖一下就换，token 跟着变",
    ], 7),
    ("功能 · 刀", [
        "纯代码整理，不花 token",
        "去重 / 标记休眠 / 抽复盘 / 快照 / 回滚 / 自检 / 预算报告",
    ], 8),
    ("定位 · 记忆用在 QQ", [
        "记忆与思考，主要作用于 QQ 聊天",
        "让角色更像是「记得住、会想」的人，而不是每次都从零开始",
        "",
        "B站 那些功能不是我们做的——我们只做兼容对接",
    ], 9),
    ("社交 · 关系分层", [
        "陌生人 → 熟人 → 朋友 → 亲密 → 挚友",
        "披露深度有门槛：信任 ≥45 才能到亲密，≥70 才到挚友",
        "吵架 −6，安慰 +2.5；长期不说话会慢慢淡",
    ], 9),
    ("书架 · 长期记忆的另一半", [
        "记忆卡记摘要，书架存全文（按书名 / 章节）",
        "现在：5 本、1193 章、58.3 MB",
        "按书名+章节读：毫秒级",
        "关键词检索：有索引 30~50ms；没索引自动退回扫描（慢但能用）",
    ], 10),
    ("使用场景", [
        "长期陪伴   角色记得住你说过的事",
        "多群管理   白名单控制，只回该回的群",
        "B站 UP 主  自动看动态和直播状态",
        "桌面常驻   DSH 最小化时浮窗出来",
        "给别人用   记忆核心独立，按契约接任何数据源",
    ], 9),
    ("消耗 · 实测", [
        "记忆注入    196 字 ≈ 137 tokens（只占单轮 2~5%）",
        "私聊一轮    ≈ 2,750 tokens",
        "群聊一轮    ≈ 6,400 tokens",
        "",
        "按天：私聊 100 轮 ≈ 27 万；群聊 200 轮 ≈ 128 万",
    ], 9),
    ("消耗 · 关键一句", [
        "省/标准/高 只改注入字数（320/480/720）",
        "放进单轮 2,700+ tokens 里几乎看不见",
        "",
        "别指望切省档省钱——账单由轮数 × 上下文决定",
    ], 9),
    ("注意事项 · 本地与联网", [
        "默认全本地：记忆卡、日志、配置都在你电脑上",
        "没有遥测、不上传",
        "只有你主动开的功能才出网（B站 / 搜索 / 更新 / 模型）",
    ], 9),
    ("注意事项 · 数据与花费", [
        "模型要花钱：token 跟档位、对话长度有关",
        "token-watch 按天统计，暴涨会告警",
        "数据文件别乱删：memory-card.json 是唯一真相",
        "动之前先 knife-admin snapshot",
    ], 9),
    ("注意事项 · 环境", [
        "杀软可能误报（读写文件、起子进程），实测 Kaspersky/Defender 放行",
        "SnowLuma 是第三方，不随本项目分发",
        "QQ 风控：不做绕过，只做正常收发",
        "版本兼容：插件按 DSH 0.2/0.3 写，带软兼容检查",
    ], 10),
    ("注意事项 · 1.0 已知限制", [
        "语义记忆目前只允许手动录入（防误判）",
        "技能命中只覆盖技能层",
        "群聊里的事实识别靠规则，会有漏",
        "短消息（<12 字）不进注入",
    ], 10),
    ("安装与协议", [
        "解压 → 配置 config.json → 启动 DSH",
        "文档在 docs/，出问题先看 docs/PITFALLS.md",
        "",
        "MIT 协议，随便改，保留版权声明",
    ], 8),
    ("SurfCore 1.0.1", ["谢谢观看"], 5),
]


def font(path, size):
    return ImageFont.truetype(path, size)


def wrap_cjk(text, fnt, max_w, draw):
    lines, cur = [], ""
    for ch in text:
        test = cur + ch
        if draw.textlength(test, font=fnt) <= max_w:
            cur = test
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


frames = []
for idx, (title, lines, secs) in enumerate(slides):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # 顶部色条
    d.rectangle([0, 0, W, 8], fill=ACCENT)
    # 标题
    ft = font(FONT_B, 84 if idx in (0, len(slides) - 1) else 64)
    tw = d.textlength(title, font=ft)
    d.text(((W - tw) / 2, 150), title, font=ft, fill=WHITE)
    d.line([(W / 2 - 90, 270), (W / 2 + 90, 270)], fill=ACCENT, width=4)

    # 正文
    y = 360
    fb = font(FONT, 40)
    for line in lines:
        if line.strip() == "":
            y += 40
            continue
        wrapped = wrap_cjk(line, fb, W - 320, d)
        for seg in wrapped:
            w = d.textlength(seg, font=fb)
            d.text(((W - w) / 2, y), seg, font=fb, fill=WHITE if not seg.startswith(("省", "注意")) else WHITE)
            y += 58
        y += 6

    # 页码
    fp = font(FONT, 24)
    d.text((60, H - 70), "SurfCore 1.0.1", font=fp, fill=GRAY)
    pg = f"{idx + 1}/{len(slides)}"
    d.text((W - 60 - d.textlength(pg, font=fp), H - 70), pg, font=fp, fill=GRAY)

    path = os.path.join(OUT_DIR, f"frame-{idx:02d}.png")
    img.save(path)
    frames.append((path, secs))

# 用 concat demuxer 生成（每帧停留 secs 秒）
list_path = os.path.join(OUT_DIR, "list.txt")
with open(list_path, "w", encoding="utf-8") as f:
    for path, secs in frames:
        f.write(f"file '{path}'\n")
        f.write(f"duration {secs}\n")
    f.write(f"file '{frames[-1][0]}'\n")

out = "D:/dafeiyu-code/default-workspace/surfcore-main/docs/SurfCore-1.0-文字版.mp4"
cmd = [
    "D:/llama/tools/ffmpeg.exe", "-y",
    "-f", "concat", "-safe", "0", "-i", list_path,
    "-vf", "fps=30,format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    "-movflags", "+faststart",
    out,
]
print("生成视频…")
r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
print("退出码", r.returncode)
if r.returncode != 0:
    print(r.stderr[-2000:])
else:
    print("输出:", out, os.path.getsize(out) // 1024, "KB")
