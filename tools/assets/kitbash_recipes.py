#!/usr/bin/env python3
"""Original CC0 procedural kitbash recipes for headless Blender.

Every mesh here is generated from code (no external art, no AI meshes, no re-traced SVG).
Hard-to-find India/global cultural items are first-class:
  charpai, tiffin, kulhad, handpump, jalebi, diya

Metadata is pure Python (no ``bpy`` at import time) so tests and the MCP server can list
recipes outside Blender:

    python tools/assets/kitbash_recipes.py --list
    python tools/assets/kitbash_recipes.py --meta handpump

Recipes declare:
  * parts[] with role/sourceName/pivotWorld -> multi-part ``<slug>.rig.json`` records
  * cavity metadata (concave cylindrical/oil containers) consumed by the v1.1 cellular grid
  * hinge metadata (handpump lever, tiffin lid, diya flame) with a real pivot for hinge motion
"""
from __future__ import annotations

import json
import sys

# Primitive tuples (all coordinates in Blender world space, Z up, camera looks from -Y):
#   ("cube",   (sx, sy, sz),                    (x, y, z), (rx, ry, rz))
#   ("cyl",    radius, depth,                   (x, y, z), (rx, ry, rz))
#   ("cone",   r_bottom, r_top, depth,          (x, y, z), (rx, ry, rz))
#   ("sphere", radius,                          (x, y, z), (sx, sy, sz))
I = (0.0, 0.0, 0.0)


def _part(role, source_name, prims, pivot=None, pivot_source=None, cavity=None, hinge=None):
    p = {"role": role, "sourceName": source_name, "pivotWorld": pivot, "pivotSource": pivot_source, "prims": prims}
    if cavity is not None:
        p["cavity"] = cavity
    if hinge is not None:
        p["hinge"] = hinge
    return p


def _deg(x):
    import math

    return (math.radians(x), 0.0, 0.0)


def _degy(x):
    import math

    return (0.0, math.radians(x), 0.0)


