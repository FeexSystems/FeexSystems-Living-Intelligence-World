# Retarget AvatarSDK persona GLB onto the FEEX character contract.
# Headless: blender -b -P retarget_avatarsdk_persona.py -- <in.glb> <out.glb>
#
# Steps: import -> strip junk meshes -> rename bones to contract names ->
# normalize height to 1.9m -> export GLB (morph targets preserved by exporter).

import bpy
import sys
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, DST = argv[0], argv[1]

TARGET_HEIGHT = 1.9

# AvatarSDK joint -> contract joint (null = auxiliary, keep original name)
BONE_MAP = {
    "Hips": "hips",
    "Spine": "spine",
    "Spine2": "chest",
    "Neck": "neck",
    "Head": "head",
    "LeftShoulder": "clavicle_L",
    "LeftArm": "upperarm_L",
    "LeftForeArm": "forearm_L",
    "LeftHand": "hand_L",
    "RightShoulder": "clavicle_R",
    "RightArm": "upperarm_R",
    "RightForeArm": "forearm_R",
    "RightHand": "hand_R",
    "LeftUpLeg": "thigh_L",
    "LeftLeg": "shin_L",
    "LeftFoot": "foot_L",
    "RightUpLeg": "thigh_R",
    "RightLeg": "shin_R",
    "RightFoot": "foot_R",
}

JUNK_MESHES = {"Cube", "Icosphere"}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

scene = bpy.context.scene
arm = next(o for o in scene.objects if o.type == "ARMATURE")
meshes = [o for o in scene.objects if o.type == "MESH"]

# ---- strip junk ----
removed = [o.name for o in meshes if o.name in JUNK_MESHES]
for o in list(meshes):
    if o.name in JUNK_MESHES:
        bpy.data.objects.remove(o, do_unlink=True)
print("removed junk meshes:", removed)
meshes = [o for o in scene.objects if o.type == "MESH"]

# ---- rename bones (edit mode preserves rest pose) ----
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
renamed, missing = [], []
for old, new in BONE_MAP.items():
    eb = arm.data.edit_bones.get(old)
    if eb is None:
        missing.append(old)
    elif new:
        eb.name = new
        renamed.append(f"{old}->{new}")
bpy.ops.object.mode_set(mode="OBJECT")
print("bones renamed:", len(renamed))
if missing:
    print("MISSING SOURCE BONES:", missing)

# ---- normalize height to contract reference (1.9m) ----
dg = bpy.context.evaluated_depsgraph_get()
zs = []
for o in meshes:
    if o.name in JUNK_MESHES:
        continue
    ev = o.evaluated_get(dg)
    for corner in ev.bound_box:
        zs.append((ev.matrix_world @ Vector(corner)).z)
h = max(zs) - min(zs)
scale = TARGET_HEIGHT / h if h else 1.0
print("mesh height:", round(h, 4), "-> scale", round(scale, 4))
if abs(scale - 1.0) > 0.001:
    arm.scale = (scale,) * 3
    # Skinned meshes follow the armature; scale only non-deforming objects.
    for o in scene.objects:
        if o != arm and o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers):
            o.scale = (scale,) * 3

# apply armature scale so exported rest pose is metric-correct
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

# ---- report contract coverage ----
contract = ["hips","spine","chest","neck","head","clavicle_L","upperarm_L","forearm_L","hand_L",
            "clavicle_R","upperarm_R","forearm_R","hand_R",
            "thigh_L","shin_L","foot_L","thigh_R","shin_R","foot_R"]
have = {b.name for b in arm.data.bones}
print("contract joints present:", sum(1 for c in contract if c in have), "/", len(contract))
print("missing contract joints:", [c for c in contract if c not in have])

morph_counts = {o.name: len(o.data.shape_keys.key_blocks) - 1
                for o in meshes if o.data.shape_keys}
print("shape keys:", morph_counts)

# ---- export ----
bpy.ops.export_scene.gltf(
    filepath=DST,
    export_format="GLB",
    export_yup=True,
    export_apply=True,
    export_animations=False,
    export_morph=True,
    export_skins=True,
    export_image_format="AUTO",
)
print("EXPORTED:", DST)
