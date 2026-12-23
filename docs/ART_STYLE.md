# No Such Thing Yet — Art Style Spec (v0.1)

All kit artwork is original, parametric and CC0-1.0 (`parts/`, `parts/manifest.json`).

## Stroke and shading
- Fixed `3px` world-space stroke weight on every part. Never scale strokes with the part.
- Rounded caps and rounded joins (`stroke-linecap="round"`, `stroke-linejoin="round"`).
- 2-tone cel shading: one flat primary fill plus one flat darker shadow/second fill. No gradients, no blur, no raster images.
- Ink outline color: `#1b1b1b`.
- Parts are authored on a `64 x 64` viewBox (pivot at `32,32`). The pack compiler normalizes stroke widths and snaps raw hex colors to the semantic palette below.

## 24 semantic color tokens

| Token | Hex | Use |
| --- | --- | --- |
| `wood_primary` | `#b07a4b` | wood bodies, crates, planks |
| `wood_dark` | `#7a4f2b` | wood shadow, bark, handles |
| `metal_light` | `#c9d1d9` | steel highlights, blades |
| `metal_dark` | `#5c6670` | iron bodies, anvils, gears |
| `accent_warm` | `#e8613c` | warm accents, flames, flags |
| `accent_cool` | `#3da5d9` | cool accents, trim |
| `fabric_green` | `#5a9e5a` | cloth, sails, banners |
| `flame_core` | `#ffd166` | flame center |
| `flame_outer` | `#f3722c` | flame outer edge |
| `ice_tint` | `#a9dcff` | ice, frost |
| `organic_tan` | `#d9b382` | rope, baskets, tan faces |
| `rubber_dark` | `#2b2d42` | tyres, pupils, dark rubber |
| `glass_clear` | `#d6f5f2` | glass, bottles, windows |
| `stone_gray` | `#8d99ae` | stone, concrete |
| `foliage_green` | `#3d7a3d` | leaves, grass |
| `foliage_dark` | `#285a28` | deep foliage shadow |
| `water_primary` | `#4ea8de` | water, rain |
| `water_dark` | `#2a6f97` | deep water shadow |
| `fur_primary` | `#c98b5a` | cat fur, warm fur |
| `fur_dark` | `#7f5539` | fur shadow, paws |
| `beak_yellow` | `#f2c14e` | beaks, brass, lantern glow |
| `meat_pink` | `#e5989b` | tongues, pink accents |
| `shadow_purple` | `#6d597a` | unknown-word fallback, ghostly items |
| `snow_white` | `#f7f7f7` | snow, eyes, highlights |

## Categories and anchor sockets
Kit parts live under `parts/<category>/`. Categories: `wheels`, `limbs`, `wings`, `hulls`, `roofs`, `tools`, `blades`, `containers`, `foliage`, `structures`, `heads`, `eyes`, `flames`, `props`.

Named anchor sockets used by packs:
`socket_wheel_front`, `socket_wheel_rear`, `socket_rider`, `socket_flame`, `socket_grip`, `socket_top`, `socket_base`.

Each entry in `parts/manifest.json` records `id`, `file`, `category`, `license: "CC0-1.0"`, `source: "original-nsty-kit"`, `bounds` and its `sockets`.

## Colliders and atlas
- `npm run build:packs` (`tools/pack-compiler.mjs`) sanitizes every SVG, extracts vector contours, builds convex hulls (3–8 vertices per convex piece, at most 4 convex pieces per part), and packs all parts into `dist/packs/core.atlas.png` (power-of-two, 4px extruded gutter) with `core.atlas.json` + `core.atlas.bin` UV tables and `core.colliders.json`.

## Physics mapping
- Compound colliders on one rigid body are the default for multi-part objects. Joints are reserved for articulated or moving parts.
- Collider shape comes from the part's convex pieces in `dist/packs/core.colliders.json`.

### Fixed-tick visual motion (v0.5 draft)
Non-articulated bodies export a velocity-driven lean (up to 0.12 radians) and a short, damped
compression of the **spacing between parts** on landing. This rotates the intact tiles and
moves their sockets; it does not stretch the ink, change the palette, move a collider, or feed
back into physics. Articulated rigs are excluded from that rigid-body effect. Pausing or capturing an extra
frame does not advance the effect. The browser growth gate emits a six-frame strip of the
real game canvas at 12-tick intervals; this is not a hardware frame-rate benchmark.

On an explicitly wheeled rig, front/rear socket wheel tiles read their matching Rapier axle
angle rather than the chassis angle. Authored center, scale and ink are retained: only
the existing joint displacement relative to its bind position may offset the socket
(up to 0.04 m per axis at scale 1). This is not a new suspension simulation. For the
four-link template, the side view binds the near-side axle only. A plain cart, ordinary
stones, unbound sockets and non-wheel rigs keep their original art. The v0.5 browser
gate types `wheeled bicycle` and compares six exact-hash checkpoints across a smooth run
and a run that delivers frames in batches. Its `v05-wheel-strip.png` comes from the real canvas.


The original cat's two visible leg tiles swing from their authored hip pivots. When the
corresponding Rapier leg actually bears on fixed ground, the same tile pivots around
its drawn sole with a smaller rotation. The pipeline never stretches the tiles or
changes their color, collision shapes, or replay state. This is a fixed-tick stance
presentation, not world-space IK. The real canvas evidence is the six-frame
`v05-cat-foot-strip.png`; the test also compares burst vs. single-tick replay hashes.