RECIPES: dict[str, dict] = {
    # ------------------------------------------------------------------ India cultural kit
    "charpai": {
        "title": "Charpai (woven cot)",
        "category": "furniture",
        "archetype": "furniture",
        "parts": [
            _part(
                "body", "charpai_frame",
                [
                    ("cube", (0.07, 0.07, 0.42), (-0.56, -0.30, 0.21), I),
                    ("cube", (0.07, 0.07, 0.42), (0.56, -0.30, 0.21), I),
                    ("cube", (0.07, 0.07, 0.42), (-0.56, 0.30, 0.21), I),
                    ("cube", (0.07, 0.07, 0.42), (0.56, 0.30, 0.21), I),
                    ("cube", (1.28, 0.09, 0.09), (0.0, -0.32, 0.44), I),
                    ("cube", (1.28, 0.09, 0.09), (0.0, 0.32, 0.44), I),
                    ("cube", (0.09, 0.70, 0.09), (-0.62, 0.0, 0.44), I),
                    ("cube", (0.09, 0.70, 0.09), (0.62, 0.0, 0.44), I),
                    ("cube", (1.16, 0.58, 0.05), (0.0, 0.0, 0.48), I),
                    ("cube", (0.10, 0.64, 0.05), (-0.30, 0.0, 0.52), I),
                    ("cube", (0.10, 0.64, 0.05), (0.10, 0.0, 0.52), I),
                ],
            )
        ],
    },
    "tiffin": {
        "title": "Tiffin (stacked steel lunch box)",
        "category": "container",
        "archetype": "container",
        "parts": [
            _part(
                "body", "tiffin_tiers",
                [
                    ("cyl", 0.23, 0.20, (0.0, 0.0, 0.12), I),
                    ("cyl", 0.225, 0.18, (0.0, 0.0, 0.32), I),
                    ("cyl", 0.22, 0.16, (0.0, 0.0, 0.50), I),
                    ("cube", (0.44, 0.05, 0.03), (0.0, 0.18, 0.36), I),
                    ("cube", (0.44, 0.05, 0.03), (0.0, -0.18, 0.36), I),
                ],
                cavity={"type": "cylindrical", "radius": 0.18, "depth": 0.42, "pivot": [0.0, 0.0, 0.30], "capacityMl": 600, "stackTiers": 3, "openTop": True},
            ),
            _part(
                "lid", "tiffin_lid",
                [
                    ("cyl", 0.235, 0.05, (0.0, 0.0, 0.64), I),
                    ("cyl", 0.07, 0.035, (0.0, 0.0, 0.69), I),
                    ("cube", (0.26, 0.035, 0.03), (0.0, 0.0, 0.72), I),
                ],
                pivot=[0.0, 0.0, 0.62],
                pivot_source="hinge_pivot",
                hinge={"pivot": [0.0, 0.0, 0.62], "axis": [0.0, 1.0, 0.0], "rangeDeg": [-70.0, 0.0], "kind": "lid"},
            ),
        ],
    },
    "kulhad": {
        "title": "Kulhad (clay chai cup)",
        "category": "container",
        "archetype": "container",
        "parts": [
            _part(
                "body", "kulhad_cup",
                [
                    ("cone", 0.22, 0.33, 0.36, (0.0, 0.0, 0.18), I),
                    ("cyl", 0.345, 0.045, (0.0, 0.0, 0.38), I),
                    ("cyl", 0.27, 0.035, (0.0, 0.0, 0.36), I),
                ],
                cavity={"type": "cylindrical", "radius": 0.27, "depth": 0.30, "pivot": [0.0, 0.0, 0.30], "capacityMl": 180, "openTop": True},
            )
        ],
    },
    "handpump": {
        "title": "Hand pump (hinged lever)",
        "category": "machine",
        "archetype": "tool",
        "parts": [
            _part(
                "body", "handpump_body",
                [
                    ("cube", (0.40, 0.40, 0.09), (0.0, 0.0, 0.045), I),
                    ("cyl", 0.12, 0.78, (0.0, 0.0, 0.48), I),
                    ("cyl", 0.17, 0.10, (0.0, 0.0, 0.88), I),
                    ("cyl", 0.075, 0.42, (0.22, 0.0, 0.72), _degy(55)),
                    ("cyl", 0.06, 0.16, (0.38, 0.0, 0.60), _degy(20)),
                    ("cube", (0.12, 0.18, 0.22), (-0.02, 0.0, 0.30), I),
                ],
            ),
            _part(
                "lid", "handpump_lever",
                [
                    ("cyl", 0.04, 0.86, (0.36, 0.0, 0.98), _degy(-28)),
                    ("cyl", 0.055, 0.16, (0.74, 0.0, 1.14), _degy(90)),
                ],
                pivot=[-0.08, 0.0, 0.84],
                pivot_source="hinge_pivot",
                hinge={"pivot": [-0.08, 0.0, 0.84], "axis": [0.0, 1.0, 0.0], "rangeDeg": [-35.0, 35.0], "kind": "lever"},
            ),
        ],
    },
    "jalebi": {
        "title": "Jalebi (coiled sweet)",
        "category": "food",
        "archetype": "food",
        "parts": [
            _part(
                "body", "jalebi_coil",
                [
                    ("cyl", 0.44, 0.045, (0.0, 0.0, 0.025), I),
                    ("sphere", 0.24, (-0.12, 0.0, 0.13), (1.0, 1.0, 0.45)),
                    ("sphere", 0.22, (0.16, 0.08, 0.14), (1.0, 1.0, 0.45)),
                    ("sphere", 0.20, (0.04, -0.16, 0.14), (1.0, 1.0, 0.45)),
                    ("sphere", 0.18, (0.0, 0.04, 0.22), (1.0, 1.0, 0.45)),
                    ("sphere", 0.16, (-0.20, -0.10, 0.20), (1.0, 1.0, 0.45)),
                ],
            )
        ],
    },
    "diya": {
        "title": "Diya (clay oil lamp)",
        "category": "light",
        "archetype": "structure",
        "parts": [
            _part(
                "body", "diya_bowl",
                [
                    ("cone", 0.26, 0.34, 0.14, (0.0, 0.0, 0.07), I),
                    ("cyl", 0.34, 0.035, (0.0, 0.0, 0.14), I),
                    ("cone", 0.05, 0.13, 0.24, (0.36, 0.0, 0.12), _degy(72)),
                    ("cyl", 0.19, 0.025, (0.0, 0.0, 0.125), I),
                    ("cube", (0.035, 0.035, 0.12), (0.02, 0.0, 0.19), _degy(-18)),
                ],
                cavity={"type": "oil", "radius": 0.18, "depth": 0.08, "pivot": [0.0, 0.0, 0.13], "capacityMl": 25, "wick": True, "openTop": True},
            ),
            _part(
                "lid", "diya_flame",
                [
                    ("cone", 0.065, 0.005, 0.20, (0.03, 0.0, 0.33), I),
                ],
                pivot=[0.03, 0.0, 0.24],
                pivot_source="hinge_pivot",
                hinge={"pivot": [0.03, 0.0, 0.24], "axis": [0.0, 1.0, 0.0], "rangeDeg": [-12.0, 12.0], "kind": "flame"},
            ),
        ],
    },
    # ------------------------------------------------------------------ Core 50 kitbash fillers
    "ball": {
        "title": "Rubber ball",
        "category": "toy",
        "archetype": "rigid",
        "parts": [_part("body", "ball_body", [
            ("sphere", 0.38, (0.0, 0.0, 0.38), (1.0, 1.0, 1.0)),
            ("cyl", 0.385, 0.07, (0.0, 0.0, 0.38), _deg(90)),
        ])],
    },
    "iron_ball": {
        "title": "Iron ball",
        "category": "rigid_solid",
        "archetype": "stone",
        "parts": [_part("body", "iron_ball_body", [
            ("sphere", 0.37, (0.0, 0.0, 0.37), (1.0, 1.0, 1.0)),
            ("cyl", 0.10, 0.06, (0.0, 0.0, 0.76), I),
        ])],
    },
    "balloon": {
        "title": "Balloon",
        "category": "toy",
        "archetype": "aircraft",
        "parts": [_part("body", "balloon_body", [
            ("sphere", 0.36, (0.0, 0.0, 0.68), (1.0, 1.0, 1.18)),
            ("cone", 0.08, 0.02, 0.10, (0.0, 0.0, 0.26), I),
            ("cyl", 0.012, 0.24, (0.02, 0.0, 0.13), _degy(8)),
        ])],
    },
    "fire": {
        "title": "Open fire",
        "category": "nature",
        "archetype": "fluid",
        "parts": [_part("body", "fire_body", [
            ("cube", (0.62, 0.11, 0.11), (0.0, -0.10, 0.08), _deg(12)),
            ("cube", (0.62, 0.11, 0.11), (0.0, 0.10, 0.08), _deg(-12)),
            ("cone", 0.22, 0.02, 0.52, (0.0, 0.0, 0.36), I),
            ("cone", 0.15, 0.01, 0.36, (-0.20, 0.0, 0.30), _deg(-14)),
            ("cone", 0.15, 0.01, 0.36, (0.20, 0.0, 0.30), _deg(14)),
        ])],
    },
    "water": {
        "title": "Water",
        "category": "fluid",
        "archetype": "fluid",
        "parts": [_part("body", "water_body", [
            ("cyl", 0.52, 0.14, (0.0, 0.0, 0.07), I),
            ("sphere", 0.12, (-0.20, 0.0, 0.20), (1.0, 1.0, 0.8)),
            ("sphere", 0.09, (0.16, 0.06, 0.24), (1.0, 1.0, 0.9)),
        ])],
    },
    "ice": {
        "title": "Ice block",
        "category": "rigid_breakable",
        "archetype": "stone",
        "parts": [_part("body", "ice_body", [
            ("cube", (0.56, 0.50, 0.44), (0.0, 0.0, 0.22), I),
            ("cube", (0.24, 0.24, 0.22), (0.30, -0.06, 0.42), _degy(18)),
            ("cube", (0.18, 0.18, 0.18), (-0.32, 0.08, 0.36), _degy(-14)),
        ])],
    },
    "rain": {
        "title": "Rain cloud",
        "category": "weather",
        "archetype": "fluid",
        "parts": [_part("body", "rain_body", [
            ("sphere", 0.24, (-0.22, 0.0, 0.68), (1.0, 1.0, 0.8)),
            ("sphere", 0.28, (0.0, 0.0, 0.72), (1.0, 1.0, 0.8)),
            ("sphere", 0.22, (0.24, 0.0, 0.67), (1.0, 1.0, 0.8)),
            ("cyl", 0.022, 0.26, (-0.20, 0.0, 0.36), _degy(10)),
            ("cyl", 0.022, 0.30, (0.02, 0.0, 0.32), _degy(8)),
            ("cyl", 0.022, 0.26, (0.24, 0.0, 0.36), _degy(10)),
        ])],
    },
    "chai": {
        "title": "Masala chai cup",
        "category": "food",
        "archetype": "food",
        "parts": [
            _part("body", "chai_cup", [
                ("cyl", 0.42, 0.045, (0.0, 0.0, 0.02), I),
                ("cone", 0.20, 0.28, 0.30, (0.0, 0.0, 0.19), I),
                ("cyl", 0.30, 0.04, (0.0, 0.0, 0.35), I),
                ("cyl", 0.24, 0.03, (0.0, 0.0, 0.33), I),
                ("cube", (0.16, 0.05, 0.05), (-0.33, 0.0, 0.24), I),
                ("cube", (0.05, 0.05, 0.14), (-0.40, 0.0, 0.24), _degy(0)),
            ], cavity={"type": "cylindrical", "radius": 0.23, "depth": 0.22, "pivot": [0.0, 0.0, 0.30], "capacityMl": 160, "openTop": True}),
        ],
    },
    "fan": {
        "title": "Pedestal fan",
        "category": "machine",
        "archetype": "tool",
        "parts": [
            _part("body", "fan_body", [
                ("cyl", 0.30, 0.07, (0.0, 0.0, 0.035), I),
                ("cyl", 0.055, 0.62, (0.0, 0.0, 0.36), I),
                ("cyl", 0.26, 0.06, (0.0, 0.0, 0.70), _deg(90)),
                ("cyl", 0.28, 0.025, (0.0, -0.10, 0.70), _deg(90)),
                ("cyl", 0.28, 0.025, (0.0, 0.10, 0.70), _deg(90)),
            ]),
            _part("turret", "fan_rotor", [
                ("cyl", 0.07, 0.10, (0.0, 0.0, 0.70), _deg(90)),
                ("cube", (0.24, 0.04, 0.10), (0.12, 0.0, 0.70), _degy(30)),
                ("cube", (0.24, 0.04, 0.10), (-0.12, 0.0, 0.70), _degy(30)),
                ("cube", (0.10, 0.04, 0.24), (0.0, 0.0, 0.82), _degy(30)),
            ], pivot=[0.0, 0.0, 0.70], pivot_source="axle_pivot"),
        ],
    },
    "duck": {
        "title": "Duck",
        "category": "biped/animal",
        "archetype": "biped",
        "parts": [_part("body", "duck_body", [
            ("sphere", 0.32, (0.0, 0.0, 0.30), (1.35, 1.0, 0.85)),
            ("sphere", 0.19, (0.34, 0.0, 0.56), (1.0, 1.0, 1.0)),
            ("cone", 0.09, 0.01, 0.22, (0.58, 0.0, 0.54), _degy(90)),
            ("cube", (0.14, 0.30, 0.04), (-0.02, 0.0, 0.62), I),
            ("cone", 0.10, 0.02, 0.22, (-0.44, 0.0, 0.42), _degy(112)),
            ("cube", (0.14, 0.10, 0.16), (-0.10, 0.14, 0.08), I),
            ("cube", (0.14, 0.10, 0.16), (0.10, -0.14, 0.08), I),
        ])],
    },
    "kettle": {
        "title": "Iron kettle",
        "category": "container",
        "archetype": "container",
        "parts": [_part("body", "kettle_body", [
            ("sphere", 0.38, (0.0, 0.0, 0.34), (1.15, 1.0, 0.95)),
            ("cyl", 0.12, 0.05, (0.0, 0.0, 0.70), I),
            ("cyl", 0.055, 0.06, (0.0, 0.0, 0.75), I),
            ("cone", 0.11, 0.05, 0.38, (0.40, 0.0, 0.42), _degy(58)),
            ("cube", (0.08, 0.07, 0.34), (-0.36, 0.0, 0.42), _degy(14)),
            ("cube", (0.08, 0.07, 0.34), (0.36, 0.0, 0.42), _degy(-14)),
            ("cube", (0.78, 0.08, 0.07), (0.0, 0.0, 0.64), I),
        ], cavity={"type": "cylindrical", "radius": 0.28, "depth": 0.34, "pivot": [0.0, 0.0, 0.42], "capacityMl": 1500, "openTop": False})],
    },
    "wagon": {
        "title": "Four-wheel wagon",
        "category": "wheeled/vehicle",
        "archetype": "wheeled",
        "parts": [
            _part("body", "wagon_bed", [
                ("cube", (1.10, 0.52, 0.10), (0.0, 0.0, 0.42), I),
                ("cube", (1.10, 0.05, 0.26), (0.0, -0.26, 0.56), I),
                ("cube", (1.10, 0.05, 0.26), (0.0, 0.26, 0.56), I),
                ("cube", (0.05, 0.52, 0.26), (-0.55, 0.0, 0.56), I),
                ("cube", (0.05, 0.52, 0.26), (0.55, 0.0, 0.56), I),
                ("cube", (0.72, 0.05, 0.05), (0.78, 0.0, 0.40), _degy(-16)),
            ]),
            _part("wheel", "wagon_wheel_front_l", [("cyl", 0.26, 0.07, (0.36, -0.31, 0.26), _deg(90)), ("cyl", 0.08, 0.10, (0.36, -0.31, 0.26), _deg(90))], pivot=[0.36, -0.31, 0.26], pivot_source="axle_pivot"),
            _part("wheel", "wagon_wheel_front_r", [("cyl", 0.26, 0.07, (0.36, 0.31, 0.26), _deg(90)), ("cyl", 0.08, 0.10, (0.36, 0.31, 0.26), _deg(90))], pivot=[0.36, 0.31, 0.26], pivot_source="axle_pivot"),
            _part("wheel", "wagon_wheel_rear_l", [("cyl", 0.26, 0.07, (-0.36, -0.31, 0.26), _deg(90)), ("cyl", 0.08, 0.10, (-0.36, -0.31, 0.26), _deg(90))], pivot=[-0.36, -0.31, 0.26], pivot_source="axle_pivot"),
            _part("wheel", "wagon_wheel_rear_r", [("cyl", 0.26, 0.07, (-0.36, 0.31, 0.26), _deg(90)), ("cyl", 0.08, 0.10, (-0.36, 0.31, 0.26), _deg(90))], pivot=[-0.36, 0.31, 0.26], pivot_source="axle_pivot"),
        ],
    },
    "bicycle": {
        "title": "Bicycle",
        "category": "wheeled/vehicle",
        "archetype": "wheeled",
        "parts": [
            _part("body", "bicycle_frame", [
                ("cyl", 0.035, 0.74, (0.0, 0.0, 0.52), _degy(78)),
                ("cyl", 0.035, 0.66, (-0.20, 0.0, 0.50), _degy(32)),
                ("cyl", 0.035, 0.62, (0.18, 0.0, 0.56), _degy(-62)),
                ("cyl", 0.035, 0.52, (-0.38, 0.0, 0.64), _degy(8)),
                ("cube", (0.06, 0.46, 0.05), (0.42, 0.0, 0.88), I),
                ("cube", (0.24, 0.10, 0.05), (-0.46, 0.0, 0.86), I),
                ("cyl", 0.03, 0.34, (0.42, 0.0, 0.74), _degy(12)),
            ]),
            _part("wheel", "bicycle_wheel_front", [("cyl", 0.27, 0.05, (0.48, 0.0, 0.27), _deg(90)), ("cyl", 0.06, 0.08, (0.48, 0.0, 0.27), _deg(90))], pivot=[0.48, 0.0, 0.27], pivot_source="axle_pivot"),
            _part("wheel", "bicycle_wheel_rear", [("cyl", 0.27, 0.05, (-0.48, 0.0, 0.27), _deg(90)), ("cyl", 0.06, 0.08, (-0.48, 0.0, 0.27), _deg(90))], pivot=[-0.48, 0.0, 0.27], pivot_source="axle_pivot"),
        ],
    },
    "plane": {
        "title": "Propeller plane",
        "category": "aircraft",
        "archetype": "aircraft",
        "parts": [
            _part("body", "plane_body", [
                ("cyl", 0.16, 1.10, (0.0, 0.0, 0.42), _degy(90)),
                ("cone", 0.16, 0.02, 0.24, (0.67, 0.0, 0.42), _degy(90)),
                ("cube", (0.34, 1.30, 0.06), (0.05, 0.0, 0.44), I),
                ("cube", (0.22, 0.46, 0.05), (-0.52, 0.0, 0.52), I),
                ("cube", (0.10, 0.05, 0.28), (-0.56, 0.0, 0.62), I),
                ("cyl", 0.05, 0.20, (0.0, 0.0, 0.26), _deg(90)),
            ]),
            _part("turret", "plane_propeller", [
                ("cyl", 0.10, 0.06, (0.82, 0.0, 0.42), _degy(90)),
                ("cube", (0.05, 0.10, 0.52), (0.86, 0.0, 0.42), _degy(40)),
            ], pivot=[0.82, 0.0, 0.42], pivot_source="axle_pivot"),
        ],
    },
    "robot": {
        "title": "Tin robot",
        "category": "machine",
        "archetype": "biped",
        "parts": [
            _part("body", "robot_torso", [
                ("cube", (0.44, 0.30, 0.46), (0.0, 0.0, 0.62), I),
                ("cube", (0.34, 0.28, 0.28), (0.0, 0.0, 1.00), I),
                ("cyl", 0.02, 0.14, (0.0, 0.0, 1.20), I),
                ("sphere", 0.06, (0.0, 0.0, 1.28), (1.0, 1.0, 1.0)),
                ("cube", (0.16, 0.06, 0.08), (0.0, -0.17, 0.66), I),
                ("cube", (0.14, 0.14, 0.34), (-0.13, 0.0, 0.25), I),
                ("cube", (0.14, 0.14, 0.34), (0.13, 0.0, 0.25), I),
                ("cube", (0.18, 0.26, 0.07), (-0.13, -0.04, 0.04), I),
                ("cube", (0.18, 0.26, 0.07), (0.13, -0.04, 0.04), I),
            ]),
            _part("limb", "robot_arm_l", [("cube", (0.10, 0.10, 0.42), (-0.32, 0.0, 0.62), _degy(8)), ("cube", (0.12, 0.12, 0.12), (-0.36, 0.0, 0.40), I)], pivot=[-0.26, 0.0, 0.82], pivot_source="bone_root"),
            _part("limb", "robot_arm_r", [("cube", (0.10, 0.10, 0.42), (0.32, 0.0, 0.62), _degy(-8)), ("cube", (0.12, 0.12, 0.12), (0.36, 0.0, 0.40), I)], pivot=[0.26, 0.0, 0.82], pivot_source="bone_root"),
        ],
    },
    "scarecrow": {
        "title": "Scarecrow",
        "category": "farmer",
        "archetype": "biped",
        "parts": [_part("body", "scarecrow_body", [
            ("cyl", 0.045, 1.30, (0.0, 0.0, 0.65), I),
            ("cube", (0.94, 0.07, 0.07), (0.0, 0.0, 0.86), I),
            ("cube", (0.40, 0.26, 0.42), (0.0, 0.0, 0.84), I),
            ("sphere", 0.19, (0.0, 0.0, 1.18), (1.0, 1.0, 1.0)),
            ("cone", 0.30, 0.16, 0.22, (0.0, 0.0, 1.36), I),
            ("cone", 0.08, 0.02, 0.26, (0.34, 0.0, 0.86), _degy(115)),
            ("cone", 0.08, 0.02, 0.26, (-0.34, 0.0, 0.86), _degy(-115)),
        ])],
    },
    "umbrella": {
        "title": "Umbrella",
        "category": "garment",
        "archetype": "garment",
        "parts": [_part("body", "umbrella_body", [
            ("cone", 0.56, 0.05, 0.26, (0.0, 0.0, 0.88), I),
            ("cyl", 0.025, 0.86, (0.0, 0.0, 0.43), I),
            ("cyl", 0.03, 0.16, (0.06, 0.0, 0.05), _degy(60)),
        ])],
    },
    "kite": {
        "title": "Patang kite",
        "category": "toy",
        "archetype": "aircraft",
        "parts": [_part("body", "kite_body", [
            ("cube", (0.44, 0.02, 0.44), (0.0, 0.0, 0.72), _degy(45)),
            ("cube", (0.10, 0.02, 0.30), (0.0, 0.0, 0.38), _degy(18)),
            ("cube", (0.10, 0.02, 0.26), (0.07, 0.0, 0.16), _degy(-22)),
            ("cube", (0.035, 0.035, 0.02), (0.42, 0.0, 1.14), _degy(-28)),
        ])],
    },
    "bird": {
        "title": "Small bird",
        "category": "animal",
        "archetype": "biped",
        "parts": [_part("body", "bird_body", [
            ("sphere", 0.24, (0.0, 0.0, 0.36), (1.2, 0.9, 0.9)),
            ("sphere", 0.15, (0.20, 0.0, 0.58), (1.0, 1.0, 1.0)),
            ("cone", 0.06, 0.01, 0.16, (0.36, 0.0, 0.56), _degy(90)),
            ("cube", (0.26, 0.04, 0.16), (-0.04, -0.18, 0.40), _deg(12)),
            ("cube", (0.26, 0.04, 0.16), (-0.04, 0.18, 0.40), _deg(-12)),
            ("cube", (0.20, 0.10, 0.03), (-0.30, 0.0, 0.38), _degy(20)),
            ("cyl", 0.025, 0.20, (0.0, 0.0, 0.12), I),
        ])],
    },
    "turtle": {
        "title": "Turtle",
        "category": "animal",
        "archetype": "quadruped",
        "parts": [
            _part("body", "turtle_shell", [
                ("sphere", 0.40, (0.0, 0.0, 0.30), (1.25, 1.0, 0.55)),
                ("sphere", 0.16, (0.46, 0.0, 0.30), (1.2, 1.0, 0.9)),
                ("cone", 0.10, 0.02, 0.24, (-0.46, 0.0, 0.26), _degy(100)),
            ]),
            _part("limb", "turtle_leg_fl", [("cyl", 0.075, 0.24, (0.26, -0.26, 0.12), _degy(18))], pivot=[0.26, -0.22, 0.22], pivot_source="bone_root"),
            _part("limb", "turtle_leg_fr", [("cyl", 0.075, 0.24, (0.26, 0.26, 0.12), _degy(18))], pivot=[0.26, 0.22, 0.22], pivot_source="bone_root"),
            _part("limb", "turtle_leg_bl", [("cyl", 0.075, 0.24, (-0.26, -0.26, 0.12), _degy(-18))], pivot=[-0.26, -0.22, 0.22], pivot_source="bone_root"),
            _part("limb", "turtle_leg_br", [("cyl", 0.075, 0.24, (-0.26, 0.26, 0.12), _degy(-18))], pivot=[-0.26, 0.22, 0.22], pivot_source="bone_root"),
        ],
    },
}


