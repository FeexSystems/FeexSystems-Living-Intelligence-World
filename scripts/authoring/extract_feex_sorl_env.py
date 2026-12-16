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
import bmesh
import fnmatch
import hashlib
import json
import os
import sys
import numpy as np
from mathutils import Vector, Matrix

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
    out = {"map": None, "donor": None, "out": None, "norm": None, "contract": None}
    for i, a in enumerate(argv):
        if a in ("--map", "--donor", "--out", "--norm", "--contract") and i + 1 < len(argv):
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


# ---------------------------------------------------------------------------
# env-fit normalization stage (spec .claude/specs/feex-sorl-env-fit, task 1.5)
#
# When the normalization manifest entry for an asset carries a `fit` policy,
# extraction takes the deterministic normalize path instead of the legacy
# targetSize path:
#   bake world transforms -> recenter to floor-center local frame ->
#   optional cropLocal bisect (pre-decimation) -> policy fit scale ->
#   resolved transform record in extraction-report.json (+ GLB sidecar via
#   export_feex_sorl_env_glb.py).
#
# Frames: staged Blender space is Z-up; glTF export maps (x,y,z)->(x,z,-y),
# so Blender XY is the footprint plane and Z is height. cropLocal is
# expressed in the post-recenter asset-local frame (floor-center origin,
# meters, Blender axes). Entries without `fit` (all-pending manifests)
# keep the legacy path so tooling commits stay byte-identical.
# ---------------------------------------------------------------------------

def load_normalization_manifest(path):
    """Returns (entries_by_id, manifest_hash, doc)."""
    with open(path, "rb") as f:
        raw = f.read()
    doc = json.loads(raw.decode("utf-8"))
    entries = {a["id"]: a for a in doc.get("assets", [])}
    return entries, "sha256:" + hashlib.sha256(raw).hexdigest(), doc


def load_zone_contract(path):
    """Zone footprints generated from scripts/authoring/lib/lab-keepouts.mjs
    by run-env-extraction.mjs — single source, no TS duplication in Python."""
    with open(path, "r", encoding="utf-8") as f:
        doc = json.load(f)
    return {z["id"]: z for z in doc.get("zones", [])}


def ensure_unique_mesh(ob):
    """duplicate_objects() shares mesh data; normalization mutates meshes,
    so every copy needs private data before bake/crop/scale writes."""
    if ob.data.users > 1:
        ob.data = ob.data.copy()


def _co_array(me):
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def _write_co(me, co):
    me.vertices.foreach_set("co", np.ascontiguousarray(co.reshape(-1)))
    me.update()


def apply_all_modifiers(copies):
    """Apply every modifier so the staged base mesh equals the evaluated
    result. Required before bake_world_into_mesh: CURVE/ARRAY/MIRROR mods
    evaluate in local space, so baking world transforms while modifiers
    remain flings geometry (observed: SciRoom2 Plane.096 evaluated to
    y=+742 m). Returns list of (name, error) for objects whose modifiers
    could not be applied — callers should drop those objects."""
    failed = []
    view_layer = bpy.context.view_layer
    for ob in copies:
        if not ob.modifiers:
            continue
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        view_layer.objects.active = ob
        ok = True
        for mod in list(ob.modifiers):
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as e:
                failed.append((ob.name, str(e)))
                ok = False
                break
        ob.select_set(False)
    view_layer.objects.active = None
    return failed


def bake_world_into_mesh(ob):
    """Bake matrix_world into mesh verts; reset object transform to identity
    so every staged object shares one coordinate frame for crop/bounds."""
    mw = ob.matrix_world
    me = ob.data
    if len(me.vertices):
        co = _co_array(me)
        r = np.array(mw.to_3x3(), dtype=np.float64)
        co = co @ r.T + np.array(mw.translation, dtype=np.float64)
        _write_co(me, co)
    ob.matrix_world = Matrix.Identity(4)


