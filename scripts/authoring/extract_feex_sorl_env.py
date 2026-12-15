# FEEX-SORL env-assets — headless whitelist extraction (spec
# .claude/specs/feex-sorl-env-assets, Phase 2).
#
# Deterministic Blender 5.3.1 headless script (headless-safe):
#   blender -b <donor.blend> --python extract_feex_sorl_env.py -- \
#       --map scripts/authoring/env-extraction-map.json \
#       --donor <donor-key> \
#       --out assets/feex-sorl/env/staging/<donor-key>/
#
# Per map asset targeting --donor: resolve whitelist selectors
# (objects + recursive collections), apply MESH-type + global-exclusion
# second filter, duplicate into a clean staged scene, normalize scale
# to meters / targetSize, decimate-collapse to <=95% of vertexBudget,
# assign baked-palette materials (or keep source materials for
# runtime-prop), write <asset-id>.blend + extraction-report.json.
# Whitelist-only: nothing outside selectors is ever duplicated.
# Fail-closed: a selector resolving zero objects fails that asset with
# the named selector in the report — never a silent partial extract.

import bpy
import fnmatch
import hashlib
import json
import os
import sys
from mathutils import Vector

DONOR_FILES = {
    "space-corridor": "space-corridor.blend",
    "space-corridor-v2": "space-corridor-volume-2.blend",
    "sciroom2": "sciroom2.blend",
    "office-building": "office-building.blend",
    "gamerhacker-room": "gamerhacker-room.blend",
}

# Noir palette slots (design.md §Materials — hex values are contract).
PALETTE = {
    "M_SORL_Panel":    {"hex": (0.227, 0.227, 0.220), "rough": 0.9,  "metal": 0.0, "emit": 0.0},
    "M_SORL_Titanium": {"hex": (0.416, 0.416, 0.408), "rough": 0.6,  "metal": 0.8, "emit": 0.0},
    "M_SORL_Alu":      {"hex": (0.604, 0.604, 0.588), "rough": 0.35, "metal": 0.9, "emit": 0.0},
    "M_SORL_Glass":    {"hex": (0.102, 0.114, 0.129), "rough": 0.1,  "metal": 0.0, "emit": 0.0, "alpha": 0.35},
    "M_SORL_Emit":     {"hex": (1.0, 1.0, 1.0),     "rough": 0.4,  "metal": 0.0, "emit": 4.0},
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"map": None, "donor": None, "out": None}
    for i, a in enumerate(argv):
        if a in ("--map", "--donor", "--out") and i + 1 < len(argv):
            out[a[2:]] = argv[i + 1]
    return out


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def collection_objects(col):
    """All objects in a collection, recursively through children."""
    objs = list(col.objects)
    for child in col.children:
        objs.extend(collection_objects(child))
    return objs


def matches_any(name, patterns):
    return any(fnmatch.fnmatchcase(name, p) for p in patterns)


def build_palette_materials():
    mats = {}
    for name, spec in PALETTE.items():
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*spec["hex"], 1.0)
            bsdf.inputs["Roughness"].default_value = spec["rough"]
            bsdf.inputs["Metallic"].default_value = spec["metal"]
            if spec.get("emit"):
                bsdf.inputs["Emission Color"].default_value = (1.0, 1.0, 1.0, 1.0)
                bsdf.inputs["Emission Strength"].default_value = spec["emit"]
        if spec.get("alpha"):
            m.surface_render_method = 'DITHERED'
            bsdf.inputs["Alpha"].default_value = spec["alpha"]
        mats[name] = m
    return mats


def palette_slot_for(src_name):
    n = (src_name or "").lower()
    if "glass" in n:
        return "M_SORL_Glass"
    if any(k in n for k in ("emit", "screen", "display", "led", "holo", "light")):
        return "M_SORL_Emit"
    if any(k in n for k in ("gold", "brass", "amber", "neon", "carpaint", "car_paint", "car-paint")):
        return "M_SORL_Panel"  # palette-risk sources collapse to graphite, never gold
    if any(k in n for k in ("alu", "aluminium", "aluminum", "metal", "steel")):
        return "M_SORL_Alu"
    if "titan" in n:
        return "M_SORL_Titanium"
    return "M_SORL_Panel"


def evaluated_vert_count(ob):
    deps = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(deps)
    me = ev.to_mesh()
    n = len(me.vertices)
    me.calc_loop_triangles()
    tris = len(me.loop_triangles)
    ev.to_mesh_clear()
    return n, tris