def recipe_names() -> list[str]:
    return sorted(RECIPES)


def recipe_meta(name: str) -> dict:
    if name not in RECIPES:
        raise KeyError(f"unknown kitbash recipe {name!r} (have: {', '.join(recipe_names())})")
    r = RECIPES[name]
    return {
        "name": name,
        "title": r["title"],
        "category": r["category"],
        "archetype": r["archetype"],
        "parts": [
            {
                "role": p["role"],
                "sourceName": p["sourceName"],
                "pivotWorld": p["pivotWorld"],
                "pivotSource": p["pivotSource"],
                **({"cavity": p["cavity"]} if "cavity" in p else {}),
                **({"hinge": p["hinge"]} if "hinge" in p else {}),
            }
            for p in r["parts"]
        ],
        "primitiveCount": sum(len(p["prims"]) for p in r["parts"]),
    }


def _add_prim(bm, prim, Matrix, Euler):
    kind = prim[0]
    if kind == "cube":
        _, size, at, rot = prim
        res = bmesh_create_cube(bm, 1.0)
        mat = Matrix.Translation(at) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    elif kind in ("cyl", "cone"):
        if kind == "cyl":
            _, r, depth, at, rot = prim
            r1, r2 = r, r
        else:
            _, r1, r2, depth, at, rot = prim
        res = bmesh_create_cone(bm, r1, r2, depth)
        mat = Matrix.Translation(at) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    elif kind == "sphere":
        _, r, at, scale = prim
        res = bmesh_create_sphere(bm, r)
        mat = Matrix.Translation(at) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    else:
        raise ValueError(f"unknown primitive {kind!r}")
    import bmesh

    bmesh.ops.transform(bm, matrix=mat, verts=res["verts"])