def translate_verts(copies, offset):
    off = np.array(offset, dtype=np.float64)
    for ob in copies:
        me = ob.data
        if len(me.vertices):
            _write_co(me, _co_array(me) + off)


def transform_verts(copies, offset, scale):
    """v' = scale * v + offset (component-wise), applied to mesh verts."""
    off = np.array(offset, dtype=np.float64)
    scl = np.array(scale, dtype=np.float64)
    for ob in copies:
        me = ob.data
        if len(me.vertices):
            _write_co(me, _co_array(me) * scl + off)


def union_mesh_bounds(copies):
    """Base-mesh union bounds (Blender coords). Returns (Vector min, Vector max)
    or (None, None) when every mesh is empty."""
    mins = np.array([1e18] * 3)
    maxs = np.array([-1e18] * 3)
    found = False
    for ob in copies:
        me = ob.data
        if not len(me.vertices):
            continue
        co = _co_array(me)
        mins = np.minimum(mins, co.min(axis=0))
        maxs = np.maximum(maxs, co.max(axis=0))
        found = True
    if not found:
        return None, None
    return Vector(mins), Vector(maxs)


def evaluated_union_bounds(copies):
    """Evaluated-mesh (post-modifier) union bounds — what the GLB sees."""
    deps = bpy.context.evaluated_depsgraph_get()
    mins = np.array([1e18] * 3)
    maxs = np.array([-1e18] * 3)
    found = False
    for ob in copies:
        ev = ob.evaluated_get(deps)
        me = ev.to_mesh()
        n = len(me.vertices)
        if n:
            co = _co_array(me)
            mins = np.minimum(mins, co.min(axis=0))
            maxs = np.maximum(maxs, co.max(axis=0))
            found = True
        ev.to_mesh_clear()
    if not found:
        return None, None
    return Vector(mins), Vector(maxs)


def crop_mesh_to_aabb(ob, cmin, cmax):
    """Bisect mesh to AABB (6 planes, keep-inside) via bmesh. Cut faces are
    not capped — acceptable for corridor module end bays (design §cropLocal)."""
    me = ob.data
    if not len(me.vertices):
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    EPS = 1e-5
    for axis in range(3):
        for bound, is_min in ((cmin[axis], True), (cmax[axis], False)):
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            if not geom:
                break
            plane_co = [0.0, 0.0, 0.0]
            plane_no = [0.0, 0.0, 0.0]
            plane_co[axis] = float(bound)
            plane_no[axis] = 1.0
            # plane_no=+axis: negative side is coord<bound -> clear_inner for
            # min bounds; positive side is coord>bound -> clear_outer for max.
            bmesh.ops.bisect_plane(
                bm, geom=geom, dist=EPS,
                plane_co=plane_co, plane_no=plane_no,
                clear_inner=is_min, clear_outer=not is_min,
            )
    bm.to_mesh(me)
    bm.free()
    me.update()


def apply_crop_local(copies, crop_local):
    """Returns (kept_copies, crop_record)."""
    removed = []
    kept = []
    for ob in copies:
        crop_mesh_to_aabb(ob, crop_local["min"], crop_local["max"])
        if len(ob.data.vertices) == 0:
            removed.append(ob.name)
            bpy.data.objects.remove(ob, do_unlink=True)
        else:
            kept.append(ob)
    record = {
        "min": crop_local["min"],
        "max": crop_local["max"],
        "removedObjects": removed,
        "note": "bmesh bisect_plane; cut faces uncapped",
    }
    return kept, record


