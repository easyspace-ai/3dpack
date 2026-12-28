#!/usr/bin/env python3
"""把 src/data/cells.ts 里的整库电芯一次性建成 GLB

    /tmp/pfvenv/bin/python tools/blender/build_library.py        # 全库
    /tmp/pfvenv/bin/python tools/blender/build_library.py eve-280 cyl-21700

做三件事：
 1. 逐个型号生成外皮印刷 / 顶盖打标贴图（Pillow，输出到 tools/blender/tex/gen/）
 2. 写一份批量清单（tools/blender/.batch.json）
 3. 启动一次 Blender headless，把清单里的型号全部建完导出到 public/models/cells/

为什么合成一次 Blender 调用：Blender 每次冷启动约 3 秒，26 个型号挨个开会白等一分半；
批处理模式里每颗之间只重建场景，单颗约 0.2 秒。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
CELLS_TS = os.path.join(ROOT, "src", "data", "cells.ts")
OUT_DIR = os.path.join(ROOT, "public", "models", "cells")
TEX_OUT = os.path.join(HERE, "tex", "gen")
BATCH = os.path.join(HERE, ".batch.json")
MANIFEST = os.path.join(OUT_DIR, "manifest.json")

sys.path.insert(0, HERE)
import tex_gen  # noqa: E402

BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"

# P('id', '品牌', '型号', t, w, h, 容量, 电压, 重量, '#rrggbb')
RE_P = re.compile(r"^\s*P\(\s*'([^']+)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,"
                  r"\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*'([^']*)'", re.M)
# C('id', '品牌', '型号', d, h, 容量, 电压, 重量)
RE_C = re.compile(r"^\s*C\(\s*'([^']+)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,"
                  r"\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)", re.M)


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def parse_cells() -> list[dict]:
    src = open(CELLS_TS, encoding="utf-8").read()
    cells: list[dict] = []
    for m in RE_P.finditer(src):
        cid, brand, model, t, w, h, cap, volt, wt, color = m.groups()
        cells.append(dict(id=cid, form="prism", brand=brand, model=model,
                          t=float(t), w=float(w), h=float(h), cap=cap,
                          volt=volt, weight=wt, color=color))
    for m in RE_C.finditer(src):
        cid, brand, model, d, h, cap, volt, wt = m.groups()
        cells.append(dict(id=cid, form="cyl", brand=brand, model=model,
                          t=float(d), w=float(d), h=float(h), cap=cap,
                          volt=volt, weight=wt, color="#2452b8"))
    return cells


def make_textures(c: dict) -> dict:
    """按型号出一套贴图，返回写进清单的文件名（相对 tex/）。"""
    os.makedirs(TEX_OUT, exist_ok=True)
    rel = f"gen/{c['id']}"
    if c["form"] == "prism":
        label = os.path.join(TEX_OUT, f"{c['id']}-label.png")
        cap = os.path.join(TEX_OUT, f"{c['id']}-cap.png")
        tex_gen.label(label, model=c["model"], cap_ah=c["cap"], volt=c["volt"],
                      weight=c["weight"], brand=c["brand"],
                      sub="ENERGY  ·  POWER  SYSTEM", color=hex_rgb(c["color"]),
                      w_mm=c["w"], h_mm=c["h"] - 7.0)
        tex_gen.cap(cap, hx=c["t"] / 2 - 0.6, hy=c["w"] / 2 - 0.6,
                    term_y=max(30.0, c["w"] * 0.5) / 2,
                    model=c["model"], cap_ah=c["cap"], volt=c["volt"])
        return {"label": f"{rel}-label.png", "cap": f"{rel}-cap.png"}
    wrap = os.path.join(TEX_OUT, f"{c['id']}-wrap.png")
    tex_gen.wrap(wrap, model=c["model"], cap_ah=c["cap"], volt=c["volt"],
                 brand=c["brand"], d_mm=c["t"], h_mm=c["h"] - 1.0,
                 color=hex_rgb(c["color"]))
    # 圆柱也给一张顶盖打标（正极端面用），沿用方壳那版观感
    cap = os.path.join(TEX_OUT, f"{c['id']}-cap.png")
    tex_gen.cap(cap, hx=c["t"] / 2, hy=c["t"] / 2, term_y=c["t"] * 0.3,
                model=c["model"], cap_ah=c["cap"], volt=c["volt"])
    return {"wrap": f"{rel}-wrap.png", "cap": f"{rel}-cap.png"}


def main() -> None:
    only = set(sys.argv[1:])
    cells = [c for c in parse_cells() if not only or c["id"] in only]
    if not cells:
        print("没有匹配的电芯", sys.exit(1))

    os.makedirs(OUT_DIR, exist_ok=True)
    specs: list[dict] = []
    for c in cells:
        tex = make_textures(c)
        spec = {
            "id": c["id"],
            "form": c["form"],
            "t": c["t"], "w": c["w"], "h": c["h"],
            "out": os.path.join(OUT_DIR, f"{c['id']}.glb"),
            **tex,
        }
        if c["form"] == "prism":
            spec["rc"] = max(3.0, min(9.0, c["t"] * 0.16))
            spec["term_a"], spec["term_b"] = 30.0, 20.0
            spec["term_gap"] = max(30.0, c["w"] * 0.5)
        specs.append(spec)

    with open(BATCH, "w", encoding="utf-8") as f:
        json.dump(specs, f, ensure_ascii=False, indent=1)

    subprocess.run(
        [BLENDER, "--background", "--python", os.path.join(HERE, "build_cell.py"), "--",
         "--batch", BATCH, "--manifest", MANIFEST],
        check=True,
    )
    print(f"[done] {len(specs)} 颗 -> {OUT_DIR}")


if __name__ == "__main__":
    main()
