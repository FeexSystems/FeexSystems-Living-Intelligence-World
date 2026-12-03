# Author procedural held-pose clips for the AvatarSDK contract rig.
# Imports the already-animated GLB (keeps existing NLA tracks), adds one
# NLA track per pose, exports all animations back to the same GLB.
# Headless: blender -b -P author_avatarsdk_pose_clips.py -- <inout.glb>
#
# Two pose primitives, resolved parent-before-child so children inherit
# ancestor motion:
#   ("d", axis, deg)  — world-axis rotation delta applied to the bone's
#                       rest orientation (used for torso/neck/head)
#   ("v", Vector)     — aim the bone's Y axis (head->tail) at a world
#                       direction via minimal-arc rotation (used for limbs,
#                       whose rest-frame bend axes are unreliable)
# Character faces -Y, up is +Z, right side is -X.

import bpy
import sys
from math import radians
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB = argv[0]
HOLD_FRAMES = 47  # static hold; contract crossfades between states

V = lambda x, y, z: Vector((x, y, z)).normalized()

POSES = {
    # attentive: slight forward lean, head tipped down toward speaker
    "Listen": {
        "chest": [("d", "X", 6)], "neck": [("d", "X", 4)], "head": [("d", "X", 8)],
        "upperarm_L": [("v", V(0.45, -0.25, 0.1))], "forearm_L": [("v", V(0.4, -0.55, -0.3))],
        "upperarm_R": [("v", V(-0.45, -0.25, 0.1))], "forearm_R": [("v", V(-0.4, -0.55, -0.3))],
    },
    # thinking: right hand rises to chin, head tilted down
    "Think": {
        "chest": [("d", "X", 5)], "neck": [("d", "X", 6), ("d", "Z", 6)], "head": [("d", "X", 12), ("d", "Z", 6)],
        "upperarm_R": [("v", V(0.15, -0.35, 0.85))], "forearm_R": [("v", V(-0.15, -0.45, -0.8))],
        "upperarm_L": [("v", V(0.5, -0.3, 0.1))], "forearm_L": [("v", V(0.45, -0.5, -0.35))],
    },
    # inspecting: bent forward, head down, right arm reaching out and down
    "Inspect": {
        "chest": [("d", "X", 18)], "neck": [("d", "X", 10)], "head": [("d", "X", 22)],
        "thigh_L": [("d", "X", 18)], "shin_L": [("d", "X", -28)],
        "thigh_R": [("d", "X", 14)], "shin_R": [("d", "X", -22)],
        "upperarm_R": [("v", V(0.1, -0.75, -0.45))], "forearm_R": [("v", V(0.15, -0.65, -0.55))],
        "upperarm_L": [("v", V(0.55, -0.35, -0.1))], "forearm_L": [("v", V(0.5, -0.5, -0.4))],
    },
    # pointing: right arm extended forward, left arm back, head toward hand
    "Point": {
        "chest": [("d", "X", 5), ("d", "Z", -6)], "neck": [("d", "X", 2)], "head": [("d", "Z", -6)],
        "upperarm_R": [("v", V(-0.05, -0.95, -0.05))], "forearm_R": [("v", V(-0.05, -0.95, -0.1))],
        "upperarm_L": [("v", V(0.4, 0.35, -0.1))], "forearm_L": [("v", V(0.45, 0.3, -0.4))],
        "thigh_R": [("d", "X", 8)], "shin_R": [("d", "X", -10)],
    },
    # speaking: open posture, chin up, both hands raised in open gesture
    "Speak": {
        "chest": [("d", "X", 4)], "neck": [("d", "X", -2)], "head": [("d", "X", -4)],
        "upperarm_L": [("v", V(0.3, -0.7, 0.3))], "forearm_L": [("v", V(0.35, -0.6, -0.4))],
        "upperarm_R": [("v", V(-0.25, -0.7, 0.35))], "forearm_R": [("v", V(-0.3, -0.55, -0.45))],
    },
    # aware: alert — chest open, head up, arms slightly out and forward
    "Aware": {
        "chest": [("d", "X", -6)], "neck": [("d", "X", -3)], "head": [("d", "X", -6)],
        "upperarm_L": [("v", V(0.6, -0.35, 0.15))], "forearm_L": [("v", V(0.55, -0.45, -0.2))],
        "upperarm_R": [("v", V(-0.6, -0.35, 0.15))], "forearm_R": [("v", V(-0.55, -0.45, -0.2))],
    },
    # explaining: torso engaged, right hand gesturing at chest height
    "Explain": {
        "chest": [("d", "X", 6)], "neck": [("d", "X", 3)], "head": [("d", "X", 4)],
        "upperarm_R": [("v", V(0.15, -0.7, 0.5))], "forearm_R": [("v", V(0.1, -0.6, -0.5))],
        "upperarm_L": [("v", V(0.45, -0.5, 0.15))], "forearm_L": [("v", V(0.4, -0.6, -0.3))],
    },
}