def compute_fit_scale(fit, entry, zones, corridor_policy, dims):
    """dims = Vector(dx,dy,dz) in Blender axes (x,y footprint; z up).
    Returns (scale Vector, info dict). Height cap folds into the uniform
    scale as an extra min() term — uniform scale is never broken."""
    policy = fit.get("policy")
    max_y = fit.get("maxY", 4.4)
    info = {"policy": policy}
    if policy == "inscribe-uniform-xz":
        zone_id = (entry.get("worldRegion") or {}).get("zoneId") or entry.get("zoneId")
        zone = zones.get(zone_id)
        if not zone:
            raise ValueError(f"inscribe-uniform-xz: unknown zoneId '{zone_id}'")
        inset = fit.get("zoneInsetM", 0.25)
        tw = zone["size"][0] - 2 * inset
        td = zone["size"][1] - 2 * inset
        s = min(tw / dims.x, td / dims.y, max_y / dims.z)
        scale = Vector((s, s, s))
        info["coverage"] = (dims.x * s) * (dims.y * s) / (tw * td)
        info["anisotropy"] = 1.0
        info["targetFootprint"] = [round(tw, 4), round(td, 4)]
    elif policy == "target-largest-dim":
        s = min(fit["largestDimM"] / max(dims.x, dims.y, dims.z), max_y / dims.z)
        scale = Vector((s, s, s))
        info["coverage"] = None
        info["anisotropy"] = 1.0
    elif policy == "corridor-module-fit":
        mlb = corridor_policy.get("moduleLocalBounds")
        if not mlb:
            raise ValueError("corridor-module-fit: corridorPolicy.moduleLocalBounds missing")
        # GLB (x,y,z) -> Blender dims: x->x, y(height)->z, z(width)->-y.
        tgt = Vector((
            mlb["max"][0] - mlb["min"][0],
            mlb["max"][2] - mlb["min"][2],
            mlb["max"][1] - mlb["min"][1],
        ))
        scale = Vector((tgt.x / dims.x, tgt.y / dims.y, tgt.z / dims.z))
        comps = [scale.x, scale.y, scale.z]
        info["anisotropy"] = max(comps) / min(comps)
        info["coverage"] = None
    else:
        raise ValueError(f"unknown fit policy '{policy}'")
    return scale, info


def finalize_fit_normalization(copies, fit, entry, zones, corridor_policy,
                              manifest_hash, crop_record):
    """Compute policy scale from evaluated bounds, apply floor-center pivot
    transform to mesh verts, and return the resolved transform record."""
    pivot_type = ((entry.get("pivot") or {}).get("type")) or "floor-center"
    if pivot_type != "floor-center":
        raise ValueError(f"pivot type '{pivot_type}' not implemented (floor-center only)")
    bmin, bmax = evaluated_union_bounds(copies)
    if bmin is None:
        raise ValueError("no evaluated geometry for normalization bounds")
    pivot = Vector(((bmin.x + bmax.x) / 2, (bmin.y + bmax.y) / 2, bmin.z))
    dims = bmax - bmin
    scale, info = compute_fit_scale(fit, entry, zones, corridor_policy, dims)
    # v' = scale * (v - pivot): offset = -scale * pivot (component-wise)
    offset = Vector((-pivot.x * scale.x, -pivot.y * scale.y, -pivot.z * scale.z))
    transform_verts(copies, offset, scale)
    bpy.context.view_layer.update()
    nmin, nmax = evaluated_union_bounds(copies)
    if nmin is None:
        raise ValueError("geometry lost during normalization transform")
    # Blender (x,y,z) -> glTF (x, z, -y) for the recorded local bounds.
    norm = {
        "policy": info["policy"],
        "scale": [scale.x, scale.y, scale.z],
        "translate": [offset.x, offset.y, offset.z],
        "crop": crop_record,
        "localBoundsAfter": {
            "min": [nmin.x, nmin.z, -nmax.y],
            "max": [nmax.x, nmax.z, -nmin.y],
        },
        "manifestHash": manifest_hash,
    }
    if info.get("coverage") is not None:
        norm["coverage"] = round(info["coverage"], 4)
    if info.get("anisotropy") is not None:
        norm["anisotropy"] = round(info["anisotropy"], 4)
    if info.get("targetFootprint"):
        norm["targetFootprintM"] = info["targetFootprint"]
    return norm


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


