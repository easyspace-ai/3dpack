#!/usr/bin/env python3
"""PackForge 方壳电芯建模（Blender headless）

    Blender --background --python tools/blender/build_cell.py -- \
        --out public/models/cell-prism-lf280k.glb --render docs/blender

设计要点
--------
* 单位：1 Blender 单位 = 1 mm，和 Web 端一致；导出 glTF 时 +Z→+Y，正好对上 three 的 Y-up。
* 原点：底面中心（x=0,y=0,z=0），电芯向上长到 z=h。和 src/geo/cellMesh.ts 的
  "原点在底面中心、y 从 0 到 h" 完全一致，可以直接顶替程序化几何做实例化。
* 三个物体 body / cap / poles，对应 Web 端那三个 InstancedMesh 的名字。
* 不跑布尔、不加修改器：所有形体都是"圆角矩形截面沿 Z 堆环"生成的，
  边角靠轮廓收缩做出倒角，这样导出的网格拓扑干净、顶点数可控（实例化 × 上千颗）
  也不会出现布尔留下的细碎三角形和法线接缝。
* 面不共面：膜的侧面比壳体外扩 0.35mm，顶盖比膜内缩，焊道凸出 0.35mm，
  避开了他们之前踩过的共面闪烁（见 experience/coplanar-zfight-fix.md）。
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, "tex")

# ── 型号参数（EVE LF280K，取自 src/data/cells.ts） ──
T = 71.5       # 厚度 x
W = 173.9      # 宽度 y
H = 207.2      # 高度 z
R_CORNER = 9.0  # 立边圆角
TERM_A = 30.0   # 极柱 x 向尺寸
TERM_B = 20.0   # 极柱 y 向尺寸
TERM_GAP = 86.95


# ────────────────────────────────────────────────────────────
# 网格构造
# ────────────────────────────────────────────────────────────
def rounded_rect(hx: float, hy: float, r: float, segs: int = 5) -> list[tuple[float, float]]:
    """圆角矩形轮廓，逆时针，点在 XY 平面内。"""
    r = max(0.02, min(r, hx - 0.02, hy - 0.02))
    cx = [hx - r, -hx + r, -hx + r, hx - r]
    cy = [hy - r, hy - r, -hy + r, -hy + r]
    a0 = [0.0, 90.0, 180.0, 270.0]
    pts: list[tuple[float, float]] = []
    for k in range(4):
        for s in range(segs + 1):
            a = math.radians(a0[k] + 90.0 * s / segs)
            pts.append((cx[k] + r * math.cos(a), cy[k] + r * math.sin(a)))
    # 去掉相邻重复点（segs 相接处角点重合）
    out: list[tuple[float, float]] = []
    for p in pts:
        if not out or (abs(p[0] - out[-1][0]) > 1e-7 or abs(p[1] - out[-1][1]) > 1e-7):
            out.append(p)
    while len(out) > 3 and abs(out[0][0] - out[-1][0]) < 1e-7 and abs(out[0][1] - out[-1][1]) < 1e-7:
        out.pop()
    return out


class Builder:
    """把若干环形堆叠拼成一个网格，带材质槽与盒式投影 UV。"""

    def __init__(self, name: str, hx: float, hy: float, z0: float, z1: float):
        self.name = name
        self.verts: list[tuple[float, float, float]] = []
        self.faces: list[tuple[list[int], int, bool]] = []  # (索引, 材质槽, 平滑)
        self.uvs: list[list[tuple[float, float]]] = []
        self.mats: list[str] = []
        self.bbox = (hx, hy, z0, z1)  # 盒式投影用的三维范围

    def mat(self, name: str) -> int:
        if name in self.mats:
            return self.mats.index(name)
        self.mats.append(name)
        return len(self.mats) - 1

    def _uv_of(self, p: tuple[float, float, float], n: Vector) -> tuple[float, float]:
        hx, hy, z0, z1 = self.bbox
        x, y, z = p
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        if az >= ax and az >= ay:            # 上下面：俯视投影
            u = (x + hx) / (2 * hx)
            v = (y + hy) / (2 * hy)
        elif ax >= ay:                       # 两侧大面：x 向投影（外皮印刷就在这里）
            u = (y + hy) / (2 * hy)
            if n.x < 0:                      # 反面镜像一下，字才不是反的
                u = 1.0 - u
            v = (z - z0) / max(1e-6, (z1 - z0))
        else:                                # 窄面
            u = (x + hx) / (2 * hx)
            v = (z - z0) / max(1e-6, (z1 - z0))
        return (min(1.0, max(0.0, u)), min(1.0, max(0.0, v)))

    def add_face(self, idx: list[int], mat: int, smooth: bool = True):
        p0, p1, p2 = (Vector(self.verts[i]) for i in idx[:3])
        n = (p1 - p0).cross(p2 - p0)
        if n.length < 1e-9:
            return
        n.normalize()
        self.faces.append((idx, mat, smooth))
        self.uvs.append([self._uv_of(self.verts[i], n) for i in idx])

    def stack(self, rings: list[tuple[float, list[tuple[float, float]]]], matfn,
              smooth_sides: bool = True, bottom: bool = False, top: bool = False):
        """rings: [(z, profile)]，相邻环之间连四边形；bottom/top 补端面。"""
        n = len(rings[0][1])
        base = len(self.verts)  # 同一个 Builder 里可能已经堆了别的零件，索引必须从 base 起算
        for z, prof in rings:
            assert len(prof) == n, "堆叠的两个轮廓点数必须一致"
            for x, y in prof:
                self.verts.append((x, y, z))
        for k in range(len(rings) - 1):
            z0, z1 = rings[k][0], rings[k + 1][0]
            for i in range(n):
                j = (i + 1) % n
                i0 = base + k * n + i
                j0 = base + k * n + j
                i1 = base + (k + 1) * n + i
                j1 = base + (k + 1) * n + j
                a = self.verts[i0]
                bb = self.verts[j0]
                c = self.verts[j1]
                d = self.verts[i1]
                # 用真实法线挑材质：大面 vs 窄面/圆角
                nrm = (Vector(bb) - Vector(a)).cross(Vector(c) - Vector(a))
                m = matfn(nrm.normalized()) if callable(matfn) else matfn
                self.add_face([i0, j0, j1, i1], m, smooth_sides)
        if bottom:
            m = matfn(Vector((0, 0, -1))) if callable(matfn) else matfn
            self.add_face(list(range(base + n - 1, base - 1, -1)), m, False)
        if top:
            tb = base + (len(rings) - 1) * n
            m = matfn(Vector((0, 0, 1))) if callable(matfn) else matfn
            self.add_face(list(range(tb, tb + n)), m, False)

    def band(self, prof_out: list[tuple[float, float]], prof_in: list[tuple[float, float]],
             z0: float, z1: float, mat: int, smooth: bool = True):
        """环形（方的"垫圈"）：外轮廓 + 内轮廓，做出凸起的框。"""
        n = len(prof_out)
        assert len(prof_in) == n
        base = len(self.verts)
        for x, y in prof_out:
            self.verts.append((x, y, z0))
        for x, y in prof_out:
            self.verts.append((x, y, z1))
        for x, y in prof_in:
            self.verts.append((x, y, z0))
        for x, y in prof_in:
            self.verts.append((x, y, z1))
        O0, O1, I0, I1 = base, base + n, base + 2 * n, base + 3 * n
        for i in range(n):
            j = (i + 1) % n
            self.add_face([O0 + i, O0 + j, O1 + j, O1 + i], mat, smooth)        # 外墙
            self.add_face([I1 + i, I1 + j, I0 + j, I0 + i], mat, smooth)        # 内墙
            self.add_face([O1 + i, O1 + j, I1 + j, I1 + i], mat, False)         # 顶面
            self.add_face([I0 + i, I0 + j, O0 + j, O0 + i], mat, False)         # 底面

    def cylinder(self, cx: float, cy: float, r: float, z0: float, z1: float, mat: int,
                 segs: int = 28, top: bool = True, side: bool = True):
        base = len(self.verts)
        for z in (z0, z1):
            for s in range(segs):
                a = 2 * math.pi * s / segs
                self.verts.append((cx + r * math.cos(a), cy + r * math.sin(a), z))
        if side:
            for s in range(segs):
                t = (s + 1) % segs
                self.add_face([base + s, base + t, base + segs + t, base + segs + s], mat, True)
        if top:
            self.add_face(list(range(base + segs, base + 2 * segs)), mat, False)

    def box(self, cx: float, cy: float, hx: float, hy: float, z0: float, z1: float,
            matfn, ch: float = 0.5, segs: int = 4, top: bool = True, bottom: bool = False):
        """带倒角的圆角盒（极柱、防爆阀台面都用它）。"""
        ch = min(ch, (z1 - z0) * 0.45, hx * 0.6, hy * 0.6)
        rings = [
            (z0, [(cx + x, cy + y) for x, y in rounded_rect(hx - ch, hy - ch, max(0.6, hx * 0.2), segs)]),
            (z0 + ch, [(cx + x, cy + y) for x, y in rounded_rect(hx, hy, max(0.8, hx * 0.22), segs)]),
            (z1 - ch, [(cx + x, cy + y) for x, y in rounded_rect(hx, hy, max(0.8, hx * 0.22), segs)]),
            (z1, [(cx + x, cy + y) for x, y in rounded_rect(hx - ch, hy - ch, max(0.6, hx * 0.2), segs)]),
        ]
        self.stack(rings, matfn, smooth_sides=True, bottom=bottom, top=top)

    def build(self, coll):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.verts, [], [f[0] for f in self.faces])
        me.update()
        uv = me.uv_layers.new(name="UVMap")
        for pi, (_, _, smooth) in enumerate(self.faces):
            me.polygons[pi].use_smooth = smooth
            me.polygons[pi].material_index = self.faces[pi][1]
            for k, li in enumerate(me.polygons[pi].loop_indices):
                uv.data[li].uv = self.uvs[pi][k]
        for name in self.mats:
            me.materials.append(material(name))
        ob = bpy.data.objects.new(self.name, me)
        coll.objects.link(ob)
        return ob


# ────────────────────────────────────────────────────────────
# 材质（只用 Principled 的基础通道，导出 glTF 后 three 能 1:1 还原）
# ────────────────────────────────────────────────────────────
_mat_cache: dict[str, bpy.types.Material] = {}


def _principled(m: bpy.types.Material):
    for n in m.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    raise RuntimeError("找不到 Principled BSDF")


def _set(node, names: list[str], value):
    for nm in names:
        if nm in node.inputs:
            node.inputs[nm].default_value = value
            return True
    return False


def material(name: str) -> bpy.types.Material:
    if name in _mat_cache:
        return _mat_cache[name]
    spec = {
        "film_label":   dict(base=(0.62, 0.68, 0.82, 1), metal=0.0, rough=0.34, coat=0.55, tex="label_lf280k.png"),
        "film_plain":   dict(base=(0.075, 0.16, 0.46, 1), metal=0.0, rough=0.36, coat=0.5),
        "alu_case":     dict(base=(0.72, 0.74, 0.77, 1), metal=0.96, rough=0.30),
        "alu_cap":      dict(base=(0.74, 0.76, 0.79, 1), metal=0.92, rough=0.34, tex="cap_lf280k.png"),
        "alu_cap_side": dict(base=(0.70, 0.72, 0.75, 1), metal=0.92, rough=0.36),
        "weld":         dict(base=(0.66, 0.68, 0.71, 1), metal=1.0, rough=0.44),
        "nickel":       dict(base=(0.84, 0.86, 0.89, 1), metal=1.0, rough=0.17),
        "insul_red":    dict(base=(0.55, 0.09, 0.06, 1), metal=0.0, rough=0.52),
        "insul_neg":    dict(base=(0.035, 0.045, 0.06, 1), metal=0.0, rough=0.52),
        "hole_dark":    dict(base=(0.10, 0.10, 0.11, 1), metal=0.6, rough=0.55),
    }[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = _principled(m)
    _set(b, ["Base Color"], spec["base"])
    _set(b, ["Metallic"], spec["metal"])
    _set(b, ["Roughness"], spec["rough"])
    if spec.get("coat"):
        _set(b, ["Coat Weight", "Clearcoat"], spec["coat"])
        _set(b, ["Coat Roughness", "Clearcoat Roughness"], 0.16)
    if spec.get("tex"):
        tex = bpy.data.images.load(os.path.join(TEX, spec["tex"]), check_existing=True)
        tex.pack()
        node = m.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = tex
        node.location = (-420, 220)
        m.node_tree.links.new(node.outputs["Color"], b.inputs["Base Color"])
    _mat_cache[name] = m
    return m


# ────────────────────────────────────────────────────────────
# 建模
# ────────────────────────────────────────────────────────────
def build_prism(coll) -> dict[str, bpy.types.Object]:
    hx, hy = T / 2, W / 2
    z_cap0 = H - 4.0          # 盖板底
    z_film1 = H - 6.4         # 膜顶端（露出铝壳肩带）
    z_film0 = 0.9

    # ── body：铝壳 + 热缩膜 ──
    b = Builder("body", hx + 0.4, hy + 0.4, z_film0, z_film1)

    def shell_mat(n: Vector) -> int:
        return b.mat("alu_case")

    # 壳体：底面小倒角，顶部收进盖板下
    b.stack(
        [
            (0.0, rounded_rect(hx - 1.4, hy - 1.4, R_CORNER - 1.2, 6)),
            (0.8, rounded_rect(hx - 0.2, hy - 0.2, R_CORNER, 6)),
            (z_cap0 + 1.2, rounded_rect(hx - 0.2, hy - 0.2, R_CORNER, 6)),
            (z_cap0 + 2.0, rounded_rect(hx - 1.0, hy - 1.0, R_CORNER - 0.8, 6)),
        ],
        shell_mat, bottom=True, top=True,
    )

    # 热缩膜：比壳体大 0.35mm，上下各一道收边（膜的卷边）
    def film_mat(n: Vector) -> int:
        return b.mat("film_label") if abs(n.x) > 0.86 else b.mat("film_plain")

    b.stack(
        [
            (z_film0, rounded_rect(hx - 0.05, hy - 0.05, R_CORNER + 0.05, 6)),
            (z_film0 + 2.2, rounded_rect(hx + 0.35, hy + 0.35, R_CORNER + 0.35, 6)),
            (z_film1 - 2.0, rounded_rect(hx + 0.35, hy + 0.35, R_CORNER + 0.35, 6)),
            (z_film1, rounded_rect(hx + 0.02, hy + 0.02, R_CORNER, 6)),
        ],
        film_mat, bottom=False, top=False,
    )
    body = b.build(coll)

    # ── cap：盖板 + 焊道 + 防爆阀 + 注液孔 ──
    c = Builder("cap", hx, hy, z_cap0, H + 0.9)

    def cap_mat(n: Vector) -> int:
        if n.z > 0.9:
            return c.mat("alu_cap")
        return c.mat("alu_cap_side")

    c.stack(
        [
            (z_cap0, rounded_rect(hx - 1.6, hy - 1.6, R_CORNER - 1.2, 6)),
            (z_cap0 + 0.9, rounded_rect(hx - 0.5, hy - 0.5, R_CORNER - 0.2, 6)),
            (H - 0.9, rounded_rect(hx - 0.5, hy - 0.5, R_CORNER - 0.2, 6)),
            (H, rounded_rect(hx - 1.8, hy - 1.8, R_CORNER - 1.4, 6)),
        ],
        cap_mat, top=True, bottom=True,
    )

    # 激光焊道：盖板顶面沿周一圈凸起的熔痕
    c.band(
        rounded_rect(hx - 2.0, hy - 2.0, R_CORNER - 1.5, 6),
        rounded_rect(hx - 5.4, hy - 5.4, R_CORNER - 4.4, 6),
        H - 0.05, H + 0.42, c.mat("weld"),
    )

    # 防爆阀：居中凸台 + 一道刻痕
    c.box(0.0, 0.0, 19.0, 11.0, H - 0.4, H + 0.62, c.mat("alu_cap_side"), ch=0.5, segs=5, top=True)
    c.box(0.0, 0.0, 18.0, 1.1, H + 0.6, H + 0.86, c.mat("weld"), ch=0.25, segs=2, top=True)

    # 注液孔：凸台 + 封口球
    fy = hy - 24.0
    c.cylinder(0.0, fy, 6.6, H - 0.3, H + 0.85, c.mat("alu_cap_side"), segs=26)
    c.cylinder(0.0, fy, 2.2, H + 0.8, H + 1.12, c.mat("nickel"), segs=16)
    cap = c.build(coll)

    # ── poles：极柱 + 绝缘圈 ──
    p = Builder("poles", hx, hy, H - 0.5, H + 6.4)
    half = TERM_GAP / 2
    for sign, ring_mat, tag in ((1, "insul_red", "plus"), (-1, "insul_neg", "minus")):
        y = sign * half
        # 绝缘垫圈
        p.band(
            rounded_rect(17.2, 12.2, 3.6, 5),
            rounded_rect(14.9, 9.9, 2.8, 5),
            H, H + 1.0, p.mat(ring_mat),
        )
        # 法兰 → 极柱本体
        p.box(0.0, y, 15.0, 10.0, H + 0.2, H + 2.7, p.mat("nickel"), ch=0.6, segs=4, top=True)
        p.box(0.0, y, 13.2, 8.2, H + 2.7, H + 5.4, p.mat("nickel"), ch=0.55, segs=4, top=True)
        # 顶端螺栓座：凸起环 + 中间凹下去的孔
        p.band(
            [(x, y + yy) for x, yy in rounded_rect(13.2, 8.2, 2.8, 4)],
            [(x, y + yy) for x, yy in rounded_rect(9.4, 4.6, 1.6, 4)],
            H + 5.4, H + 5.95, p.mat("nickel"),
        )
        p.box(0.0, y, 9.4, 4.6, H + 5.0, H + 5.5, p.mat("hole_dark"), ch=0.2, segs=3, top=True)
        p.cylinder(0.0, y, 3.1, H + 5.45, H + 5.52, p.mat("hole_dark"), segs=18, side=False)
    poles = p.build(coll)
    return {"body": body, "cap": cap, "poles": poles}


def build_cylinder(coll) -> dict[str, bpy.types.Object]:
    """21700 圆柱：卷边收口 + 三瓣防爆刻线 + 正极凸台。"""
    d, h = 21.2, 70.0
    r = d / 2
    z_cap = h - 2.6

    b = Builder("body", r, r, 0.0, z_cap)
    b.stack(
        [  # 底部卷边 → 罐身 → 顶部收口
            (0.0, _circle(r - 1.2, 40)),
            (0.9, _circle(r - 0.1, 40)),
            (z_cap - 1.6, _circle(r - 0.1, 40)),
            (z_cap, _circle(r - 1.0, 40)),
        ],
        lambda n: b.mat("film_label") if abs(n.z) < 0.9 else b.mat("alu_case"),
        top=True, bottom=True,
    )
    body = b.build(coll)

    c = Builder("cap", r, r, z_cap, h + 2.0)
    c.stack(
        [
            (z_cap - 0.1, _circle(r - 1.0, 40)),
            (z_cap + 0.5, _circle(r - 0.5, 40)),
            (h - 0.6, _circle(r - 0.5, 40)),
            (h, _circle(r - 1.6, 40)),
        ],
        lambda n: c.mat("alu_cap") if n.z > 0.9 else c.mat("alu_cap_side"),
        top=True,
    )
    # 三瓣刻线（防爆阀）
    for k in range(3):
        a = math.radians(90 + 120 * k)
        c.box(math.cos(a) * r * 0.42, math.sin(a) * r * 0.42, 3.6, 0.7, h - 0.1, h + 0.28,
              c.mat("weld"), ch=0.22, segs=2, top=True)
    cap = c.build(coll)

    p = Builder("poles", r, r, h - 0.5, h + 3.0)
    p.cylinder(0.0, 0.0, 3.0, h - 0.2, h + 0.55, p.mat("nickel"), segs=24, side=True)
    p.band(_circle(3.6, 24), _circle(2.6, 24), h + 0.2, h + 1.15, p.mat("insul_red"))
    p.cylinder(0.0, 0.0, 3.0, h + 0.9, h + 1.9, p.mat("nickel"), segs=24)
    poles = p.build(coll)
    return {"body": body, "cap": cap, "poles": poles}


def _circle(r: float, segs: int) -> list[tuple[float, float]]:
    return [(r * math.cos(2 * math.pi * s / segs), r * math.sin(2 * math.pi * s / segs)) for s in range(segs)]


# ────────────────────────────────────────────────────────────
# 渲染
# ────────────────────────────────────────────────────────────
def setup_world(dark=0.012):
    w = bpy.data.worlds.new("studio")
    bpy.context.scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (dark * 0.5, dark * 0.6, dark * 1.0, 1)
    bg.inputs[1].default_value = 1.0


def add_area(name, loc, size, power, rot=(0, 0, 0), color=(1, 1, 1)):
    d = bpy.data.lights.new(name, "AREA")
    d.size = size
    d.energy = power
    d.color = color
    ob = bpy.data.objects.new(name, d)
    ob.location = loc
    ob.rotation_euler = rot
    bpy.context.scene.collection.objects.link(ob)
    return ob


def aim(ob, target):
    c = ob.constraints.new("TRACK_TO")
    c.target = target
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"


def setup_render(res=(1500, 1120), samples=96):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 8
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Medium High Contrast"

    # 地面
    bpy.ops.mesh.primitive_plane_add(size=6000, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.name = "floor"
    fm = bpy.data.materials.new("floor")
    fm.use_nodes = True
    fb = _principled(fm)
    _set(fb, ["Base Color"], (0.10, 0.11, 0.13, 1))
    _set(fb, ["Roughness"], 0.42)
    _set(fb, ["Metallic"], 0.0)
    floor.data.materials.append(fm)

    target = bpy.data.objects.new("target", None)
    bpy.context.scene.collection.objects.link(target)

    add_area("key", (620, -700, 900), 460, 2600, color=(1.0, 0.98, 0.94))
    add_area("fill", (-760, -420, 380), 700, 620, color=(0.86, 0.92, 1.0))
    add_area("rim", (-320, 760, 720), 380, 1500, color=(0.90, 0.95, 1.0))
    add_area("top", (120, 120, 1250), 520, 900)
    for ob in bpy.context.scene.objects:
        if ob.type == "LIGHT":
            aim(ob, target)

    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    aim(cam, target)
    # 场景单位是毫米，默认裁切面 0.1~100 会把电芯切掉，必须放大
    cam_data.clip_start = 2.0
    cam_data.clip_end = 20000.0
    cam_data.lens = 90
    return cam, target, floor


def render_to(path, cam, target, cam_dir, dist, focus_z, lens=90):
    cam.data.lens = lens
    d = Vector(cam_dir).normalized() * dist
    target.location = (0, 0, focus_z)
    cam.location = Vector((0, 0, focus_z)) + d
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("render ->", path)


# ────────────────────────────────────────────────────────────
def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--form", default="prism", choices=["prism", "cyl"])
    ap.add_argument("--out", default="public/models/cell-prism-lf280k.glb")
    ap.add_argument("--render", default="")
    ap.add_argument("--no-export", action="store_true")
    args = ap.parse_args(argv)

    # 空场景
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.context.scene.collection
    objs = build_prism(coll) if args.form == "prism" else build_cylinder(coll)

    tris = sum(len(o.data.polygons) for o in objs.values())
    print(f"[stats] verts={sum(len(o.data.vertices) for o in objs.values())} faces={tris}")

    if not args.no_export:
        out = os.path.abspath(args.out)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        for o in bpy.context.scene.objects:
            o.select_set(o.name in objs)
        bpy.context.view_layer.objects.active = objs["body"]
        bpy.ops.export_scene.gltf(
            filepath=out,
            export_format="GLB",
            use_selection=True,
            export_apply=True,
            export_yup=True,
            export_materials="EXPORT",
            export_image_format="AUTO",
        )
        print("[glb]", out, os.path.getsize(out) // 1024, "KB")

    if args.render:
        outdir = os.path.abspath(args.render)
        os.makedirs(outdir, exist_ok=True)
        setup_world()
        cam, target, _floor = setup_render()
        tag = "prism" if args.form == "prism" else "cyl"
        render_to(os.path.join(outdir, f"{tag}-hero.png"), cam, target,
                  (0.80, -1.0, 0.42), 940, H * 0.52, lens=92)
        render_to(os.path.join(outdir, f"{tag}-cap.png"), cam, target,
                  (0.55, -0.82, 0.62), 545, H * 0.965, lens=100)


if __name__ == "__main__":
    main()