AXES = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=GLB)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")

def depth(pb):
    d, p = 0, pb.parent
    while p:
        d += 1
        p = p.parent
    return d

bone_order = sorted(arm.pose.bones, key=depth)

bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="POSE")

for pose_name, specs in POSES.items():
    act = bpy.data.actions.new(pose_name)
    arm.animation_data_create()
    arm.animation_data.action = act

    # reset every bone to rest first — unkeyed channels otherwise keep the
    # previous pose's transforms and contaminate this clip
    bpy.context.scene.frame_set(0)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()

    for f in (0, HOLD_FRAMES):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        world_delta = {}   # bone name -> world-space delta vs rest (4x4)
        world_mat = {}     # bone name -> posed world(armature-space) matrix
        for pb in bone_order:
            spec = specs.get(pb.name)
            if spec is None:
                # unposed bone: rigidly carried by parent's delta
                if pb.parent and pb.parent.name in world_delta:
                    pd = world_delta[pb.parent.name]
                    world_delta[pb.name] = pd
                    world_mat[pb.name] = pd @ pb.bone.matrix_local
                continue
            pd = world_delta.get(pb.parent.name, Matrix.Identity(4)) if pb.parent else Matrix.Identity(4)
            rest = pb.bone.matrix_local
            carried = pd @ rest
            # compose this bone's own adjustment on top of the carry
            adj = Matrix.Identity(4)
            for op in spec:
                if op[0] == "d":
                    adj = Matrix.Rotation(radians(op[2]), 4, AXES[op[1]]) @ adj
                else:  # "v": minimal-arc aim of carried Y axis at desired dir
                    y_cur = (carried @ adj).col[1].xyz.normalized()
                    q = y_cur.rotation_difference(op[1])
                    adj = q.to_matrix().to_4x4() @ adj
            world_delta[pb.name] = pd @ adj
            world_mat[pb.name] = pd @ adj @ rest
            pb.matrix = world_mat[pb.name]
            bpy.context.view_layer.update()
            pb.keyframe_insert("rotation_quaternion", frame=f)

    tr = arm.animation_data.nla_tracks.new()
    tr.name = pose_name
    tr.strips.new(pose_name, 0, act)
    tr.mute = True
    print("posed:", pose_name)

arm.animation_data.action = None
# leave the armature at rest so unkeyed channels evaluate to bind pose
# during NLA_TRACKS export regardless of which pose was authored last
for pb in arm.pose.bones:
    pb.matrix_basis = Matrix.Identity(4)
bpy.context.view_layer.update()
bpy.ops.object.mode_set(mode="OBJECT")
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=GLB,
    export_format="GLB",
    export_yup=True,
    export_apply=True,
    export_animations=True,
    export_animation_mode="NLA_TRACKS",
    export_skins=True,
)
print("DONE", GLB)
