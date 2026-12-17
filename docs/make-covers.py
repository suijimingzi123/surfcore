# -*- coding: utf-8 -*-
"""生成 SurfCore 1.0.1 视频封面（2026-12-14）。B站 16:9。"""
import os
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
FONT_B = 'C:/Windows/Fonts/msyhbd.ttc'
FONT = 'C:/Windows/Fonts/msyh.ttc'
OUT = 'D:/dafeiyu-code/default-workspace/surfcore-main/docs/covers'
os.makedirs(OUT, exist_ok=True)

BG = (10, 17, 30)
ACCENT = (96, 165, 250)
WHITE = (240, 244, 252)
GRAY = (150, 162, 184)

F_BIG = ImageFont.truetype(FONT_B, 88)
F_MID = ImageFont.truetype(FONT_B, 52)
F_SUB = ImageFont.truetype(FONT, 32)
F_SMALL = ImageFont.truetype(FONT, 24)


def base():
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 8], fill=ACCENT)
    return img, d


def center(d, text, y, font, fill):
    w = d.textlength(text, font=font)
    d.text(((W - w) / 2, y), text, font=font, fill=fill)


# 1. 大字标题
img, d = base()
center(d, '给角色一套', 150, F_MID, GRAY)
center(d, '会忘记的记忆', 230, F_BIG, WHITE)
d.line([(W / 2 - 120, 360), (W / 2 + 120, 360)], fill=ACCENT, width=5)
center(d, '五区记忆 · 会忘 · 会复习 · 分得清事实', 400, F_SUB, GRAY)
center(d, 'SurfCore 1.0.1  ·  本地运行  ·  MIT', 600, F_SMALL, GRAY)
img.save(os.path.join(OUT, 'cover-1-忘记.png'))

# 2. 五区图
img, d = base()
d.rectangle([0, 0, W, 8], fill=ACCENT)
center(d, '像人脑一样的记忆', 90, F_MID, WHITE)
regions = [('工作 wm', '刚发生的事', (96, 165, 250)),
           ('情景 em', '经历与对话', (74, 222, 128)),
           ('语义 sm', '长期事实', (251, 191, 36)),
           ('程序 pm', '承诺与约定', (244, 114, 182)),
           ('技能 so', '学会的做法', (167, 139, 250))]
x = 80
for name, desc, color in regions:
    d.rounded_rectangle([x, 250, x + 210, 420], radius=16, outline=color, width=3)
    w = d.textlength(name, font=F_SUB)
    d.text((x + (210 - w) / 2, 300), name, font=F_SUB, fill=color)
    w2 = d.textlength(desc, font=F_SMALL)
    d.text((x + (210 - w2) / 2, 360), desc, font=F_SMALL, fill=GRAY)
    x += 226
center(d, 'SurfCore 1.0.1  ·  给 DSH 插件用的记忆核心', 560, F_SMALL, GRAY)
img.save(os.path.join(OUT, 'cover-2-五区.png'))

# 3. 一句话
img, d = base()
d.rectangle([0, 0, W, 8], fill=ACCENT)
center(d, '它不是把整本记忆', 150, F_MID, WHITE)
center(d, '塞进提示词', 230, F_MID, WHITE)
d.line([(W / 2 - 120, 330), (W / 2 + 120, 330)], fill=ACCENT, width=5)
center(d, '每次只带 196 字，还能记很久', 380, F_SUB, GRAY)
center(d, 'SurfCore 1.0.1 · 本地 · MIT', 600, F_SMALL, GRAY)
img.save(os.path.join(OUT, 'cover-3-196字.png'))

print('封面已生成：', OUT)
