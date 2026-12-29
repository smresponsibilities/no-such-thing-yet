#!/usr/bin/env python3
"""Unified Headless Blender Orthographic Cel-Renderer (Cycles CPU only).

Run inside Blender:
  blender --background --factory-startup --python-exit-code 1 \
      --python tools/assets/render_ortho_cel.py -- \
      --manifest artwork/pilot-3d-manifest.json \
      --glb-dir .cache/pilot-3d/glb \
      --out packs/pilot-3d/renders \
      --size 512

For each manifest object (expects <slug>.glb in --glb-dir) this script:
  1. imports the CC0 .glb, bakes armature/modifier poses to static meshes;
  2. normalizes to unit height with min_z = 0 and rotates the longest horizontal
     axis onto +X so every render is a consistent side profile;
  3. replaces all materials with a unified 2-tone flat cel shader (constant
     Layer Weight ramp, two Emission shaders) snapped to the 24-token semantic palette;
  4. renders with CYCLES on CPU, 16 samples, transparent film, 512x512 RGBA PNG,
     10% margin, ~1.5% bold ink silhouette outline via Freestyle;
  5. renders the full sprite (<slug>.png), a zero-hole body sprite
     (<slug>.body.png, child wheels/limbs hidden with hide_render = True) and one
     sprite per child part (<slug>.<child>.png, all other meshes hidden);
  6. writes <slug>.rig.json with normalized 2D pivots/sockets and convex hulls
     (<= 8 vertices).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from pathlib import Path

# 24 semantic palette tokens (mirrors tools/generate-parts.mjs PALETTE).
PALETTE = {
    "wood_primary": "#b07a4b", "wood_dark": "#7a4f2b", "metal_light": "#c9d1d9", "metal_dark": "#5c6670",
    "accent_warm": "#e8613c", "accent_cool": "#3da5d9", "fabric_green": "#5a9e5a", "flame_core": "#ffd166",
    "flame_outer": "#f3722c", "ice_tint": "#a9dcff", "organic_tan": "#d9b382", "rubber_dark": "#2b2d42",
    "glass_clear": "#d6f5f2", "stone_gray": "#8d99ae", "foliage_green": "#3d7a3d", "foliage_dark": "#285a28",
    "water_primary": "#4ea8de", "water_dark": "#2a6f97", "fur_primary": "#c98b5a", "fur_dark": "#7f5539",
    "beak_yellow": "#f2c14e", "meat_pink": "#e5989b", "shadow_purple": "#6d597a", "snow_white": "#f7f7f7",
}
INK = "#1b1b1b"
MAX_HULL_VERTS = 8
INK_FRACTION = 0.015
MARGIN_FRACTION = 0.10
SAMPLES = 16


# ---------------------------------------------------------------------------
# Pure-python helpers (also unit-testable outside Blender)
# ---------------------------------------------------------------------------
def hex_to_rgb01(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c + c for c in h)
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))  # type: ignore[return-value]


def rgb01_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_color: str) -> tuple[float, float, float, float]:
    r, g, b = hex_to_rgb01(hex_color)
    return (rgb01_to_linear(r), rgb01_to_linear(g), rgb01_to_linear(b), 1.0)


def nearest_token(hex_color: str) -> str:
    """Snap any color to the nearest of the 24 semantic tokens (sRGB distance)."""
    try:
        rgb = hex_to_rgb01(hex_color)
    except Exception:  # noqa: BLE001 - bad color falls back to ink's neighbour
        rgb = hex_to_rgb01("#8d99ae")
    best_name, best_d = "stone_gray", float("inf")
    for name, token_hex in PALETTE.items():
        trgb = hex_to_rgb01(token_hex)
        d = sum((a - b) ** 2 for a, b in zip(rgb, trgb))
        if d < best_d:
            best_name, best_d = name, d
    return best_name


def derive_shade(base_hex: str) -> tuple[str, str]:
    """Return (shade_token, shade_hex), snapped back to the 24-token palette."""
    r, g, b = hex_to_rgb01(base_hex)
    # Flat cel second tone: scale value down ~38%, keep hue.
    shade = "#%02x%02x%02x" % (round(r * 0.62 * 255), round(g * 0.62 * 255), round(b * 0.62 * 255))
    token = nearest_token(shade)
    return token, PALETTE[token]


def convex_hull(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    pts = sorted(set((round(float(x), 4), round(float(y), 4)) for x, y in points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower: list[tuple[float, float]] = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper: list[tuple[float, float]] = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def simplify_hull(hull: list[tuple[float, float]], max_verts: int = MAX_HULL_VERTS) -> list[tuple[float, float]]:
    poly = list(hull)
    while len(poly) > max_verts:
        best_i, best_area = 0, float("inf")
        for i in range(len(poly)):
            a, b, c = poly[i - 1], poly[i], poly[(i + 1) % len(poly)]
            area = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
            if area < best_area:
                best_area, best_i = area, i
        poly.pop(best_i)
    return poly


def points_from_alpha(alpha_rows: list[list[float]], width: int, height: int, threshold: float = 0.1) -> list[tuple[float, float]]:
    """Collect (x, y_from_top) opaque pixel centres, deterministically subsampled."""
    pts: list[tuple[float, float]] = []
    for yb, row in enumerate(alpha_rows):
        # Blender image rows are bottom-up; convert to top-down image coordinates.
        yt = height - 1 - yb
        for x, a in enumerate(row):
            if a > threshold:
                pts.append((x + 0.5, yt + 0.5))
    if len(pts) > 45000:
        step = max(1, len(pts) // 45000)
        pts = pts[::step]
    return pts


def classify_role(name: str) -> str:
    low = name.lower()
    if any(k in low for k in ("wheel", "tyre", "tire", "track", "tread", "tank")):
        return "wheel"
    if any(k in low for k in ("leg", "limb", "arm", "hoof", "paw", "claw")):
        return "limb"
    if any(k in low for k in ("lid", "door", "hinge")):
        return "lid"
    return "child"


def child_slug(name: str, used: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "part"
    slug, n = base, 2
    while slug in used:
        slug = f"{base}-{n}"
        n += 1
    used.add(slug)
    return slug


# ---------------------------------------------------------------------------
# Blender implementation
# ---------------------------------------------------------------------------
def make_cel_material(bpy, base_hex: str, shade_hex: str, name: str):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    ramp.color_ramp.interpolation = "CONSTANT"
    e0 = ramp.color_ramp.elements[0]
    e1 = ramp.color_ramp.elements[1]
    e0.position = 0.48
    e0.color = (0.0, 0.0, 0.0, 1.0)
    e1.position = 0.52
    e1.color = (1.0, 1.0, 1.0, 1.0)
    shade = nt.nodes.new("ShaderNodeEmission")
    shade.inputs["Color"].default_value = hex_to_linear_rgba(shade_hex)
    shade.inputs["Strength"].default_value = 1.0
    base = nt.nodes.new("ShaderNodeEmission")
    base.inputs["Color"].default_value = hex_to_linear_rgba(base_hex)
    base.inputs["Strength"].default_value = 1.0
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["Fac"])
    nt.links.new(shade.outputs["Emission"], mix.inputs[1])
    nt.links.new(base.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def bake_static_meshes(bpy):
    """Bake evaluated meshes (armature pose + modifiers) into static objects in world space."""
    from mathutils import Matrix

    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    baked = []
    for o in list(scene.objects):
        if o.type != "MESH":
            continue
        try:
            eval_obj = o.evaluated_get(depsgraph)
            me = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=depsgraph)
        except Exception:  # noqa: BLE001 - fall back to the original mesh data
            me = o.data.copy()
        no = bpy.data.objects.new(f"{o.name}_baked", me)
        scene.collection.objects.link(no)
        no.matrix_world = o.matrix_world.copy()
        baked.append(no)
    baked_set = set(baked)
    for o in list(scene.objects):
        if o not in baked_set:
            bpy.data.objects.remove(o, do_unlink=True)
    # Bake world transforms into vertex coordinates, then reset matrices to identity.
    for o in baked:
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)
    return baked


def bbox_of(objs):
    import numpy as np

    mins = np.array([float("inf"), float("inf"), float("inf")])
    maxs = np.array([-float("inf"), -float("inf"), -float("inf")])
    for o in objs:
        if not o.data.vertices:
            continue
        co = np.empty(len(o.data.vertices) * 3, dtype=np.float32)
        o.data.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        mins = np.minimum(mins, co.min(axis=0))
        maxs = np.maximum(maxs, co.max(axis=0))
    return mins, maxs


def normalize_objects(bpy, meshes, slug: str, log):
    """Unit height, min_z=0, longest horizontal axis -> +X, centred on XY."""
    from mathutils import Matrix, Vector

    mins, maxs = bbox_of(meshes)
    height = float(maxs[2] - mins[2])
    if not math.isfinite(height) or height <= 1e-6:
        raise RuntimeError(f"{slug}: degenerate mesh height {height}")
    dx, dy = float(maxs[0] - mins[0]), float(maxs[1] - mins[1])
    rotated = dy > dx
    if rotated:
        rot = Matrix.Rotation(math.radians(90.0), 4, "Z")
        for o in meshes:
            o.data.transform(rot)
        mins, maxs = bbox_of(meshes)
        dx, dy = float(maxs[0] - mins[0]), float(maxs[1] - mins[1])
    scale = 1.0 / height
    cx = 0.5 * (float(mins[0]) + float(maxs[0]))
    cy = 0.5 * (float(mins[1]) + float(maxs[1]))
    minz = float(mins[2])
    # Scale then translate so min z = 0 and horizontal bbox centre = (0, 0).
    m = Matrix.Translation(Vector((-cx * scale, -cy * scale, -minz * scale))) @ Matrix.Scale(scale, 4)
    for o in meshes:
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    mins, maxs = bbox_of(meshes)
    info = {
        "unitHeight": 1.0,
        "minZ": 0.0,
        "longestHorizontalAxis": "+X",
        "rotatedZ": rotated,
        "heightBefore": round(height, 6),
        "widthX": round(float(maxs[0] - mins[0]), 6),
        "depthY": round(float(maxs[1] - mins[1]), 6),
        "scale": round(scale, 6),
    }
    log(f"  normalize: height {height:.4f} -> 1.0, rotated={rotated}, widthX={info['widthX']:.4f}")
    return info


def configure_scene(bpy, size: int):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.cycles.preview_samples = SAMPLES
    try:
        scene.cycles.use_denoising = False
    except Exception:  # noqa: BLE001 - optional across Blender versions
        pass
    scene.render.film_transparent = True
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 15
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:  # noqa: BLE001 - fallback to default view transform
        pass
    # World stays transparent because of film_transparent; no lights needed for Emission shaders.
    if hasattr(scene.render, "use_freestyle"):
        try:
            scene.render.use_freestyle = True
        except Exception:  # noqa: BLE001
            pass
    vl = scene.view_layers[0]
    if hasattr(vl, "use_freestyle"):
        try:
            vl.use_freestyle = True
        except Exception:  # noqa: BLE001
            pass
    fs = vl.freestyle_settings
    try:
        fs.as_render_pass = False
    except Exception:  # noqa: BLE001 - attribute varies by version
        pass
    if not fs.linesets:
        fs.linesets.new("PilotInk")
    ls = fs.linesets[0]
    if ls.linestyle is None:
        ls.linestyle = bpy.data.linestyles.new("PilotInkStyle")
    ls.select_silhouette = True
    ls.select_border = True
    ls.select_contour = True
    ls.select_crease = False
    ls.select_edge_mark = False
    ls.select_material_boundary = False
    for attr in ("select_external_contour", "select_suggestive_contour", "select_ridge_valley"):
        if hasattr(ls, attr):
            setattr(ls, attr, attr == "select_external_contour")
    ink = hex_to_linear_rgba(INK)
    ls.linestyle.color = ink[:3]
    ls.linestyle.thickness = size * INK_FRACTION
    try:
        ls.linestyle.thickness_position = "CENTER"
    except Exception:  # noqa: BLE001 - optional
        pass
    ls.linestyle.alpha = 1.0
    return scene


def render_view(bpy, scene, objects, visible, out_path: Path, size: int):
    """Render one view with only `visible` objects; others hidden from render (hide_render=True)."""
    vis = set(visible)
    for o in objects:
        o.hide_render = o not in vis
    vl = bpy.context.view_layer
    vl.update()
    scene.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
    if not out_path.exists() or out_path.stat().st_size == 0:
        raise RuntimeError(f"render did not write {out_path}")


def alpha_rows_from_png(bpy, path: Path, size: int):
    import numpy as np

    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = int(img.size[0]), int(img.size[1])
        if (w, h) != (size, size):
            raise RuntimeError(f"unexpected render size {w}x{h} for {path}")
        px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
        return px[:, :, 3].tolist()
    finally:
        bpy.data.images.remove(img)


def world_to_pixel(x: float, z: float, ortho_scale: float, size: int) -> tuple[float, float]:
    """World x/z (camera looks +Y, up +Z) -> top-left image pixel coordinates."""
    px = (0.5 + x / ortho_scale) * size
    py = (0.5 - (z - 0.5) / ortho_scale) * size
    return px, py


def process_object(bpy, entry: dict, glb_dir: Path, out_dir: Path, size: int, log):
    slug = entry["slug"]
    glb = glb_dir / f"{slug}.glb"
    if not glb.exists():
        raise FileNotFoundError(f"missing {glb} (run validate_3d_manifest.py --download-dir {glb_dir})")
    log(f"render {entry['id']} ({entry['category']}): {glb.name}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(glb))
    meshes = bake_static_meshes(bpy)
    if not meshes:
        raise RuntimeError(f"{slug}: no mesh objects in {glb}")
    norm = normalize_objects(bpy, meshes, slug, log)
    scene = configure_scene(bpy, size)

    # Largest mesh (by bbox volume) is the body; the rest are child parts (wheels/limbs/etc.).
    def volume(o):
        mn, mx = bbox_of([o])
        return float((mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]))

    meshes_sorted = sorted(meshes, key=lambda o: (volume(o), len(o.data.vertices)), reverse=True)
    body = meshes_sorted[0]
    raw_children = meshes_sorted[1:]
    for o in meshes:
        o.name = o.name.replace("_baked", "")
    body.name = "body"
    used_slugs: set[str] = set()
    # Only render articulated child parts (wheels/limbs/lids, capped at 6) as separate sprites;
    # other sub-meshes stay part of the full/body silhouette.
    children = [c for c in raw_children if classify_role(c.name) in ("wheel", "limb", "lid")][:6]
    for o in raw_children:
        if o not in children:
            o.hide_render = False
            # Non-articulated sub-meshes are merged visually into the body: rename to child_* and
            # keep them visible in the body sprite render (only articulated children are hidden).
    for i, c in enumerate(children):
        c.name = f"part_{i + 1}_{re.sub(r'[^A-Za-z0-9]+', '_', c.name)}"

    # Unified palette-snapped 2-tone cel material for every mesh.
    base_token = nearest_token(PALETTE.get(entry.get("colorToken", "stone_gray"), "#8d99ae"))
    base_hex = PALETTE[base_token]
    shade_token, shade_hex = derive_shade(base_hex)
    mat = make_cel_material(bpy, base_hex, shade_hex, f"cel_{base_token}")
    for o in meshes:
        o.data.materials.clear()
        o.data.materials.append(mat)

    # Ortho side camera looking along +Y, fitted with 10% margin on the larger of width/height.
    fit = max(1.0, norm["widthX"])
    ortho_scale = fit / (1.0 - 2.0 * MARGIN_FRACTION)
    cam_data = bpy.data.cameras.new("PilotOrthoCam")
    cam = bpy.data.objects.new("PilotOrthoCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_scale
    cam_data.clip_start = 0.01
    cam_data.clip_end = 100.0
    cam.location = (0.0, -6.0, 0.5)
    cam.rotation_euler = (math.radians(90.0), 0.0, 0.0)

    out_dir.mkdir(parents=True, exist_ok=True)
    full_path = out_dir / f"{slug}.png"
    body_path = out_dir / f"{slug}.body.png"
    all_meshes = [body] + raw_children
    static_structure = [body] + [o for o in raw_children if o not in children]

    # 1. Full cel render (all parts visible).
    render_view(bpy, scene, all_meshes, all_meshes, full_path, size)
    # 2. Zero-hole body render: articulated child wheels/limbs use hide_render = True.
    render_view(bpy, scene, all_meshes, static_structure, body_path, size)
    # 3. Per-child part renders: single articulated child visible, everything else hidden.
    part_files: dict[str, str] = {}
    for c in children:
        cslug = child_slug(c.name.replace("part_", "").replace("_", "-"), used_slugs)
        cpath = out_dir / f"{slug}.{cslug}.png"
        render_view(bpy, scene, all_meshes, [c], cpath, size)
        part_files[c.name] = f"{slug}.{cslug}.png"

    # Restore all visible for a clean final state.
    for o in all_meshes:
        o.hide_render = False

    # Convex hull from the full render's alpha mask (pixel + tile coords, <= 8 verts).
    alpha_rows = alpha_rows_from_png(bpy, full_path, size)
    pts_px = points_from_alpha(alpha_rows, size, size, threshold=0.1)
    if len(pts_px) < 3:
        raise RuntimeError(f"{slug}: rendered sprite has no opaque pixels")
    hull_px = simplify_hull(convex_hull(pts_px), MAX_HULL_VERTS)
    hull_tile = [
        [round(((x / size) - 0.5) * 64.0, 3), round(((y / size) - 0.5) * 64.0, 3)] for x, y in hull_px
    ]
    coverage = round(sum(1 for row in alpha_rows for a in row if a > 0.1) / float(size * size), 5)

    # Normalized 2D pivots/sockets for body + child parts, in image [0..1], unit-space (height=1) and pixels.
    def part_record(o, role: str, sprite: str):
        mn, mx = bbox_of([o])
        cxw = 0.5 * (float(mn[0]) + float(mx[0]))
        czw = 0.5 * (float(mn[2]) + float(mx[2]))
        px, py = world_to_pixel(cxw, czw, ortho_scale, size)
        x0, y0 = world_to_pixel(float(mn[0]), float(mx[2]), ortho_scale, size)
        x1, y1 = world_to_pixel(float(mx[0]), float(mn[2]), ortho_scale, size)
        rec = {
            "name": o.name,
            "role": role,
            "sprite": sprite,
            "pivotPixel": [round(px, 2), round(py, 2)],
            "pivotNormalized": [round(px / size, 5), round(py / size, 5)],
            "pivotUnit": [round(cxw, 5), round(czw, 5)],
            "bboxPixel": [round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)],
            "bboxNormalized": [round(x0 / size, 5), round(y0 / size, 5), round(x1 / size, 5), round(y1 / size, 5)],
            "sizeUnit": [round(float(mx[0] - mn[0]), 5), round(float(mx[2] - mn[2]), 5)],
        }
        rec["pivot"] = rec["pivotUnit"]  # normalized 2D pivot in unit-height object space
        rec["sockets"] = []
        return rec

    parts = [part_record(body, "body", f"{slug}.body.png")]
    parts[0]["sprite"] = f"{slug}.png"
    for c in children:
        role = classify_role(c.name)
        rec = part_record(c, role, part_files.get(c.name, f"{slug}.body.png"))
        rec["sockets"] = []
        parts.append(rec)

    # Sockets: body base/top/rider, wheel axles, limb grips, generic mounts.
    sockets = []
    body_rec = parts[0]
    for sname, unit in (("socket_base", (0.0, 0.0)), ("socket_top", (0.0, 1.0)), ("socket_rider", (0.0, 0.92))):
        px, py = world_to_pixel(unit[0], unit[1], ortho_scale, size)
        sockets.append(
            {
                "name": sname,
                "part": "body",
                "pixel": [round(px, 2), round(py, 2)],
                "normalized": [round(px / size, 5), round(py / size, 5)],
                "unit": [unit[0], unit[1]],
            }
        )
        parts[0]["sockets"].append(sname)
    for rec in parts[1:]:
        if rec["role"] == "wheel":
            sname = "socket_wheel_front" if rec["pivotUnit"][0] >= 0 else "socket_wheel_rear"
        elif rec["role"] == "limb":
            sname = "socket_grip"
        else:
            sname = "socket_mount"
        sockets.append(
            {
                "name": sname,
                "part": rec["name"],
                "pixel": rec["pivotPixel"],
                "normalized": rec["pivotNormalized"],
                "unit": rec["pivotUnit"],
            }
        )
        rec["sockets"].append(sname)

    rig = {
        "schemaVersion": 1,
        "slug": slug,
        "objectId": entry["id"],
        "name": entry["name"],
        "category": entry["category"],
        "license": "CC0-1.0",
        "source": entry["source"],
        "render": {
            "engine": "CYCLES",
            "device": "CPU",
            "samples": SAMPLES,
            "size": size,
            "transparentFilm": True,
            "margin": MARGIN_FRACTION,
            "outline": {"fraction": INK_FRACTION, "pixels": round(size * INK_FRACTION, 2), "color": INK, "engine": "Freestyle silhouette"},
            "zeroHoleSeparation": "child meshes use hide_render = True for the body sprite",
        },
        "normalization": norm,
        "palette": {
            "baseToken": base_token,
            "baseHex": base_hex,
            "shadeToken": shade_token,
            "shadeHex": shade_hex,
            "inkHex": INK,
        },
        "image": {
            "widthPx": size,
            "heightPx": size,
            "orthoScale": round(ortho_scale, 6),
            "facing": "side profile from -Y, up +Z",
        },
        "sprite": f"{slug}.png",
        "bodySprite": f"{slug}.body.png",
        "parts": parts,
        "pivots": [
            {"name": p["name"], "role": p["role"], "pixel": p["pivotPixel"], "normalized": p["pivotNormalized"], "unit": p["pivotUnit"]}
            for p in parts
        ],
        "sockets": sockets,
        "convexHullPx": [[round(x, 2), round(y, 2)] for x, y in hull_px],
        "convexHull": hull_tile,
        "alphaCoverage": coverage,
    }
    rig_path = out_dir / f"{slug}.rig.json"
    rig_path.write_text(json.dumps(rig, indent=2) + "\n", encoding="utf-8")
    log(
        f"  wrote {full_path.name}, {body_path.name}, {len(children)} child sprite(s), {rig_path.name} "
        f"(hull {len(hull_tile)} verts, body part + {len(parts) - 1} child, base {base_token}/{shade_token})"
    )
    return rig


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    ap = argparse.ArgumentParser(description="Headless Blender orthographic cel renderer (Cycles CPU)")
    ap.add_argument("--manifest", default="artwork/pilot-3d-manifest.json")
    ap.add_argument("--glb-dir", default=".cache/pilot-3d/glb")
    ap.add_argument("--out", default="packs/pilot-3d/renders")
    ap.add_argument("--size", type=int, default=512)
    ap.add_argument("--only", default="", help="Optional comma-separated slugs to render")
    ap.add_argument("--log", default="artifacts/pilot-3d-render.log")
    args = ap.parse_args(argv)

    import bpy  # noqa: F401 - only available inside Blender

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    entries = manifest.get("objects", [])
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    if only:
        entries = [e for e in entries if e.get("slug") in only]
    glb_dir = Path(args.glb_dir).resolve()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = Path(args.log).resolve()
    log_path.parent.mkdir(parents=True, exist_ok=True)

    lines: list[str] = []

    def log(msg: str):
        print(msg, flush=True)
        lines.append(msg)

    try:
        log(f"render_ortho_cel: CYCLES CPU {SAMPLES} samples, {args.size}px, {len(entries)} object(s)")
        for entry in entries:
            process_object(bpy, entry, glb_dir, out_dir, args.size, log)
        log(f"render_ortho_cel ok: {len(entries)} object(s) -> {out_dir}")
    except Exception as exc:
        import traceback

        msg = str(exc).replace("\n", " ")
        print(f"::error::RENDER_EXCEPTION: {msg}", flush=True)
        tb = traceback.format_exc()
        print(tb, flush=True)
        lines.append(tb)
        log_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        raise
    log_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    main()
