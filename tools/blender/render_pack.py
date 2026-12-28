"""整包渲染基准：把 12 颗方壳电芯摆成一个包，用 Cycles 出一张成品图并计时。

用途：判断"桌面版点一下就出高质量图"这条路是否成立——如果一张 1600×1000 的
整包图能在几十秒内出来，那它完全可以做成界面里的一个按钮（本地起 Blender 渲染，
出图后贴回视口），不需要把整个交互内核搬进原生。

跑法：
  Blender -b -noaudio --python tools/blender/render_pack.py -- --samples 48 --res 1600x1000
"""

import os
import sys
import time

import bpy

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
import build_cell as bc  # noqa: E402

T, W = 71.5, 173.9  # 与 src/data/cells.ts 的 LF280K 一致（毫米）
GAP_X, GAP_Y = 1.2, 1.6
COLS, ROWS = 4, 3  # 12 颗：X 向 4 列（厚 71.5），Y 向 3 行（宽 173.9）


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    samples = 48
    res = (1600, 1000)
    out = "docs/blender/pack-12-hero.png"
    for i, a in enumerate(argv):
        if a == "--samples":
            samples = int(argv[i + 1])
        elif a == "--res":
            w, h = argv[i + 1].lower().split("x")
            res = (int(w), int(h))
        elif a == "--out":
            out = argv[i + 1]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.context.scene.collection

    t0 = time.time()
    base = bc.build_prism(coll)
    for i in range(COLS):
        for j in range(ROWS):
            if i == 0 and j == 0:
                continue
            for k in ("body", "cap", "poles"):
                src = base[k]
                n = src.copy()
                n.data = src.data  # 共享网格：12 颗只用一份几何
                n.location = (i * (T + GAP_X), j * (W + GAP_Y), 0.0)
                coll.objects.link(n)
    # 居中到原点
    ox = (COLS - 1) * (T + GAP_X) / 2
    oy = (ROWS - 1) * (W + GAP_Y) / 2
    for o in coll.objects:
        if o.type == "MESH":
            o.location.x -= ox
            o.location.y -= oy
    print(f"[pack] 构建 {COLS * ROWS} 颗用时 {time.time() - t0:.1f}s")

    bc.setup_world()
    cam, target, _floor = bc.setup_render(res=res, samples=samples)

    # 有 GPU 就用 GPU（桌面版真实场景），失败则保持 CPU
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        bpy.context.scene.cycles.device = "GPU"
        print("[pack] 渲染设备 METAL GPU")
    except Exception as e:  # noqa: BLE001
        print("[pack] GPU 不可用，退回 CPU：", e)

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    t1 = time.time()
    bc.render_to(os.path.abspath(out), cam, target, (0.55, -1.0, 0.62), 2350, 95, lens=72)
    dt = time.time() - t1
    print(f"[pack] 渲染 {res[0]}x{res[1]} / {samples} samples 用时 {dt:.1f}s -> {out}")


if __name__ == "__main__":
    main()
