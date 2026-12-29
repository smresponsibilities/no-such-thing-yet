#!/usr/bin/env python3
"""Hard pixel-level QA gate for the pilot-3d Blender renders (Pillow).

Checks every pilot object's full sprite (<slug>.png) plus its <slug>.rig.json:
  * PNG is not blank, all four outer corners are transparent (alpha == 0)
  * opaque coverage is between 4% and 85%
  * at least 2 distinct non-ink interior colors (catches flat-black shader failures)
  * articulated slugs (cow, horse, fox, cart, tank, chest) have partCount >= 2
  * tank: Tank_Gun / Tank_Turret are never classified as wheel (must be turret)
  * chest: chest_lid is never selected as the body

Prints a compact plain-text summary table to stdout:
  slug | mode | parts | pivots | hullVerts | opaquePct | renderMs | roles

Usage:
  python tools/assets/validate_pilot_renders.py \
      --pack packs/pilot-3d --report artifacts/pilot-3d-report.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

# Pilot slugs + Core 50 / India kitbash slugs that must render as multi-part rigs.
ARTICULATED = {
    "cow", "horse", "fox", "cart", "tank", "chest",
    "wagon", "bicycle", "plane", "robot", "turtle", "fan", "tiffin", "handpump", "diya",
}
INK = (0x1B, 0x1B, 0x1B)
INK_TOLERANCE = 40
MIN_COVERAGE = 0.04
MAX_COVERAGE = 0.85
MIN_NON_INK_COLORS = 2
ALPHA_OPAQUE = 200
COLOR_QUANT = 16  # bucket RGB channels to 16-step bins for robust distinct-color counting


def is_ink(rgb: tuple[int, int, int]) -> bool:
    return all(abs(int(rgb[i]) - INK[i]) <= INK_TOLERANCE for i in range(3))


def check_sprite(png_path: Path) -> dict:
    errors: list[str] = []
    img = Image.open(png_path)
    img.load()
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    corners = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    corner_alphas = [px[c][3] for c in corners]
    if any(a != 0 for a in corner_alphas):
        errors.append(f"opaque outer corner (corner alphas={corner_alphas})")

    total = w * h
    opaque = 0
    non_ink_colors: set[tuple[int, int, int]] = set()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if a >= ALPHA_OPAQUE:
                opaque += 1
                if not is_ink((r, g, b)):
                    non_ink_colors.add((r // COLOR_QUANT, g // COLOR_QUANT, b // COLOR_QUANT))
    coverage = opaque / float(total) if total else 0.0
    if opaque == 0:
        errors.append("blank sprite (no opaque pixels)")
    if coverage < MIN_COVERAGE:
        errors.append(f"opaque coverage {coverage * 100:.2f}% < {MIN_COVERAGE * 100:.0f}%")
    if coverage > MAX_COVERAGE:
        errors.append(f"opaque coverage {coverage * 100:.2f}% > {MAX_COVERAGE * 100:.0f}%")
    if len(non_ink_colors) < MIN_NON_INK_COLORS:
        errors.append(
            f"only {len(non_ink_colors)} distinct non-ink interior color(s) (need >= {MIN_NON_INK_COLORS})"
        )
    return {
        "width": w,
        "height": h,
        "opaquePct": round(coverage * 100.0, 2),
        "nonInkColors": len(non_ink_colors),
        "errors": errors,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Hard pixel-level QA gate for pilot-3d renders")
    ap.add_argument("--pack", default="packs/pilot-3d", help="Pack directory with objects.json + renders/")
    ap.add_argument("--renders", default="", help="Renders directory (default <pack>/renders)")
    ap.add_argument("--report", default="artifacts/pilot-3d-report.json", help="Optional pilot report JSON")
    args = ap.parse_args(argv)

    pack_dir = Path(args.pack)
    renders_dir = Path(args.renders) if args.renders else pack_dir / "renders"
    objects_doc = json.loads((pack_dir / "objects.json").read_text(encoding="utf-8"))
    objects = objects_doc if isinstance(objects_doc, list) else objects_doc.get("objects", [])
    report = None
    report_path = Path(args.report) if args.report else None
    if report_path is not None and report_path.exists():
        report = json.loads(report_path.read_text(encoding="utf-8"))
    report_by_slug = {}
    if report:
        report_by_slug = {o.get("slug"): o for o in report.get("objects", [])}

    rows: list[str] = []
    failures: list[str] = []
    for obj in objects:
        oid = str(obj.get("id", ""))
        slug = oid.split(".", 1)[1] if "." in oid else oid
        png = renders_dir / f"{slug}.png"
        rig_path = renders_dir / f"{slug}.rig.json"
        slug_errors: list[str] = []
        sprite_stats = {"opaquePct": None}
        rig: dict = {}
        if not png.exists():
            slug_errors.append(f"missing render {png}")
        else:
            try:
                sprite_stats = check_sprite(png)
                slug_errors.extend(sprite_stats["errors"])
            except Exception as exc:  # noqa: BLE001 - report as QA failure
                slug_errors.append(f"could not read {png}: {exc}")
        if not rig_path.exists():
            slug_errors.append(f"missing rig metadata {rig_path}")
        else:
            rig = json.loads(rig_path.read_text(encoding="utf-8"))

        parts = rig.get("parts", []) if isinstance(rig, dict) else []
        part_count = int(rig.get("partCount", len(parts)) if rig else 0)
        pivot_count = int(rig.get("pivotCount", len(rig.get("pivots", []))) if rig else 0)
        mode = rig.get("separationMode", "?") if rig else "?"
        render_ms = rig.get("renderMs") if rig else None
        hull_verts = len(rig.get("convexHullPx", [])) if rig else 0
        repro = report_by_slug.get(slug, {})
        if render_ms is None:
            render_ms = repro.get("renderMs")
        if not mode or mode == "?":
            mode = repro.get("separationMode", "?")
        roles = [str(p.get("role", "?")) for p in parts]
        role_summary = ",".join(
            f"{p.get('sourceName', p.get('name', '?'))}:{p.get('role', '?')}" for p in parts
        )

        if slug in ARTICULATED and part_count < 2:
            slug_errors.append(f"articulated slug has partCount {part_count} < 2 (silent rigid fallback)")
        if part_count < 1:
            slug_errors.append("partCount < 1")

        if slug == "tank":
            for p in parts:
                src_name = str(p.get("sourceName", ""))
                low = src_name.lower()
                if "gun" in low or "turret" in low:
                    if p.get("role") == "wheel":
                        slug_errors.append(f"{src_name} assigned role=wheel (must be turret)")
                    elif p.get("role") != "turret":
                        slug_errors.append(f"{src_name} assigned role={p.get('role')!r} (must be turret)")
            if not any(p.get("role") == "turret" for p in parts):
                slug_errors.append("tank has no turret part")

        if slug == "chest":
            for p in parts:
                if p.get("role") == "body" and "lid" in str(p.get("sourceName", "")).lower():
                    slug_errors.append(f"chest body selected child mesh {p.get('sourceName')!r}")

        for err in slug_errors:
            failures.append(f"{slug}: {err}")

        rows.append(
            " | ".join(
                [
                    slug,
                    str(mode),
                    str(part_count),
                    str(pivot_count),
                    str(hull_verts),
                    f"{sprite_stats['opaquePct']:.2f}" if sprite_stats.get("opaquePct") is not None else "?",
                    f"{float(render_ms):.1f}" if isinstance(render_ms, (int, float)) else "?",
                    role_summary,
                ]
            )
        )

    header = "slug | mode | parts | pivots | hullVerts | opaquePct | renderMs | roles"
    width = max(len(header), max((len(r) for r in rows), default=0))
    print(header)
    print("-" * width)
    for row in rows:
        print(row)
    print("-" * width)
    if failures:
        for f in failures:
            print(f"FAIL {f}")
        print(f"validate_pilot_renders FAILED: {len(failures)} error(s) across {len(objects)} object(s)")
        return 1
    print(f"validate_pilot_renders ok: {len(objects)} object(s) passed pixel QA")
    return 0


if __name__ == "__main__":
    sys.exit(main())