def world_centroid(ob):
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    n = len(pts)
    return Vector((sum(p.x for p in pts) / n,
                   sum(p.y for p in pts) / n,
                   sum(p.z for p in pts) / n))


def in_region(ob, region):
    """Selector region: donor-world AABB {min:[x,y,z], max:[x,y,z]} —
    keeps objects whose world-space bbox centroid falls inside. Used to
    carve one coherent cluster out of a whole-scene donor collection
    (e.g. one room vignette out of SciRoom2's kit)."""
    if not region:
        return True
    c = world_centroid(ob)
    mn, mx = region["min"], region["max"]
    return (mn[0] <= c.x <= mx[0] and mn[1] <= c.y <= mx[1]
            and mn[2] <= c.z <= mx[2])


def resolve_selectors(asset, donor_key, geomap):
    """Whitelist resolution. Returns (objects, excluded_records, errors)."""
    sel = asset.get("selectors", {})
    region = sel.get("region")
    excluded_coll_names = set(
        (geomap.get("globalExcludes", {}).get("collectionsByDonor", {}) or {}).get(donor_key, [])
    )
    name_pats = geomap.get("globalExcludes", {}).get("objectNamePatterns", [])
    errors = []
    resolved = []
    seen = set()

    for name in sel.get("objects", []):
        hits = [o for o in bpy.data.objects if o.name == name]
        if not hits:
            errors.append(f"object selector '{name}' resolved 0 objects")
            continue
        for o in hits:
            if o.name not in seen:
                seen.add(o.name)
                resolved.append(o)

    for name in sel.get("collections", []):
        # bpy.data.collections is flat — every collection by name.
        hits = [c for c in bpy.data.collections if c.name == name]
        if not hits:
            errors.append(f"collection selector '{name}' resolved 0 collections")
            continue
        for col in hits:
            for o in collection_objects(col):
                if o.name not in seen:
                    seen.add(o.name)
                    resolved.append(o)

    # Second filter layer: MESH-only + global name/collection exclusions
    # + per-asset excludeObjects.
    asset_excl = sel.get("excludeObjects", [])
    kept, dropped = [], []
    for ob in resolved:
        in_excl_col = any(c.name in excluded_coll_names for c in ob.users_collection)
        if ob.type != "MESH":
            dropped.append({"name": ob.name, "reason": f"type {ob.type} != MESH"})
        elif in_excl_col:
            dropped.append({"name": ob.name, "reason": f"in excluded collection ({ob.users_collection[0].name if ob.users_collection else '?'})"})
        elif matches_any(ob.name, name_pats) or matches_any(ob.name, asset_excl):
            dropped.append({"name": ob.name, "reason": "name matches exclusion pattern"})
        elif not in_region(ob, region):
            dropped.append({"name": ob.name, "reason": "outside selector region"})
        else:
            kept.append(ob)
    return kept, dropped, errors


def duplicate_objects(objs):
    """Copy objects into the current blend preserving world transforms."""
    copies = []
    for ob in objs:
        new = ob.copy()
        new.data = ob.data  # share mesh; decimate is per-object modifier
        bpy.context.collection.objects.link(new)
        new.parent = None
        new.matrix_world = ob.matrix_world.copy()
        copies.append(new)
    return copies


