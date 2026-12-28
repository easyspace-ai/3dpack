#!/usr/bin/env python3
"""PackForge 电芯贴图生成（离线跑一次，产物被 Blender 建模脚本引用）

用 Pillow 生成两张图：
  label_lf280k.png  方壳电芯外皮印刷（贴在宽面 173.9×201 mm 上，正反面共用，反面 UV 镜像）
  cap_lf280k.png    顶盖激光打标（二维码 + 型号 + 正负极标记 + 拉丝纹理）

坐标约定：图片 u=0 在左、v=0 在**下**。Blender 把 UV(0,0) 映射到图片左下角，
所以图片按正常方向（文字正着）保存即可，不要再翻转，否则字会倒过来。
"""
from __future__ import annotations

import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "tex")

FONT_DIRS = [
    "/System/Library/Fonts",
    "/System/Library/Fonts/Supplemental",
    "/Library/Fonts",
]
LATIN_BOLD = ["HelveticaNeue.ttc", "Helvetica.ttc", "Arial Bold.ttf", "Arial.ttf"]
LATIN_BOOK = ["HelveticaNeue.ttc", "Helvetica.ttc", "Arial.ttf"]
MONO = ["SFNSMono.ttf", "Menlo.ttc", "Courier New Bold.ttf"]


def font(names: list[str], size: int) -> ImageFont.FreeTypeFont:
    for d in FONT_DIRS:
        for n in names:
            p = os.path.join(d, n)
            if os.path.exists(p):
                try:
                    return ImageFont.truetype(p, size)
                except OSError:
                    continue
    return ImageFont.load_default(size)


def vgrad(w: int, h: int, stops: list[tuple[float, tuple[int, int, int]]]) -> Image.Image:
    """竖直渐变（stops 的 0 在顶部）。"""
    img = Image.new("RGB", (1, h))
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1:
                k = (t - t0) / max(1e-6, (t1 - t0))
                px[0, y] = tuple(int(c0[j] + (c1[j] - c0[j]) * k) for j in range(3))
                break
    return img.resize((w, h), Image.NEAREST)


def qr_block(draw: ImageDraw.ImageDraw, x: int, y: int, size: int, rng: random.Random, fg, bg) -> None:
    """画一块"看起来像二维码"的定位块：三个角有定位符，中间随机模块。

    不追求真能扫，只是让远处看着有信息密度（真能扫的码在 demo 里没意义）。
    """
    n = 21
    m = size / n
    draw.rectangle([x, y, x + size, y + size], fill=bg)
    for r in range(n):
        for c in range(n):
            in_finder = (r < 7 and c < 7) or (r < 7 and c >= n - 7) or (r >= n - 7 and c < 7)
            if in_finder:
                continue
            if rng.random() < 0.46:
                draw.rectangle([x + c * m, y + r * m, x + (c + 1) * m, y + (r + 1) * m], fill=fg)
    for ox, oy in [(0, 0), (n - 7, 0), (0, n - 7)]:
        draw.rectangle(
            [x + ox * m, y + oy * m, x + (ox + 7) * m, y + (oy + 7) * m], fill=fg
        )
        draw.rectangle(
            [x + (ox + 1) * m, y + (oy + 1) * m, x + (ox + 6) * m, y + (oy + 6) * m], fill=bg
        )
        draw.rectangle(
            [x + (ox + 2) * m, y + (oy + 2) * m, x + (ox + 5) * m, y + (oy + 5) * m], fill=fg
        )


def barcode(draw: ImageDraw.ImageDraw, x: int, y: int, w: int, h: int, rng: random.Random, fg) -> None:
    cx = x
    while cx < x + w:
        bw = max(2, int(w * rng.choice([0.006, 0.008, 0.012, 0.016])))
        gap = max(1, int(bw * 0.7))
        if rng.random() < 0.82:
            draw.rectangle([cx, y, cx + bw, y + h], fill=fg)
        cx += bw + gap


