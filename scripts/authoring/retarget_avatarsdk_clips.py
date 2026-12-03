# Retarget Mixamo clips (Xbot.glb) onto the AvatarSDK contract rig.
# Headless: blender -b -P retarget_avatarsdk_clips.py -- <avatar_contract.glb> <xbot.glb> <out.glb> <srcClip=TrackName> [...]
#
# Delta-rotation retarget per frame (same math as retarget_feex_character.py),
# one NLA track per requested clip so the exporter emits named animations.

import bpy
import sys
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
AVATAR_GLB, XBOT_GLB, DST = argv[0], argv[1], argv[2]
CLIP_SPECS = [a.split("=", 1) for a in argv[3:]]  # [(src_action_substr, track_name)]

MAP = {
    "hips": "mixamorig:Hips",
    "spine": "mixamorig:Spine",
    "chest": "mixamorig:Spine2",
    "neck": "mixamorig:Neck",
    "head": "mixamorig:Head",
    "thigh_L": "mixamorig:LeftUpLeg", "shin_L": "mixamorig:LeftLeg", "foot_L": "mixamorig:LeftFoot",
    "thigh_R": "mixamorig:RightUpLeg", "shin_R": "mixamorig:RightLeg", "foot_R": "mixamorig:RightFoot",
    "clavicle_L": "mixamorig:LeftShoulder", "upperarm_L": "mixamorig:LeftArm",
    "forearm_L": "mixamorig:LeftForeArm", "hand_L": "mixamorig:LeftHand",
    "clavicle_R": "mixamorig:RightShoulder", "upperarm_R": "mixamorig:RightArm",
    "forearm_R": "mixamorig:RightForeArm", "hand_R": "mixamorig:RightHand",
}

# Quaternius Universal Animation Library — Rigify deform skeleton (DEF-*)
RIGIFY_MAP = {
    "hips": "DEF-hips",
    "spine": "DEF-spine.001",
    "chest": "DEF-spine.003",
    "neck": "DEF-neck",
    "head": "DEF-head",
    "thigh_L": "DEF-thigh.L", "shin_L": "DEF-shin.L", "foot_L": "DEF-foot.L",
    "thigh_R": "DEF-thigh.R", "shin_R": "DEF-shin.R", "foot_R": "DEF-foot.R",
    "clavicle_L": "DEF-shoulder.L", "upperarm_L": "DEF-upper_arm.L",
    "forearm_L": "DEF-forearm.L", "hand_L": "DEF-hand.L",
    "clavicle_R": "DEF-shoulder.R", "upperarm_R": "DEF-upper_arm.R",
    "forearm_R": "DEF-forearm.R", "hand_R": "DEF-hand.R",
}

bpy.ops.wm.read_factory_settings(use_empty=True)

# ---- import avatar (our rig + meshes) ----
bpy.ops.import_scene.gltf(filepath=AVATAR_GLB)
our_objects = set(bpy.context.scene.objects)
our_arm = next(o for o in our_objects if o.type == "ARMATURE")
our_meshes = [o for o in our_objects if o.type == "MESH"]
print("our armature:", our_arm.name, "meshes:", len(our_meshes))

# ---- import Xbot (source rig + actions) ----
bpy.ops.import_scene.gltf(filepath=XBOT_GLB)
src_arm = next(o for o in bpy.context.scene.objects
               if o.type == "ARMATURE" and o not in our_objects)
print("src armature:", src_arm.name)

if src_arm.animation_data:
    for tr in src_arm.animation_data.nla_tracks:
        tr.mute = True
src_actions = list(bpy.data.actions)
print("src actions:", [a.name for a in src_actions])

# ---- proportion ratio for hips translation ----
def height_of(mesh_obj):
    pts = [mesh_obj.matrix_world @ Vector(c) for c in mesh_obj.bound_box]
    return max(p.z for p in pts) - min(p.z for p in pts)

src_mesh = next((o for o in bpy.context.scene.objects
                 if o.type == "MESH" and o not in our_objects), None)
H_ours = max(height_of(m) for m in our_meshes)
H_src = height_of(src_mesh) if src_mesh else H_ours
ratio = H_ours / H_src if H_src else 1.0
print("heights ours/src:", round(H_ours, 3), round(H_src, 3), "ratio", round(ratio, 3))

# ---- resolve bone map once (auto-detect Rigify vs Mixamo source) ----
src_names = {b.name for b in src_arm.pose.bones}
active_map = RIGIFY_MAP if "DEF-hips" in src_names else MAP
print("using map:", "rigify" if active_map is RIGIFY_MAP else "mixamo")
resolved = {}
for our_name, want in active_map.items():
    if want in src_names:
        resolved[our_name] = want
    else:
        alt = next((n for n in src_names if want.split(":")[-1].lower() in n.lower()), None)
        if alt:
            resolved[our_name] = alt
print("mapped", len(resolved), "bones")

# ---- bake each requested clip ----
bpy.context.view_layer.objects.active = our_arm
bpy.ops.object.mode_set(mode="POSE")

for src_key, track_name in CLIP_SPECS:
    # prefer exact name match, then substring (avoids 'idle_loop' hitting
    # 'Crouch_Idle_Loop' before 'Idle_Loop')
    match = next((a for a in src_actions if a.name.lower() == src_key.lower()), None) \
        or next((a for a in src_actions if src_key.lower() in a.name.lower()), None)
    if not match:
        print("CLIP NOT FOUND:", src_key, "— skipping")
        continue
    src_arm.animation_data.action = match
    f0, f1 = (int(v) for v in match.frame_range)
    print("clip:", match.name, "->", track_name, "frames", f0, f1)

    act = bpy.data.actions.new(f"AVATAR_Retarget_{track_name}")
    our_arm.animation_data_create()
    our_arm.animation_data.action = act

    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        for our_name, src_name in resolved.items():
            spb = src_arm.pose.bones.get(src_name)
            opb = our_arm.pose.bones.get(our_name)
            if not spb or not opb:
                continue
            src_rest = spb.bone.matrix_local
            src_pose = spb.matrix
            if our_name == "hips":
                # Rotation delta only — hips translation is dropped because
                # armature-space unit conventions differ between sources and
                # produced whole-body drift. Rotation-only keeps the avatar
                # planted at its rest position.
                drot = (src_pose.to_3x3() @ src_rest.to_3x3().inverted()).to_4x4()
                target = drot @ opb.bone.matrix_local
            else:
                drot = (src_pose.to_3x3() @ src_rest.to_3x3().inverted()).to_4x4()
                target = drot @ opb.bone.matrix_local
            opb.matrix = target
            # Force evaluation so child bones read fresh parent poses and
            # keyframe_insert captures the decomposed quaternion, not a
            # stale value from the previous frame.
            bpy.context.view_layer.update()
            # glTF-imported bones use QUATERNION rotation mode — keying
            # rotation_euler produces fcurves that never drive the pose.
            opb.keyframe_insert("rotation_quaternion", frame=f)

    tr = our_arm.animation_data.nla_tracks.new()
    tr.name = track_name
    tr.strips.new(track_name, f0, act)
    tr.mute = True
    print("baked:", track_name)

our_arm.animation_data.action = None

# ---- cleanup: remove source rig/mesh ----
for o in list(bpy.context.scene.objects):
    if o not in our_objects:
        bpy.data.objects.remove(o, do_unlink=True)

bpy.ops.object.mode_set(mode="OBJECT")
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=DST,
    export_format="GLB",
    export_yup=True,
    export_apply=True,
    export_animations=True,
    export_animation_mode="NLA_TRACKS",
    export_skins=True,
)
print("DONE", DST)
