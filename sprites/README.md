# Sprite studies

Prototype pages for art direction, not part of the shipped game bundle.

- `index.html` — gallery: loads every pack recipe, all 120 kit parts, and a few hand-authored silhouettes; switches between Ink, Paper and Neon treatments; applies grain, halftone, hatch or scanline texture; plays CSS motion; compares four objects across the three treatments; exports the selected drawing as SVG.
- `play.html` — toss lab: drag/throw, gravity, collisions, stacks, and adjective modifiers (giant, tiny, heavy, flying, flaming) on a tiny standalone physics prototype.
- `art.js` — geometry and CSS motion classes (64×64 frame).
- `render.js` — style palettes, strokes, and procedural texture masks.
- `data.js` — loads existing `packs/**/objects.json` and `parts/manifest.json` into a sprite library.
- `gallery.js`, `play.js`, `motion.css` — page controllers and animation rules.

## Run locally

From the repository root, serve the folder over HTTP (the pages `fetch` pack files):

```sh
python3 -m http.server 8000
# open http://localhost:8000/sprites/index.html
```

They cannot be opened by double-clicking because `fetch('../packs/...')` needs HTTP. They do not require `npm install` or a build.

## Status and limits

- Not connected to `src/`, `crates/`, the atlas, or the production renderer.
- Published preview upload currently fails on the repository's existing `dist/packs/core.atlas.bin`; that is unrelated to these static pages and is reported in `docs/ART_PROGRESS.md`.
- The toss lab's collision model is circles only, with approximate friction and no chemistry or articulated limbs. It is not deterministic and makes no performance claim.
- Hand-authored silhouettes are proposals; most pack recipes stay assembled from the existing kit parts until a treatment is approved.