def bmesh_create_cube(bm, size):
    import bmesh

    return bmesh.ops.create_cube(bm, size=size)


def bmesh_create_cone(bm, r1, r2, depth):
    import bmesh

    try:
        return bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=r1, radius2=r2, depth=depth)
    except TypeError:  # Blender < 3.0 used diameter1/diameter2
        return bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, diameter1=r1 * 2.0, diameter2=r2 * 2.0, depth=depth)


def bmesh_create_sphere(bm, r):
    import bmesh

    return bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=r)


def build_recipe(bpy, name: str, log=None):
    """Create all parts for ``name`` in the current Blender scene.

    Returns a deterministic list of part dicts:
      {obj, role, sourceName, pivotWorld, pivotSource, cavity?, hinge?}
    Geometry is already in world space with identity object matrices.
    """
    import bmesh
    from mathutils import Euler, Matrix

    if name not in RECIPES:
        raise KeyError(f"unknown kitbash recipe {name!r}")
    recipe = RECIPES[name]
    scene = bpy.context.scene
    created = []
    for pi, part in enumerate(recipe["parts"]):
        bm = bmesh.new()
        for prim in part["prims"]:
            _add_prim(bm, prim, Matrix, Euler)
        bm.normal_update()
        me = bpy.data.meshes.new(f"kb_{name}_{pi}")
        bm.to_mesh(me)
        bm.free()
        obj = bpy.data.objects.new(f"kb_{name}_{pi}", me)
        scene.collection.objects.link(obj)
        obj.matrix_world = Matrix.Identity(4)
        obj["kb_recipe"] = name
        obj["kb_role"] = part["role"]
        obj["kb_source"] = part["sourceName"]
        rec = {
            "obj": obj,
            "role": part["role"],
            "sourceName": part["sourceName"],
            "pivotWorld": part["pivotWorld"],
            "pivotSource": part["pivotSource"],
        }
        if "cavity" in part:
            rec["cavity"] = part["cavity"]
        if "hinge" in part:
            rec["hinge"] = part["hinge"]
        created.append(rec)
    if log is not None:
        cavities = [p["sourceName"] for p in created if p.get("cavity")]
        hinges = [p["sourceName"] for p in created if p.get("hinge")]
        log(f"  kitbash recipe {name}: {len(created)} part(s), cavities={cavities}, hinges={hinges}")
    return created


