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
  1. imports the CC0 .glb and separates articulated parts by one of three modes:
       mesh_nodes   - multiple mesh objects; role regexes + largest non-child body
       bone_groups  - rigged single-mesh GLBs; vertex-weight semantic groups + holes_fill
       loose_islands- single-mesh wheeled props; loose mesh islands -> wheel children
       rigid        - single mesh with no separable parts
  2. normalizes to unit height with min_z = 0 and rotates the longest horizontal
     axis onto +X; rigged models auto-face +X using the Head/Neck bone X-position
     (explicit `yawDeg` in the manifest overrides the automatic facing rotation);
  3. replaces all materials with a directional 2-tone flat cel shader
     (Geometry Normal DOT key light -> constant ramp stop at 0.15 -> two Emissions)
     snapped to the 24-token semantic palette;
  4. renders with CYCLES on CPU, 16 samples, transparent film, 512x512 RGBA PNG,
     10% margin, ~1.5% bold ink silhouette outline via Freestyle;
  5. renders the full sprite (<slug>.png), a zero-hole body sprite
     (<slug>.body.png, child wheels/limbs hidden with hide_render = True) and one
     sprite per child part (<slug>.<child>.png, all other meshes hidden);
  6. writes <slug>.rig.json with normalized 2D pivots/sockets, convex hulls
     (<= 8 vertices) and telemetry (renderMs, separationMode, partCount, pivotCount).
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kitbash_recipes  # noqa: E402 - stdlib-only metadata; bpy is imported lazily inside builders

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
KEY_LIGHT_DIR = (-0.55, -0.45, 0.70)
CEL_STOP = 0.15
MAX_CHILD_PARTS = 6

# Strict, non-overlapping child-role regexes. "tank" is intentionally NOT a wheel keyword.
ROLE_PATTERNS = {
    "wheel": ("wheel", "tyre", "tire", "track", "tread"),
    "turret": ("turret", "gun", "cannon", "barrel_gun", "blade", "vane"),
    "lid": ("lid", "door", "hinge", "cover"),
    "limb": ("leg", "limb", "arm", "hoof", "paw", "claw", "head", "tail", "wing"),
}
ROLE_ORDER = ("wheel", "turret", "lid", "limb")
LEG_KEYWORDS = ("leg", "thigh", "shin", "calf", "foot", "hoof", "paw", "claw", "arm", "finger", "hand", "toe", "limb")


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


def normalized_key_light() -> tuple[float, float, float]:
    n = math.sqrt(sum(c * c for c in KEY_LIGHT_DIR))
    return tuple(c / n for c in KEY_LIGHT_DIR)  # type: ignore[return-value]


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


def classify_role(name: str) -> str | None:
    """Strict child-role classification; returns None for non-child meshes (body/static)."""
    low = name.lower()
    for role in ROLE_ORDER:
        if any(k in low for k in ROLE_PATTERNS[role]):
            return role
    return None


