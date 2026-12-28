import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__))))
import bpy
import build_cell as bc

bpy.ops.wm.read_factory_settings(use_empty=True)
coll = bpy.context.scene.collection
objs = bc.build_prism(coll)

sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = 32
sc.cycles.device = "CPU"
sc.render.resolution_x = 700
sc.render.resolution_y = 520
sc.view_settings.view_transform = "AgX"

# 均匀亮环境，完全不用灯
w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.58, 0.62, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 1.0

cam_d = bpy.data.cameras.new("c")
cam = bpy.data.objects.new("c", cam_d)
coll.objects.link(cam)
sc.camera = cam
cam_d.clip_start = 2
cam_d.clip_end = 20000
cam_d.lens = 80
from mathutils import Vector
tgt = bpy.data.objects.new("t", None)
coll.objects.link(tgt)
tgt.location = (0, 0, 108)
c = cam.constraints.new("TRACK_TO")
c.target = tgt
c.track_axis = "TRACK_NEGATIVE_Z"
c.up_axis = "UP_Y"
cam.location = Vector((0, 0, 108)) + Vector((0.8, -1.0, 0.42)).normalized() * 900

for o in objs.values():
    print("obj", o.name, "dims", tuple(round(v, 1) for v in o.dimensions),
          "loc", tuple(round(v, 1) for v in o.location),
          "bbox_z", round(min(v[2] for v in o.bound_box), 1), round(max(v[2] for v in o.bound_box), 1))

sc.render.filepath = os.path.abspath("docs/blender/_debug_env.png")
bpy.ops.render.render(write_still=True)
print("done")