def _tint(color: tuple[int, int, int], k: float) -> tuple[int, int, int]:
    return tuple(max(0, min(255, int(c * k))) for c in color)


def label(path: str, model: str, cap_ah: str, volt: str, weight: str,
          brand: str, sub: str, color=(28, 74, 176),
          w_mm: float = 173.9, h_mm: float = 201.2) -> None:
    """方壳电芯外皮印刷。尺寸按宽面实际毫米数算比例，26 种电芯共用这一套版式。"""
    W = 1760
    H = int(round(W * h_mm / w_mm))
    img = vgrad(
        W,
        H,
        [
            (0.0, _tint(color, 0.62)),
            (0.18, _tint(color, 1.06)),
            (0.52, _tint(color, 1.10)),
            (0.86, _tint(color, 0.86)),
            (1.0, _tint(color, 0.58)),
        ],
    )
    d = ImageDraw.Draw(img, "RGBA")

    # 膜卷反光：斜向一道很淡的高光，让大面不是死板的一块色
    gloss = Image.new("L", (W, H), 0)
    gd = ImageDraw.Draw(gloss)
    gd.polygon([(0, 0), (W * 0.55, 0), (W * 0.1, H), (0, H)], fill=42)
    gloss = gloss.filter(ImageFilter.GaussianBlur(W * 0.09))
    img = Image.composite(Image.new("RGB", (W, H), (120, 160, 235)), img, gloss)
    d = ImageDraw.Draw(img, "RGBA")

    # 顶部一条深色收边（膜的热封带）
    d.rectangle([0, 0, W, int(H * 0.028)], fill=(12, 26, 62, 210))
    d.rectangle([0, int(H * 0.028), W, int(H * 0.031)], fill=(90, 130, 210, 120))
    # 底部折边阴影
    d.rectangle([0, int(H * 0.975), W, H], fill=(8, 18, 44, 190))

    white = (246, 250, 255, 255)
    dim = (206, 222, 245, 190)

    # ── 品牌块 ──
    bx, by, bw, bh = int(W * 0.09), int(H * 0.075), int(W * 0.19), int(W * 0.19)
    f_logo = font(LATIN_BOLD, int(bw * 0.44))
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=int(bw * 0.14), fill=(250, 252, 255, 240))
    f_logo2 = font(LATIN_BOLD, int(bw * 0.42 if len(brand) <= 4 else bw * 0.30))
    d.text((bx + bw / 2, by + bh * 0.5), brand, font=f_logo2, fill=(22, 60, 146, 255), anchor="mm")
    # 品牌字下面一行小字
    d.text(
        (bx, by + bh + int(H * 0.012)),
        sub,
        font=font(LATIN_BOOK, int(W * 0.0165)),
        fill=dim,
        anchor="lt",
    )

    # ── 型号 ──
    f_model = font(LATIN_BOLD, int(W * 0.115))
    f_model2 = font(LATIN_BOLD, int(W * (0.115 if len(model) <= 8 else 0.085)))
    d.text((W * 0.09, H * 0.375), model, font=f_model2, fill=white, anchor="ls")

    # ── 规格 ──
    f_spec = font(LATIN_BOOK, int(W * 0.042))
    lines = [
        ("LiFePO4  Prismatic Cell", 0.437, white),
        (f"{volt} V        {cap_ah} Ah", 0.497, white),
        (f"{weight} kg        ESS Grade", 0.554, dim),
    ]
    for txt, yy, col in lines:
        d.text((W * 0.09, H * yy), txt, font=f_spec, fill=col, anchor="ls")

    # ── 细线分隔 ──
    d.rectangle(
        [W * 0.09, H * 0.585, W * 0.56, H * 0.585 + max(2, int(H * 0.0016))],
        fill=(255, 255, 255, 90),
    )

    # ── 二维码：白底深模块（印在膜上的码是白底深点，直接印在蓝底上会糊成方块） ──
    qr = int(W * 0.21)
    qx, qy = int(W * 0.68), int(H * 0.375)
    pad = int(qr * 0.06)
    d.rounded_rectangle([qx - pad, qy - pad, qx + qr + pad, qy + qr + pad],
                        radius=int(qr * 0.06), fill=(248, 250, 255, 238))
    qr_block(d, qx, qy, qr, random.Random(20241228), (26, 58, 132, 255), (248, 250, 255, 24))

    # ── 条码 + 批号 ──
    barcode(d, int(W * 0.09), int(H * 0.66), int(W * 0.34), int(H * 0.085), random.Random(7), (250, 252, 255, 210))
    d.text(
        (W * 0.09, H * 0.765),
        f"P/N  {model}-{volt}V-{cap_ah}Ah",
        font=font(MONO, int(W * 0.0195)),
        fill=dim,
        anchor="lt",
    )
    d.text(
        (W * 0.09, H * 0.797),
        "S/N  2412 1218 0431",
        font=font(MONO, int(W * 0.0195)),
        fill=dim,
        anchor="lt",
    )

    # ── 极性提示（右下角） ──
    d.text((W * 0.79, H * 0.905), "+", font=font(LATIN_BOLD, int(W * 0.085)), fill=(240, 90, 70, 210), anchor="mm")
    d.text((W * 0.87, H * 0.905), "−", font=font(LATIN_BOLD, int(W * 0.085)), fill=(235, 242, 255, 200), anchor="mm")

    # ── 细白边框 ──
    d.rounded_rectangle(
        [W * 0.055, H * 0.055, W * 0.945, H * 0.945],
        radius=int(W * 0.01),
        outline=(255, 255, 255, 46),
        width=max(2, int(W * 0.0018)),
    )

    img.save(path)
    print("label ->", path, img.size)