def child_slug(name: str, used: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "part"
    slug, n = base, 2
    while slug in used:
        slug = f"{base}-{n}"
        n += 1
    used.add(slug)
    return slug


def strip_baked(name: str) -> str:
    return name[:-6] if name.endswith("_baked") else name


def leg_sign(low: str, head_x: float, head_y: float, cx: float, cy: float) -> str:
    tokens = set(re.split(r"[^a-z0-9]+", low))
    left = "left" in low or "l" in tokens or low.endswith(".l") or low.endswith("_l")
    right = "right" in low or "r" in tokens or low.endswith(".r") or low.endswith("_r")
    front = any(k in low for k in ("front", "fore", "fwd")) or "f" in tokens
    back = any(k in low for k in ("back", "hind", "rear", "heel")) or "b" in tokens
    if not left and not right:
        left = head_y >= cy
    if not front and not back:
        front = head_x >= cx
    return ("f" if front else "b") + ("l" if left else "r")


def semantic_for_bone(name: str, head=None, cx: float = 0.0, cy: float = 0.0) -> str:
    low = name.lower()
    if "tail" in low:
        return "tail"
    if "head" in low and "forehead" not in low:
        return "head"
    if any(k in low for k in LEG_KEYWORDS):
        hx = float(head[0]) if head is not None else cx
        hy = float(head[1]) if head is not None else cy
        return "leg_" + leg_sign(low, hx, hy, cx, cy)
    return "body"


def role_from_semantic(group: str) -> str:
    return "limb"


def island_face_components(mesh) -> list[list[int]]:
    """Connected face islands of a mesh (union-find over shared edges)."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(mesh)
    try:
        bm.faces.ensure_lookup_table()
        n = len(bm.faces)
        parent = list(range(n))

        def find(a: int) -> int:
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        def union(a: int, b: int) -> None:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        for e in bm.edges:
            linked = [f.index for f in e.link_faces]
            for i in range(1, len(linked)):
                union(linked[0], linked[i])
        comps: dict[int, list[int]] = {}
        for f in bm.faces:
            comps.setdefault(find(f.index), []).append(f.index)
        return sorted(comps.values(), key=lambda c: c[0])
    finally:
        bm.free()


def island_bbox(mesh, face_indices: list[int]):
    xs: list[float] = []
    ys: list[float] = []
    zs: list[float] = []
    seen: set[int] = set()
    for fi in face_indices:
        for vi in mesh.polygons[fi].vertices:
            if vi in seen:
                continue
            seen.add(vi)
            co = mesh.vertices[vi].co
            xs.append(float(co.x))
            ys.append(float(co.y))
            zs.append(float(co.z))
    if not xs:
        return None
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


# ---------------------------------------------------------------------------
# Blender implementation
# ---------------------------------------------------------------------------
def make_cel_material(bpy, base_hex: str, shade_hex: str, name: str):
    """Directional 2-tone toon shader: Normal DOT key-light -> constant stop 0.15."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    dot = nt.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = normalized_key_light()

    ramp.color_ramp.interpolation = "CONSTANT"
    e0 = ramp.color_ramp.elements[0]
    e1 = ramp.color_ramp.elements[1]
    e0.position = CEL_STOP
    e0.color = (0.0, 0.0, 0.0, 1.0)
    e1.position = 1.0
    e1.color = (1.0, 1.0, 1.0, 1.0)

    shade = nt.nodes.new("ShaderNodeEmission")
    shade.inputs["Color"].default_value = hex_to_linear_rgba(shade_hex)
    shade.inputs["Strength"].default_value = 1.0
    base = nt.nodes.new("ShaderNodeEmission")
    base.inputs["Color"].default_value = hex_to_linear_rgba(base_hex)
    base.inputs["Strength"].default_value = 1.0

    nt.links.new(geo.outputs["Normal"], dot.inputs[0])
    nt.links.new(dot.outputs["Value"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["Fac"])
    nt.links.new(shade.outputs["Emission"], mix.inputs[1])
    nt.links.new(base.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def bake_static_meshes(bpy):
    """Bake evaluated meshes (armature pose + modifiers) into static objects in world space."""
    from mathutils import Matrix

    scene = bpy.context.scene
    bpy.context.view_layer.update()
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
        for key in o.keys():
            try:
                no[key] = o[key]
            except Exception:  # noqa: BLE001 - skip non-copyable custom props
                pass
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


def volume_of(o) -> float:
    mn, mx = bbox_of([o])
    return float((mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]))


def world_bbox_center(objs):
    from mathutils import Vector

    mins = [float("inf")] * 3
    maxs = [-float("inf")] * 3
    count = 0
    for o in objs:
        mw = o.matrix_world
        for v in o.data.vertices:
            co = mw @ v.co
            for i in range(3):
                mins[i] = min(mins[i], float(co[i]))
                maxs[i] = max(maxs[i], float(co[i]))
            count += 1
    if not count:
        return Vector((0.0, 0.0, 0.0))
    return Vector(tuple(0.5 * (mins[i] + maxs[i]) for i in range(3)))


def detect_nose_ref(bpy, meshes_orig, armatures):
    """Return (head_world, center_world) from the Head/Neck bone, or None for non-rigged models."""
    if not armatures or not meshes_orig:
        return None
    center = world_bbox_center(meshes_orig)
    ordered: list = []
    for arm in armatures:
        bones = list(arm.pose.bones)
        for target in ("head", "neck"):
            ordered.extend((arm, b) for b in bones if b.name.lower() == target)
            ordered.extend((arm, b) for b in bones if target in b.name.lower() and b.name.lower() != target)
        if ordered:
            break
    if not ordered:
        return None
    arm, bone = ordered[0]
    head_world = arm.matrix_world @ bone.head
    return head_world, center


def normalize_objects(bpy, meshes, slug: str, log, yaw_deg=None, nose_ref=None):
    """Unit height, min_z=0, longest horizontal axis -> +X, nose-facing +X, centred on XY."""
    from mathutils import Matrix, Vector

    mins, maxs = bbox_of(meshes)
    height = float(maxs[2] - mins[2])
    if not math.isfinite(height) or height <= 1e-6:
        raise RuntimeError(f"{slug}: degenerate mesh height {height}")
    dx, dy = float(maxs[0] - mins[0]), float(maxs[1] - mins[1])
    total = Matrix.Identity(4)
    rotated = dy > dx
    if rotated:
        rot = Matrix.Rotation(math.radians(90.0), 4, "Z")
        for o in meshes:
            o.data.transform(rot)
        total = rot @ total
        if nose_ref is not None:
            nose_ref = (rot @ nose_ref[0], rot @ nose_ref[1])
        mins, maxs = bbox_of(meshes)

    # Facing: explicit manifest yawDeg overrides; otherwise auto +X nose-facing from Head/Neck bone.
    auto_flip = False
    if yaw_deg is not None:
        yaw_applied = float(yaw_deg)
    elif nose_ref is not None:
        head_pt, center_pt = nose_ref
        auto_flip = (float(head_pt.x) - float(center_pt.x)) < 0.0
        yaw_applied = 180.0 if auto_flip else 0.0
    else:
        yaw_applied = 0.0
    if abs(yaw_applied) > 1e-6:
        rot2 = Matrix.Rotation(math.radians(yaw_applied), 4, "Z")
        for o in meshes:
            o.data.transform(rot2)
        total = rot2 @ total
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
    total = m @ total
    mins, maxs = bbox_of(meshes)
    info = {
        "unitHeight": 1.0,
        "minZ": 0.0,
        "longestHorizontalAxis": "+X",
        "rotatedZ": rotated,
        "yawAppliedDeg": yaw_applied,
        "autoNoseFlip": auto_flip,
        "yawOverride": yaw_deg is not None,
        "heightBefore": round(height, 6),
        "widthX": round(float(maxs[0] - mins[0]), 6),
        "depthY": round(float(maxs[1] - mins[1]), 6),
        "scale": round(scale, 6),
    }
    log(
        f"  normalize: height {height:.4f} -> 1.0, rotated={rotated}, yaw={yaw_applied:.1f} "
        f"(autoFlip={auto_flip}), widthX={info['widthX']:.4f}"
    )
    return info, total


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
    # Strict color management: "Standard" must be set, never silently fall back to Filmic/AgX.
    scene.view_settings.view_transform = "Standard"
    if scene.view_settings.view_transform != "Standard":
        raise RuntimeError(f"could not set Standard view transform (got {scene.view_settings.view_transform!r})")
    scene.view_settings.look = "None"
    # World stays transparent because of film_transparent; no lights needed for Emission shaders.
    if hasattr(scene.render, "use_freestyle"):
        scene.render.use_freestyle = True
    vl = scene.view_layers[0]
    if hasattr(vl, "use_freestyle"):
        vl.use_freestyle = True
    fs = vl.freestyle_settings
    if hasattr(fs, "as_render_pass"):
        fs.as_render_pass = False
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


# ---------------------------------------------------------------------------
# Separation helpers
# ---------------------------------------------------------------------------
def fill_holes(mesh, log=None, label: str = "") -> int:
    """Fill open boundary loops (holes left where child limbs were split off the body mesh)."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(mesh)
    try:
        boundary = [e for e in bm.edges if e.is_boundary]
        if not boundary:
            return 0
        bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
        bm.to_mesh(mesh)
        if log is not None:
            log(f"  holes_fill: sealed {len(boundary)} boundary edge(s) on {label}")
        return len(boundary)
    finally:
        bm.free()


def unparent_keep_world(obj) -> None:
    mw = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = mw


def prepare_bone_groups(bpy, mesh_obj, arm_obj, log) -> list:
    """Split a rigged single-mesh GLB into semantic parts by vertex-weight groups.

    Runs BEFORE baking so the armature modifier still poses every split. The original mesh
    is removed and the split objects (with armature modifiers intact) remain for bake_static_meshes.
    """
    import bmesh

    scene = bpy.context.scene
    me = mesh_obj.data
    mw = mesh_obj.matrix_world

    # World-space bone heads and mesh centre (rest pose).
    mins = [float("inf")] * 3
    maxs = [-float("inf")] * 3
    for v in me.vertices:
        co = mw @ v.co
        for i in range(3):
            mins[i] = min(mins[i], float(co[i]))
            maxs[i] = max(maxs[i], float(co[i]))
    cx = 0.5 * (mins[0] + maxs[0]) if math.isfinite(mins[0]) else 0.0
    cy = 0.5 * (mins[1] + maxs[1]) if math.isfinite(mins[1]) else 0.0

    def bone_world_head(name: str):
        pb = arm_obj.pose.bones.get(name)
        if pb is not None:
            return arm_obj.matrix_world @ pb.head
        b = arm_obj.data.bones.get(name)
        if b is not None:
            return arm_obj.matrix_world @ b.head_local
        return None

    bone_sem: dict[str, str] = {}
    for b in arm_obj.data.bones:
        bone_sem[b.name] = semantic_for_bone(b.name, bone_world_head(b.name), cx, cy)

    vg_sem: dict[int, str] = {}
    for vg in mesh_obj.vertex_groups:
        vg_sem[vg.index] = bone_sem.get(vg.name) or semantic_for_bone(vg.name, bone_world_head(vg.name), cx, cy)

    # Assign every polygon to its majority (weight-summed) semantic vertex group.
    labels: list[str] = []
    counts: dict[str, int] = {}
    for poly in me.polygons:
        scores: dict[str, float] = {}
        for vi in poly.vertices:
            for g in me.vertices[vi].groups:
                sem = vg_sem.get(g.group)
                if sem is not None and g.weight > 0.0:
                    scores[sem] = scores.get(sem, 0.0) + float(g.weight)
        if scores:
            label = max(scores.items(), key=lambda kv: (kv[1], 0 if kv[0] == "body" else 1))[0]
        else:
            label = "body"
        labels.append(label)
        counts[label] = counts.get(label, 0) + 1

    if counts.get("body", 0) == 0:
        raise RuntimeError(
            f"{mesh_obj.name}: bone_groups found no body polygons (groups={sorted(counts)}); "
            "refusing to pick a child limb as body"
        )

    # Root bone world head for each child semantic group (pivot source).
    group_pivots: dict[str, list[float]] = {}
    for sem in counts:
        if sem == "body":
            continue
        names = [n for n, s in bone_sem.items() if s == sem]
        if not names:
            continue
        names_set = set(names)
        roots = [
            n for n in names
            if not (arm_obj.data.bones[n].parent and arm_obj.data.bones[n].parent.name in names_set)
        ]
        root_name = sorted(roots)[0] if roots else sorted(names)[0]
        pt = bone_world_head(root_name)
        if pt is not None:
            group_pivots[sem] = [float(pt[0]), float(pt[1]), float(pt[2])]

    created = []
    base_name = strip_baked(mesh_obj.name)
    for sem in sorted(counts, key=lambda s: (s != "body", s)):
        keep = {i for i, label in enumerate(labels) if label == sem}
        new_me = me.copy()
        bm = bmesh.new()
        bm.from_mesh(new_me)
        try:
            bm.faces.ensure_lookup_table()
            doomed = [f for f in bm.faces if f.index not in keep]
            if doomed:
                bmesh.ops.delete(bm, geom=doomed, context="FACES")
            bm.to_mesh(new_me)
        finally:
            bm.free()
        no = mesh_obj.copy()
        no.data = new_me
        unparent_keep_world(no)
        no.name = f"{base_name}__{sem}"
        scene.collection.objects.link(no)
        no["semantic_role"] = "body" if sem == "body" else role_from_semantic(sem)
        no["semantic_group"] = sem
        no["source_name"] = base_name if sem == "body" else f"{base_name}.{sem}"
        if sem in group_pivots:
            no["pivot_world"] = group_pivots[sem]
        created.append(no)

    bpy.data.objects.remove(mesh_obj, do_unlink=True)
    log(f"  bone_groups: {len(created)} part(s) from vertex weights, pivots={sorted(group_pivots)}")
    return created


def extract_submesh_object(bpy, src_obj, face_indices, name: str):
    """Clone src_obj keeping only the given polygon indices."""
    import bmesh

    keep = set(face_indices)
    me = src_obj.data.copy()
    bm = bmesh.new()
    bm.from_mesh(me)
    try:
        bm.faces.ensure_lookup_table()
        doomed = [f for f in bm.faces if f.index not in keep]
        if doomed:
            bmesh.ops.delete(bm, geom=doomed, context="FACES")
        bm.to_mesh(me)
    finally:
        bm.free()
    no = src_obj.copy()
    no.data = me
    unparent_keep_world(no)
    no.name = name
    bpy.context.scene.collection.objects.link(no)
    return no


def separate_loose_islands(bpy, src_obj, slug: str, log):
    """Split a single-mesh wheeled prop into wheel children + merged body by mesh islands.

    A wheel island touches the ground (bottom contact) and has a near-circular side aspect
    ratio (width_x / height_z in 0.75..1.30). Returns (body_obj, [(wheel_obj, pivot_world, source_name)])
    or None when no wheel islands are found.
    """
    mesh = src_obj.data
    islands = island_face_components(mesh)
    if len(islands) < 2:
        return None
    omins, omaxs = bbox_of([src_obj])
    height = float(omaxs[2] - omins[2])
    if height <= 1e-6:
        return None
    zmin = float(omins[2])

    wheel_candidates = []
    for fi_list in islands:
        bb = island_bbox(mesh, fi_list)
        if bb is None:
            continue
        imins, imaxs = bb
        dx = float(imaxs[0] - imins[0])
        dz = float(imaxs[2] - imins[2])
        if dz <= 1e-6:
            continue
        ratio = dx / dz
        bottom_contact = float(imins[2]) <= zmin + 0.15 * height
        if bottom_contact and 0.75 <= ratio <= 1.30:
            cxw = 0.5 * (float(imins[0]) + float(imaxs[0]))
            cyw = 0.5 * (float(imins[1]) + float(imaxs[1]))
            czw = 0.5 * (float(imins[2]) + float(imaxs[2]))
            wheel_candidates.append((fi_list, (cxw, cyw, czw), ratio))
    if not wheel_candidates:
        return None
    # Deterministic order: left to right (x ascending), cap at MAX_CHILD_PARTS.
    wheel_candidates.sort(key=lambda item: item[1][0])
    wheel_candidates = wheel_candidates[:MAX_CHILD_PARTS]
    wheel_faces: set[int] = set()
    wheel_specs = []
    for idx, (fi_list, pivot, ratio) in enumerate(wheel_candidates):
        wheel_faces.update(fi_list)
        wobj = extract_submesh_object(bpy, src_obj, fi_list, f"{strip_baked(src_obj.name)}__wheel_{idx + 1}")
        source_name = f"{strip_baked(src_obj.name)}_wheel_{idx + 1}"
        wobj["source_name"] = source_name
        wheel_specs.append((wobj, list(pivot), source_name, ratio))
    body_faces = [i for i in range(len(mesh.polygons)) if i not in wheel_faces]
    if not body_faces:
        for wobj, _, _, _ in wheel_specs:
            bpy.data.objects.remove(wobj, do_unlink=True)
        return None
    body_obj = extract_submesh_object(bpy, src_obj, body_faces, strip_baked(src_obj.name) + "__body")
    base_name = strip_baked(src_obj.name)
    body_obj["source_name"] = base_name
    bpy.data.objects.remove(src_obj, do_unlink=True)
    log(
        f"  loose_islands: {len(wheel_specs)} wheel island(s) from {base_name} "
        f"(ratios={[round(w[3], 2) for w in wheel_specs]})"
    )
    return body_obj, [(w, p, n) for w, p, n, _ in wheel_specs]


def process_object(bpy, entry: dict, glb_dir: Path, out_dir: Path, size: int, log):
    t0 = time.perf_counter()
    slug = entry["slug"]
    recipe_name = entry.get("recipe")
    glb = glb_dir / f"{slug}.glb"
    if not recipe_name and not glb.exists():
        raise FileNotFoundError(f"missing {glb} (run validate_3d_manifest.py --download-dir {glb_dir})")
    log(f"render {entry['id']} ({entry['category']}): {recipe_name + ' [kitbash recipe]' if recipe_name else glb.name}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    recipe_specs: list[dict] = []
    if recipe_name:
        recipe_specs = kitbash_recipes.build_recipe(bpy, recipe_name, log)
        orig_meshes = [s["obj"] for s in recipe_specs]
        armatures = []
    else:
        bpy.ops.import_scene.gltf(filepath=str(glb))
        orig_meshes = [o for o in scene.objects if o.type == "MESH"]
        armatures = [o for o in scene.objects if o.type == "ARMATURE"]
    if not orig_meshes:
        raise RuntimeError(f"{slug}: no mesh objects in {recipe_name or glb}")
    skinned = [o for o in orig_meshes if o.vertex_groups and any(m.type == "ARMATURE" for m in o.modifiers)]
    rig_kind = str(entry.get("rig", "rigid")).lower()
    wheeled = rig_kind == "wheeled" or "wheeled" in str(entry.get("category", ""))
    yaw_override = entry.get("yawDeg", None)
    nose_ref = detect_nose_ref(bpy, orig_meshes, armatures)

    separation_mode = "rigid"
    part_specs: list[dict] = []
    static_meshes: list = []
    body_obj = None
    wheel_specs: list = []

    if recipe_specs:
        separation_mode = "kitbash_recipe"
        baked = orig_meshes
        part_specs = []
        for s in recipe_specs:
            spec = {
                "obj": s["obj"],
                "role": s["role"],
                "sourceName": s["sourceName"],
                "pivotWorld": s.get("pivotWorld"),
                "pivotSource": s.get("pivotSource") or "mesh_bbox",
            }
            if s.get("cavity") is not None:
                spec["cavity"] = json.loads(json.dumps(s["cavity"]))
            if s.get("hinge") is not None:
                spec["hinge"] = json.loads(json.dumps(s["hinge"]))
            part_specs.append(spec)
        body_obj = part_specs[0]["obj"]
        static_meshes = []
    elif len(skinned) == 1 and len(orig_meshes) == 1 and armatures:
        separation_mode = "bone_groups"
        prepare_bone_groups(bpy, skinned[0], armatures[0], log)
        baked = bake_static_meshes(bpy)
        body_candidates = [o for o in baked if o.get("semantic_role") == "body"]
        if len(body_candidates) != 1:
            raise RuntimeError(f"{slug}: bone_groups expected 1 body mesh, got {len(body_candidates)}")
        body_obj = body_candidates[0]
        for o in baked:
            base = o.get("source_name") or strip_baked(o.name)
            o["source_name"] = base
            o.name = base
        fill_holes(body_obj.data, log, f"{slug} body")
        child_objs = [o for o in baked if o is not body_obj]
        child_objs.sort(key=lambda o: str(o.get("semantic_group", "")))
        part_specs = [
            {"obj": body_obj, "role": "body", "sourceName": body_obj["source_name"], "pivotWorld": None, "pivotSource": "mesh_bbox"}
        ]
        for c in child_objs[:MAX_CHILD_PARTS]:
            pw = c.get("pivot_world")
            part_specs.append(
                {
                    "obj": c,
                    "role": "limb",
                    "sourceName": c["source_name"],
                    "pivotWorld": [float(pw[0]), float(pw[1]), float(pw[2])] if pw else None,
                    "pivotSource": "bone_root" if pw else "mesh_bbox",
                }
            )
        static_meshes = [o for o in child_objs[MAX_CHILD_PARTS:]]
    else:
        baked = bake_static_meshes(bpy)
        for o in baked:
            base = strip_baked(o.name)
            o["source_name"] = base
            o.name = base

        if len(baked) > 1:
            separation_mode = "mesh_nodes"
            non_child = [o for o in baked if classify_role(o["source_name"]) is None]
            child_all = [o for o in baked if classify_role(o["source_name"]) is not None]
            if not non_child:
                raise RuntimeError(f"{slug}: all mesh nodes classified as children; cannot pick non-child body")
            body_obj = max(non_child, key=lambda o: (volume_of(o), len(o.data.vertices)))
            child_all.sort(key=lambda o: (volume_of(o), len(o.data.vertices)), reverse=True)
            children = [c for c in child_all if c is not body_obj][:MAX_CHILD_PARTS]
            static_meshes = [o for o in baked if o is not body_obj and o not in children]
            part_specs = [
                {"obj": body_obj, "role": "body", "sourceName": body_obj["source_name"], "pivotWorld": None, "pivotSource": "mesh_bbox"}
            ]
            for c in children:
                part_specs.append(
                    {
                        "obj": c,
                        "role": classify_role(c["source_name"]) or "child",
                        "sourceName": c["source_name"],
                        "pivotWorld": None,
                        "pivotSource": "mesh_bbox",
                    }
                )
        else:
            one = baked[0]
            loose = separate_loose_islands(bpy, one, slug, log) if wheeled else None
            if loose is not None:
                separation_mode = "loose_islands"
                body_obj, wheel_specs = loose
                part_specs = [
                    {"obj": body_obj, "role": "body", "sourceName": body_obj["source_name"], "pivotWorld": None, "pivotSource": "mesh_bbox"}
                ]
                for wobj, pw, source_name in wheel_specs[:MAX_CHILD_PARTS]:
                    part_specs.append(
                        {
                            "obj": wobj,
                            "role": "wheel",
                            "sourceName": source_name,
                            "pivotWorld": pw,
                            "pivotSource": "island_center",
                        }
                    )
            else:
                separation_mode = "rigid"
                body_obj = one
                part_specs = [
                    {"obj": body_obj, "role": "body", "sourceName": body_obj["source_name"], "pivotWorld": None, "pivotSource": "mesh_bbox"}
                ]

    meshes = [spec["obj"] for spec in part_specs]
    for o in static_meshes:
        if o not in meshes:
            meshes.append(o)

    norm, norm_matrix = normalize_objects(bpy, meshes, slug, log, yaw_deg=yaw_override, nose_ref=nose_ref)
    # Transform bone-root / wheel-axle pivot points through the same normalization matrix as the meshes.
    from mathutils import Vector

    for spec in part_specs:
        pw = spec.get("pivotWorld")
        if pw:
            pt = norm_matrix @ Vector((float(pw[0]), float(pw[1]), float(pw[2])))
            spec["pivotWorld"] = [float(pt.x), float(pt.y), float(pt.z)]
        for key in ("cavity", "hinge"):
            md = spec.get(key)
            if md and md.get("pivot"):
                mp = norm_matrix @ Vector((float(md["pivot"][0]), float(md["pivot"][1]), float(md["pivot"][2])))
                md = dict(md)
                md["pivot"] = [float(mp.x), float(mp.y), float(mp.z)]
                spec[key] = md
    scene = configure_scene(bpy, size)

    # Safe object names: body + part_<n>_<source>; original names remain in sourceName.
    body_obj.name = "body"
    for i, spec in enumerate(part_specs[1:]):
        safe = re.sub(r"[^A-Za-z0-9]+", "_", spec["sourceName"])
        spec["obj"].name = f"part_{i + 1}_{safe}"

    # Unified palette-snapped 2-tone directional cel material for every mesh.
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
    all_meshes = meshes
    static_structure = [body_obj] + [o for o in static_meshes if o in meshes]

    # 1. Full cel render (all parts visible).
    render_view(bpy, scene, all_meshes, all_meshes, full_path, size)
    # 2. Zero-hole body render: articulated child wheels/limbs use hide_render = True.
    render_view(bpy, scene, all_meshes, static_structure, body_path, size)
    # 3. Per-child part renders: single articulated child visible, everything else hidden.
    used_slugs: set[str] = {"body"}
    for spec in part_specs[1:]:
        cslug = child_slug(spec["sourceName"], used_slugs)
        spec["slug"] = cslug
        cpath = out_dir / f"{slug}.{cslug}.png"
        render_view(bpy, scene, all_meshes, [spec["obj"]], cpath, size)
        spec["sprite"] = f"{slug}.{cslug}.png"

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
    def part_record(spec: dict, sprite: str):
        o = spec["obj"]
        mn, mx = bbox_of([o])
        pw = spec.get("pivotWorld")
        if pw:
            cxw, czw = float(pw[0]), float(pw[2])
            px, py = world_to_pixel(cxw, czw, ortho_scale, size)
            pivot_source = spec.get("pivotSource", "bone_root")
        else:
            cxw = 0.5 * (float(mn[0]) + float(mx[0]))
            czw = 0.5 * (float(mn[2]) + float(mx[2]))
            px, py = world_to_pixel(cxw, czw, ortho_scale, size)
            pivot_source = "mesh_bbox"
        x0, y0 = world_to_pixel(float(mn[0]), float(mx[2]), ortho_scale, size)
        x1, y1 = world_to_pixel(float(mx[0]), float(mn[2]), ortho_scale, size)
        rec = {
            "name": o.name,
            "sourceName": spec["sourceName"],
            "role": spec["role"],
            "sprite": sprite,
            "pivotSource": pivot_source,
            "pivotPixel": [round(px, 2), round(py, 2)],
            "pivotNormalized": [round(px / size, 5), round(py / size, 5)],
            "pivotUnit": [round(cxw, 5), round(czw, 5)],
            "bboxPixel": [round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)],
            "bboxNormalized": [round(x0 / size, 5), round(y0 / size, 5), round(x1 / size, 5), round(y1 / size, 5)],
            "sizeUnit": [round(float(mx[0] - mn[0]), 5), round(float(mx[2] - mn[2]), 5)],
        }
        rec["pivot"] = rec["pivotUnit"]  # normalized 2D pivot in unit-height object space
        rec["sockets"] = []
        if spec.get("cavity") is not None:
            rec["cavity"] = spec["cavity"]
        if spec.get("hinge") is not None:
            rec["hinge"] = spec["hinge"]
        return rec

    parts = [part_record(part_specs[0], f"{slug}.body.png")]
    parts[0]["sprite"] = f"{slug}.png"
    for spec in part_specs[1:]:
        rec = part_record(spec, spec.get("sprite", f"{slug}.body.png"))
        rec["sockets"] = []
        parts.append(rec)

    # Sockets: body base/top/rider, wheel axles, limb grips, generic mounts.
    sockets = []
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

    render_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    telemetry = {
        "renderMs": render_ms,
        "separationMode": separation_mode,
        "partCount": len(part_specs),
        "pivotCount": len(parts),
    }
    rig = {
        "schemaVersion": 1,
        "slug": slug,
        "objectId": entry["id"],
        "name": entry["name"],
        "category": entry["category"],
        "license": "CC0-1.0",
        "licenseVerified": bool(entry.get("licenseVerified", True)),
        "attribution": entry.get("attribution"),
        "archetype": entry.get("archetype"),
        "sourceRepo": entry.get("sourceRepo") or (entry.get("source") or {}).get("repo"),
        "recipe": entry.get("recipe"),
        "source": entry.get("source"),
        "renderMs": render_ms,
        "separationMode": separation_mode,
        "partCount": len(part_specs),
        "pivotCount": len(parts),
        "telemetry": telemetry,
        "render": {
            "engine": "CYCLES",
            "device": "CPU",
            "samples": SAMPLES,
            "size": size,
            "transparentFilm": True,
            "margin": MARGIN_FRACTION,
            "viewTransform": "Standard",
            "look": "None",
            "celShader": {
                "type": "directional-normal-dot-key-light",
                "keyLightDir": list(normalized_key_light()),
                "stop": CEL_STOP,
                "interpolation": "CONSTANT",
            },
            "outline": {"fraction": INK_FRACTION, "pixels": round(size * INK_FRACTION, 2), "color": INK, "engine": "Freestyle silhouette"},
            "zeroHoleSeparation": (
                "bone_groups: child meshes split off and body boundary loops sealed with bmesh.ops.holes_fill; "
                "child meshes use hide_render = True for the body sprite"
            ),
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
            "facing": "side profile from -Y, up +Z; nose faces +X",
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
        f"  wrote {full_path.name}, {body_path.name}, {len(part_specs) - 1} child sprite(s), {rig_path.name} "
        f"(mode={separation_mode}, parts={len(part_specs)}, pivots={len(parts)}, hull={len(hull_tile)} verts, "
        f"base={base_token}/{shade_token}, {render_ms:.1f} ms)"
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
    ap.add_argument("--shard-index", type=int, default=0, help="0-based matrix shard index")
    ap.add_argument("--shard-count", type=int, default=1, help="Number of matrix shards")
    ap.add_argument("--log", default="artifacts/pilot-3d-render.log")
    args = ap.parse_args(argv)

    import bpy  # noqa: F401 - only available inside Blender

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    entries = manifest.get("objects", [])
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    if only:
        entries = [e for e in entries if e.get("slug") in only]
    if args.shard_count > 1:
        if not (0 <= args.shard_index < args.shard_count):
            raise SystemExit(f"invalid shard {args.shard_index}/{args.shard_count}")
        entries = [e for i, e in enumerate(entries) if i % args.shard_count == args.shard_index]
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