def _self_test() -> int:
    names = set(recipe_names())
    required = {"charpai", "tiffin", "kulhad", "handpump", "jalebi", "diya"}
    missing = required - names
    if missing:
        raise AssertionError(f"missing required India recipes: {sorted(missing)}")
    hp = recipe_meta("handpump")
    lever = [p for p in hp["parts"] if p["role"] != "body"]
    assert lever and lever[0].get("hinge") and lever[0]["pivotWorld"] == lever[0]["hinge"]["pivot"], "handpump lever needs a hinge pivot"
    for cup in ("kulhad", "tiffin"):
        meta = recipe_meta(cup)
        assert any(p.get("cavity", {}).get("type") in ("cylindrical", "oil") for p in meta["parts"]), f"{cup} needs a concave cavity"
        assert any(p.get("cavity", {}).get("capacityMl", 0) > 0 for p in meta["parts"]), f"{cup} cavity needs capacityMl"
    for n in names:
        meta = recipe_meta(n)
        assert meta["parts"][0]["role"] == "body", f"{n}: first part must be body"
        assert meta["primitiveCount"] >= 1
    print(f"kitbash_recipes self-test ok: {len(names)} CC0 recipes, cavities + hinges valid")
    return 0


if __name__ == "__main__":
    if "--list" in sys.argv:
        print(json.dumps([{"name": n, **recipe_meta(n)} for n in recipe_names()], indent=2))
        sys.exit(0)
    if "--meta" in sys.argv:
        idx = sys.argv.index("--meta")
        print(json.dumps(recipe_meta(sys.argv[idx + 1]), indent=2))
        sys.exit(0)
    if "--self-test" in sys.argv or len(sys.argv) == 1:
        sys.exit(_self_test())
    print("usage: kitbash_recipes.py --list | --meta NAME | --self-test")
    sys.exit(2)