def process_asset(asset, donor_key, donor_sha, geomap, out_dir, norm_ctx=None):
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

    # Manifest tombstone: excluded assets are not extracted at all.
    norm_ctx = norm_ctx or {}
    norm_entry = (norm_ctx.get("entries") or {}).get(asset_id)
    if norm_entry and norm_entry.get("status") == "exclude":
        rec["status"] = "excluded"
        rec["errors"].append("normalization manifest status=exclude")
        return rec, None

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

    # --- env-fit normalization prelude (before decimation) ---
    # Entries carrying a `fit` policy take the deterministic normalize path:
    # bake world transforms, recenter to a floor-center local frame, then
    # optional cropLocal bisect. Entries without `fit` (all-pending
    # manifests) keep the legacy targetSize path unchanged.
    norm_ctx = norm_ctx or {}
    norm_entries = norm_ctx.get("entries") or {}
    norm_entry = norm_entries.get(asset_id)
    fit = (norm_entry or {}).get("fit")
    crop_record = None
    if fit:
        for ob in copies:
            ensure_unique_mesh(ob)
        mod_failures = apply_all_modifiers(copies)
        if mod_failures:
            bad = {n for n, _ in mod_failures}
            rec["excluded"].extend(
                {"name": n, "reason": f"modifier apply failed: {e}"}
                for n, e in mod_failures
            )
            copies = [o for o in copies if o.name not in bad]
            for n, _ in mod_failures:
                ob = bpy.data.objects.get(n)
                if ob:
                    bpy.data.objects.remove(ob, do_unlink=True)
        if not copies:
            rec["status"] = "failed"
            rec["errors"].append("normalization: all objects lost to modifier apply")
            return rec, None
        for ob in copies:
            bake_world_into_mesh(ob)
        bpy.context.view_layer.update()
        pre_min, pre_max = evaluated_union_bounds(copies)
        if pre_min is None:
            rec["status"] = "failed"
            rec["errors"].append("normalization: no evaluated geometry after duplication")
            return rec, None
        pivot0 = Vector(((pre_min.x + pre_max.x) / 2,
                         (pre_min.y + pre_max.y) / 2, pre_min.z))
        translate_verts(copies, -pivot0)
        bpy.context.view_layer.update()
        crop_local = fit.get("cropLocal")
        if crop_local:
            copies, crop_record = apply_crop_local(copies, crop_local)
            if not copies:
                rec["status"] = "failed"
                rec["errors"].append("normalization: cropLocal removed all geometry")
                return rec, None
            bpy.context.view_layer.update()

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

    if fit:
        try:
            rec["normalization"] = finalize_fit_normalization(
                copies, fit, norm_entry,
                norm_ctx.get("zones") or {},
                norm_ctx.get("corridorPolicy") or {},
                norm_ctx.get("manifestHash"),
                crop_record,
            )
        except Exception as e:
            rec["status"] = "failed"
            rec["errors"].append(f"normalization failed: {e}")
            return rec, None
        scale_factor = None
    else:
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
    if scale_factor is not None:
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

    # env-fit normalization manifest (optional — absent => legacy path only)
    norm_ctx = {"entries": {}, "zones": {}, "corridorPolicy": {}, "manifestHash": None}
    if args.get("norm"):
        entries, manifest_hash, norm_doc = load_normalization_manifest(args["norm"])
        norm_ctx["entries"] = entries
        norm_ctx["manifestHash"] = manifest_hash
        norm_ctx["corridorPolicy"] = norm_doc.get("corridorPolicy") or {}
        print(f"[extract] normalization manifest {args['norm']} "
              f"({len(entries)} assets, {manifest_hash[:19]}…)")
    if args.get("contract"):
        norm_ctx["zones"] = load_zone_contract(args["contract"])
        print(f"[extract] zone contract {args['contract']} "
              f"({len(norm_ctx['zones'])} zones)")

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
        rec, _ = process_asset(asset, donor_key, donor_sha, geomap, args["out"], norm_ctx)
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
