# -*- coding: utf-8 -*-
"""吾家影院 桌面端应用图标：B站粉圆角方块 + 白色播放键（与影院站品牌一致）"""
from PIL import Image, ImageDraw

S = 1024          # 超采样画布，最后缩到 512 抗锯齿
R = 230           # 圆角半径（约 22%）
PINK_TOP = (252, 139, 171)   # #FC8BAB
PINK_BOT = (240, 78, 126)    # #F04E7E

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

# 1. 垂直渐变底
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
grad = Image.new("RGBA", (S, S))
gd = ImageDraw.Draw(grad)
for y in range(S):
    gd.line([(0, y), (S, y)], fill=lerp(PINK_TOP, PINK_BOT, y / S) + (255,))

# 2. 圆角方块蒙版
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, S - 1, S - 1], radius=R, fill=255)
img.paste(grad, (0, 0), mask)

# 3. 顶部高光（自上而下逐渐透明的白色柔光，增加立体感，无硬边）
hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hp = hl.load()
for y in range(S):
    t = min(1.0, y / (S * 0.45))
    a = int(52 * (1 - t) ** 2)
    if a <= 0:
        break
    for x in range(S):
        hp[x, y] = (255, 255, 255, a)
img.paste(hl, (0, 0), Image.composite(hl.split()[3], Image.new("L", (S, S), 0), mask))

# 4. 白色播放三角（视觉居中：整体略向右偏移才显得正）
d = ImageDraw.Draw(img)
cx, cy = S * 0.54, S * 0.5
w = S * 0.30      # 三角宽度
h = S * 0.36      # 三角高度
pts = [(cx - w * 0.5, cy - h * 0.5), (cx - w * 0.5, cy + h * 0.5), (cx + w * 0.62, cy)]
# 三角加一点柔和阴影
sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(sh)
sd.polygon([(x + 10, y + 14) for x, y in pts], fill=(120, 20, 50, 70))
img.paste(sh, (0, 0), Image.composite(sh.split()[3], Image.new("L", (S, S), 0), mask))
d.polygon(pts, fill=(255, 255, 255, 255))

# 5. 缩到 512，输出多尺寸 ico
final = img.resize((512, 512), Image.LANCZOS)
final.save(r"E:\chenl\Documents\项目\vue3\个人博客\desktop-app\icon.png")
final.save(
    r"E:\chenl\Documents\项目\vue3\个人博客\desktop-app\icon.ico",
    sizes=[(256, 256), (128, 128), (96, 96), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)],
)
print("icon done")