def apply_decimation(copies, ratio):
    for ob in copies:
        # remove prior decimate modifiers from earlier iterations
        for mod in list(ob.modifiers):
            if mod.type == 'DECIMATE':
                ob.modifiers.remove(mod)
        mod = ob.modifiers.new("sorl_decimate", 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = max(0.02, min(1.0, ratio))


def total_eval_verts(copies):
    return sum(evaluated_vert_count(ob)[0] for ob in copies)


def union_world_bbox(copies):
    mins = Vector((1e9,) * 3)
    maxs = Vector((-1e9,) * 3)
    for ob in copies:
        for corner in ob.bound_box:
            w = ob.matrix_world @ Vector(corner)
            mins = Vector(map(min, mins, w))
            maxs = Vector(map(max, maxs, w))
    return mins, maxs


def normalize_and_scale(copies, target_size):
    """Uniform-scale to target_size (largest dim), then recenter: XZ bbox
    center -> origin, min-Y -> floor. Donor world positions are authoring
    artifacts — runtime places assets via manifest offsets, so every
    staged asset must be origin-centered or zone shells span hundreds of
    metres of donor-apartment coordinates."""
    scale_applied = 1.0
    if target_size:
        mins, maxs = union_world_bbox(copies)
        dims = maxs - mins
        largest = max(dims.x, dims.y, dims.z)
        if largest > 1e-6:
            scale_applied = target_size / largest
            for ob in copies:
                ob.scale = ob.scale * scale_applied
            bpy.context.view_layer.update()
    mins, maxs = union_world_bbox(copies)
    offset = Vector((-(mins.x + maxs.x) / 2, -mins.y, -(mins.z + maxs.z) / 2))
    for ob in copies:
        ob.location = ob.location + offset
    bpy.context.view_layer.update()
    return scale_applied


def assign_palette(copies, palette):
    for ob in copies:
        me = ob.data
        src_names = [m.name if m else "" for m in me.materials]
        slot_names = [palette_slot_for(n) for n in src_names]
        unique = []
        for s in slot_names:
            if s not in unique:
                unique.append(s)
        old_to_new = {i: unique.index(slot_names[i]) if i < len(slot_names) else 0
                      for i in range(len(me.materials))}
        # polygons reference material_index into me.materials slots
        me.materials.clear()
        for s in unique:
            me.materials.append(palette[s])
        for poly in me.polygons:
            poly.material_index = old_to_new.get(poly.material_index, 0)


def process_asset(asset, donor_key, donor_sha, geomap, out_dir):
    asset_id = asset["id"]
    rec = {
        "assetId": asset_id,
        "kind": asset["kind"],
        "donor": donor_key,
        "donorSha256": donor_sha,
        "licenseId": asset.get("licenseId"),
        "zoneId": asset.get("zoneId"),
        "reviewStatus": asset.get("reviewStatus"),
        "output": asset.get("output"),
        "objectsResolved": 0,
        "objectsExported": 0,
        "excluded": [],
        "meshes": [],
        "status": "ok",
        "errors": [],
    }

    objs, dropped, errors = resolve_selectors(asset, donor_key, geomap)
    rec["excluded"].extend(dropped)
    rec["objectsResolved"] = len(objs)
    if errors:
        rec["status"] = "failed"
        rec["errors"].extend(errors)
        return rec, None
    if not objs:
        rec["status"] = "failed"
        rec["errors"].append("selectors resolved 0 MESH objects after exclusions")
        return rec, None

    copies = duplicate_objects(objs)

    # Unit normalization: donors are metric; if scale_length != 1 apply it.
    su = bpy.context.scene.unit_settings
    if su.system == 'METRIC' and abs(su.scale_length - 1.0) > 1e-6:
        for ob in copies:
            ob.scale = ob.scale * su.scale_length
        bpy.context.view_layer.update()
        rec.setdefault("notes", []).append(f"unit scale_length {su.scale_length} applied")

    # Decimation loop: uniform collapse ratio, iterate until BOTH the
    # vertex budget (<=95%) and the triangle budget (<=95%) are met.
    vbudget = asset.get("vertexBudget")
    tbudget = asset.get("maxTriangles")
    base_ratio = asset.get("decimateRatio", 1.0)
    ratio = base_ratio
    final_total = None
    final_tris = None

    def within_budget():
        nv = total_eval_verts(copies)
        nt = 0
        for ob in copies:
            _, t = evaluated_vert_count(ob)
            nt += t
        ok_v = (vbudget is None) or nv <= vbudget * 0.95
        ok_t = (tbudget is None) or nt <= tbudget * 0.95
        return ok_v and ok_t, nv, nt

    for _ in range(6):
        apply_decimation(copies, ratio)
        bpy.context.view_layer.update()
        ok, nv, nt = within_budget()
        final_total, final_tris = nv, nt
        if ok:
            break
        ratio *= 0.6
    apply_decimation(copies, ratio)
    bpy.context.view_layer.update()
    _, final_total, final_tris = within_budget()
    if (vbudget and final_total > vbudget) or (tbudget and final_tris > tbudget):
        rec["status"] = "failed"
        rec["errors"].append(
            f"over-budget after decimation: verts={final_total}/{vbudget} "
            f"tris={final_tris}/{tbudget} (ratio {ratio:.4f}) — never shipped over budget (Req 6.2)"
        )
        return rec, None

    # Per-mesh budget check: drop meshes still over the per-mesh cap.
    kept_copies = []
    per_mesh_cap = max(2000, int(((vbudget or tbudget or 20000)) * 0.5))
    for ob in copies:
        nv, nt = evaluated_vert_count(ob)
        if nv > per_mesh_cap and len(copies) > 1:
            rec["excluded"].append({
                "name": ob.name, "reason": "over-budget",
                "vertsBefore": nv, "vertsAfter": nv,
            })
        else:
            kept_copies.append(ob)
            rec["meshes"].append({
                "name": ob.name,
                "verts": nv,
                "tris": nt,
                "materials": [m.name if m else None for m in ob.data.materials],
                "licenseId": asset.get("licenseId"),
            })
    if not kept_copies:
        rec["status"] = "failed"
        rec["errors"].append("all meshes excluded as over-budget")
        return rec, None
    copies = kept_copies

    scale_factor = normalize_and_scale(copies, asset.get("targetSize"))
    if asset.get("materialPolicy") == "baked-palette":
        palette = build_palette_materials()
        assign_palette(copies, palette)
        # meshes[] recorded pre-assignment; refresh to palette slot names
        for ob, m in zip(copies, rec["meshes"]):
            m["materials"] = [mm.name if mm else None for mm in ob.data.materials]
    # runtime-prop / palette-fit-only: keep source materials (runtime injects).

    # Write staged .blend containing ONLY this asset's objects: rename
    # copies with a unique prefix, then delete every other object.
    for i, c in enumerate(copies):
        c.name = f"{asset_id}__{c.name}.{i:03d}"
    copy_names = {c.name for c in copies}
    for ob in list(bpy.data.objects):
        if ob.name not in copy_names:
            bpy.data.objects.remove(ob, do_unlink=True)

    staged_path = os.path.join(out_dir, f"{asset_id}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=staged_path)

    total_tris = sum(m["tris"] for m in rec["meshes"])
    rec["objectsExported"] = len(copies)
    rec["stagedBlend"] = staged_path
    rec["scaleFactor"] = round(scale_factor, 4)
    rec["decimateRatioApplied"] = round(ratio, 4)
    rec["vertexTotal"] = final_total if final_total is not None else sum(m["verts"] for m in rec["meshes"])
    rec["triangleTotal"] = final_tris if final_tris is not None else total_tris
    return rec, staged_path


def main():
    args = parse_args()
    if not args["map"] or not args["donor"] or not args["out"]:
        print("ERROR: --map <env-extraction-map.json> --donor <key> --out <dir> required",
              file=sys.stderr)
        sys.exit(2)
    donor_key = args["donor"]
    expected = DONOR_FILES.get(donor_key)
    if not expected:
        print(f"ERROR: unknown donor key '{donor_key}'", file=sys.stderr)
        sys.exit(2)
    base = os.path.basename(bpy.data.filepath or "")
    if base != expected:
        print(f"ERROR: donor mismatch — loaded '{base}', expected '{expected}' for key '{donor_key}'",
              file=sys.stderr)
        sys.exit(2)

    with open(args["map"], "r", encoding="utf-8") as f:
        geomap = json.load(f)
    os.makedirs(args["out"], exist_ok=True)

    donor_path = bpy.data.filepath
    donor_sha = sha256_file(donor_path)
    report = {
        "spec": ".claude/specs/feex-sorl-env-assets",
        "donor": donor_key,
        "donorFile": donor_path,
        "donorSha256": donor_sha,
        "blenderVersion": bpy.app.version_string,
        "mapVersion": geomap.get("version"),
        "assets": [],
    }

    targets = [a for a in geomap.get("assets", []) if a.get("donor") == donor_key]
    for idx, asset in enumerate(targets):
        # Each staged .blend contains only its asset's objects, so reload
        # the pristine donor before every asset — sources are never mutated.
        if idx > 0:
            bpy.ops.wm.open_mainfile(filepath=donor_path)
        rec, _ = process_asset(asset, donor_key, donor_sha, geomap, args["out"])
        report["assets"].append(rec)
        print(f"[extract] {rec['assetId']}: {rec['status']} "
              f"objs={rec['objectsExported']} verts={rec.get('vertexTotal')} "
              f"errors={rec['errors']}")

    # IMPORTANT: save_as_mainfile per asset mutates bpy.data.filepath, so
    # donorSha256 was captured up-front — report stays honest.
    report_path = os.path.join(args["out"], "extraction-report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)
    print(f"[extract] report -> {report_path}")


if __name__ == "__main__":
    main()