def brushed_layer(w: int, h: int, rng: random.Random, strength: int = 10) -> Image.Image:
    """拉丝：横向细长的噪声线。"""
    layer = Image.new("L", (w, h), 128)
    d = ImageDraw.Draw(layer)
    for _ in range(int(h * 0.55)):
        y = rng.randrange(h)
        x0 = rng.randrange(-w // 4, w)
        x1 = x0 + rng.randrange(w // 6, w // 2)
        v = 128 + rng.randint(-strength, strength)
        d.line([(x0, y), (x1, y)], fill=v, width=1)
    return layer.filter(ImageFilter.GaussianBlur(0.6))


def cap(path: str, hx: float, hy: float, term_y: float,
        model: str = "LF280K", cap_ah: str = "280", volt: str = "3.2") -> None:
    """顶盖。hx/hy 是盖板半尺寸（mm），term_y 是极柱中心 y（mm）。"""
    W, H = 720, 1760  # 70.3 × 172.7 mm 大致同比例
    rng = random.Random(11)
    img = vgrad(W, H, [(0.0, (176, 180, 186)), (0.45, (192, 196, 202)), (1.0, (170, 174, 181))])
    # 拉丝叠上去
    br = brushed_layer(W, H, rng, 9)
    img = Image.blend(img, Image.merge("RGB", (br, br, br)), 0.16)
    d = ImageDraw.Draw(img, "RGBA")

    def uv(x_mm: float, y_mm: float) -> tuple[float, float]:
        return ((x_mm + hx) / (2 * hx) * W, (y_mm + hy) / (2 * hy) * H)

    # 盖板四周的焊道（真实激光焊有一圈发亮的熔痕），几何上还有一圈凸台，这里只做色差
    d.rounded_rectangle(
        [W * 0.03, H * 0.012, W * 0.97, H * 0.988],
        radius=int(W * 0.09),
        outline=(206, 210, 216, 120),
        width=int(W * 0.018),
    )

    # 打标区：二维码 + 型号 + 规格（放在负极一侧的空白带 y≈-56..-86）
    qr = int(W * 0.185)
    qx, qy = uv(-30, -56.0)
    qr_block(d, int(qx), int(qy - qr), qr, rng, (86, 92, 100, 235), (188, 192, 198, 255))

    d.text(
        uv(-30, -75.0),
        model,
        font=font(MONO, int(W * 0.058)),
        fill=(92, 98, 106, 220),
        anchor="ls",
    )
    d.text(
        uv(-30, -81.5),
        f"{volt}V {cap_ah}Ah  ESS",
        font=font(MONO, int(W * 0.036)),
        fill=(104, 110, 118, 190),
        anchor="ls",
    )

    # 极柱旁的极性丝印（红色 + / 深灰 −），位置对齐极柱
    px, py = uv(-24, term_y)
    d.text((px, py), "+", font=font(LATIN_BOLD, int(W * 0.11)), fill=(190, 62, 46, 235), anchor="mm")
    nx, ny = uv(-24, -term_y)
    d.text((nx, ny), "−", font=font(LATIN_BOLD, int(W * 0.11)), fill=(76, 82, 90, 235), anchor="mm")

    # 注液孔周围的环形打标
    fx, fy = uv(0, hy - 22)
    r = W * 0.055
    d.ellipse([fx - r, fy - r, fx + r, fy + r], outline=(150, 154, 160, 150), width=max(2, int(W * 0.008)))

    img.save(path)
    print("cap ->", path, img.size)


def wrap(path: str, model: str, cap_ah: str, volt: str, brand: str,
         d_mm: float = 21.2, h_mm: float = 66.0, color=(28, 74, 176)) -> None:
    """圆柱电芯的外皮印刷：沿圆周平铺，罐身绕两圈（建模脚本里 uv_cyl=2）。

    布局按"圆周展开图"设计：两段重复的品牌区 + 一段规格区 + 上下收边。
    """
    circ = math.pi * d_mm
    W = 1200
    H = int(round(W * h_mm / circ))
    img = vgrad(W, H, [
        (0.0, _tint(color, 0.55)),
        (0.10, _tint(color, 0.95)),
        (0.50, _tint(color, 1.08)),
        (0.90, _tint(color, 0.92)),
        (1.0, _tint(color, 0.55)),
    ])
    d = ImageDraw.Draw(img, "RGBA")
    white = (246, 250, 255, 255)
    dim = (208, 224, 246, 190)

    # 上下收边（卷封带）
    d.rectangle([0, 0, W, int(H * 0.045)], fill=(10, 22, 54, 200))
    d.rectangle([0, int(H * 0.955), W, H], fill=(10, 22, 54, 200))

    # 绕两圈 → 画两组
    for k in range(2):
        x0 = W * (0.02 + 0.5 * k)
        f_brand = font(LATIN_BOLD, int(W * 0.045))
        d.text((x0 + W * 0.03, H * 0.28), brand, font=f_brand, fill=white, anchor="lt")
        f_model = font(LATIN_BOLD, int(W * 0.058))
        d.text((x0 + W * 0.03, H * 0.42), model, font=f_model, fill=white, anchor="lt")
        f_spec = font(LATIN_BOOK, int(W * 0.026))
        d.text((x0 + W * 0.03, H * 0.56), f"{volt}V  {cap_ah}Ah", font=f_spec, fill=dim, anchor="lt")
        d.text((x0 + W * 0.03, H * 0.63), "Li-ion  Rechargeable", font=f_spec, fill=dim, anchor="lt")
        # 一条高光斜带，让罐身在斜光下有反光层次
        d.polygon([(x0 + W * 0.30, H * 0.10), (x0 + W * 0.38, H * 0.10),
                   (x0 + W * 0.20, H * 0.90), (x0 + W * 0.12, H * 0.90)],
                  fill=(255, 255, 255, 16))

    # 极性提示
    d.text((W * 0.47, H * 0.16), "+", font=font(LATIN_BOLD, int(W * 0.05)),
           fill=(240, 96, 76, 230), anchor="mm")

    img.save(path)
    print("wrap ->", path, img.size)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    label(os.path.join(OUT, "label_lf280k.png"))
    cap(os.path.join(OUT, "cap_lf280k.png"), 35.15, 86.35, 43.475)
