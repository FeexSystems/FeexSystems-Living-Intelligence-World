# FEEX-SORL env-assets — staged-.blend -> GLB export (spec
# .claude/specs/feex-sorl-env-assets, Phase 3).
#
#   blender -b --python export_feex_sorl_env_glb.py -- \
#       --map scripts/authoring/env-extraction-map.json \
#       --staging assets/feex-sorl/env/staging \
#       --glb-out assets/feex-sorl/env/staging/glb
#
# For every extraction-map asset whose staged .blend exists (status ok in
# the donor's extraction-report.json): open the staged file, rename nodes
# to <kind>/<assetId>/<sourceName> for inspector provenance, export a GLB
# mirroring the map's `output` path, and write a <name>.manifest.json
# sidecar carrying donor/licenseId/verts/tris/materials + report linkage.
# Never overwrites an existing GLB (versioned-path convention).

import bpy
import json
import os
import sys


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"map": None, "staging": None, "glb_out": None}
    for i, a in enumerate(argv):
        if a in ("--map", "--staging", "--glb-out") and i + 1 < len(argv):
            out[a[2:].replace("-", "_")] = argv[i + 1]
    return out


def count_tris():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for obj in bpy.data.objects:
        if obj.type != 'MESH':
            continue
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        ev.to_mesh_clear()
    return tris


def export_glb(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,          # applies DECIMATE modifiers
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_extras=True,
    )


def load_reports(staging):
    """assetId -> extraction record, across all donor report files."""
    recs = {}
    for donor in os.listdir(staging):
        rp = os.path.join(staging, donor, "extraction-report.json")
        if not os.path.isfile(rp):
            continue
        with open(rp, "r", encoding="utf-8") as f:
            for a in json.load(f).get("assets", []):
                recs[a["assetId"]] = a
    return recs


def main():
    args = parse_args()
    if not all(args.values()):
        print("ERROR: --map --staging --glb-out all required", file=sys.stderr)
        sys.exit(2)
    with open(args["map"], "r", encoding="utf-8") as f:
        geomap = json.load(f)
    reports = load_reports(args["staging"])

    exported, skipped = [], []
    for asset in geomap.get("assets", []):
        aid = asset["id"]
        rec = reports.get(aid)
        staged = os.path.join(args["staging"], asset["donor"], f"{aid}.blend")
        if not rec or rec.get("status") != "ok" or not os.path.isfile(staged):
            skipped.append({"assetId": aid, "reason": "no ok staged blend"})
            continue

        rel_out = asset["output"]  # e.g. env/corridors/sorl-corridor-module-sc1.glb
        glb_path = os.path.join(args["glb_out"], rel_out)
        # Skip only when the GLB is NEWER than its staged .blend — a stale
        # GLB from a previous extraction must never shadow fresh geometry.
        if os.path.exists(glb_path) and \
                os.path.getmtime(glb_path) >= os.path.getmtime(staged):
            print(f"[export] SKIP fresh {glb_path}")
            skipped.append({"assetId": aid, "reason": "output fresh"})
            continue

        bpy.ops.wm.open_mainfile(filepath=staged)

        # Node naming for inspector provenance: <zone|kind>/<assetId>/<src>
        prefix = f"{asset.get('zoneId') or asset['kind']}/{aid}"
        for ob in bpy.data.objects:
            short = ob.name.split("__", 1)[-1].rsplit(".", 1)[0] \
                if "__" in ob.name else ob.name
            ob.name = f"{prefix}/{short}"

        export_glb(glb_path)
        tris = count_tris()
        mats = sorted({m.name for m in bpy.data.materials if m.users})

        sidecar = {
            "assetId": aid,
            "kind": asset["kind"],
            "zoneId": asset.get("zoneId"),
            "donor": asset["donor"],
            "donorSha256": rec.get("donorSha256"),
            "licenseId": asset.get("licenseId"),
            "reviewStatus": asset.get("reviewStatus"),
            "glb": rel_out.replace("\\", "/"),
            "glbBytes": os.path.getsize(glb_path),
            "triangles": tris,
            "vertexTotal": rec.get("vertexTotal"),
            "materials": mats,
            "maxTriangles": asset.get("maxTriangles"),
            "maxBytes": asset.get("maxBytes"),
            "extractionReport": f"staging/{asset['donor']}/extraction-report.json",
            # feex-sorl-env-fit: resolved transform record (policy/scale/
            # translate/crop/localBoundsAfter/manifestHash) when the
            # normalization stage ran; null on the legacy targetSize path.
            "normalization": rec.get("normalization"),
        }
        mpath = glb_path + ".manifest.json"
        with open(mpath, "w", encoding="utf-8") as f:
            json.dump(sidecar, f, indent=1)
        exported.append({"assetId": aid, "glb": rel_out, "bytes": sidecar["glbBytes"], "tris": tris})
        print(f"[export] {aid} -> {rel_out} ({sidecar['glbBytes']}B, {tris} tris)")

    summary = {"exported": exported, "skipped": skipped}
    spath = os.path.join(args["glb_out"], "export-summary.json")
    os.makedirs(args["glb_out"], exist_ok=True)
    with open(spath, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=1)
    print(f"[export] {len(exported)} GLBs, {len(skipped)} skipped -> {spath}")


if __name__ == "__main__":
    main()
