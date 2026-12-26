# Art moonshot — progress and resume notes

Updated 2026-12-25. This file tracks what actually changed in the art/asset experiment so a new chat can continue without guessing.

## Done

- `sprites/` gallery with all pack recipes, kit parts, and hand-authored silhouettes for a fixed cast.
- Three visual treatments over the same geometry: Ink (`A`), Paper (`B`), Neon (`C`).
- Procedural textures clipped to object silhouettes: paper grain, halftone dots, diagonal hatch, scanlines; exported with the SVG still.
- CSS motion studies with pause/resume and reduced-motion respect.
- `sprites/play.html` toss lab: tiny standalone rigid-circle physics (120 Hz fixed step, gravity, walls/floor, restitution by family, drag/throw, adjective effects, procedural unknown-word fallback). Isolated from production simulation.
- Research page `research/scribblenauts-and-rapier.html` with sources checked 2026-12-25.
- Docs: `docs/ART_DIRECTIONS.md`, `docs/UNLIMITED_SVG.md`.
- Roadmap updated with the next five art steps (pick treatment, signature sprites, texture presets, live motion, external tracing).

## Not done / truthful limits

- Nothing here is wired into the live game or its 120-part atlas; production physics/replay hashes are untouched.
- No build, test, or browser run was executed in this environment; the static pages are untested in a browser here.
- `publish_preview` failed because the repo contains `dist/packs/core.atlas.bin` (`.bin files can't be published`). That is an existing generated asset, not caused by these pages; preview must be unblocked separately.
- Unlimited-SVG is MIT-licensed and requires Linux + CUDA + model weights; no run happened and no weights were downloaded.
- Paper/Neon currently violate `docs/ART_STYLE.md`'s no-gradient/3 px ink rules; choosing them means changing that spec.

## Live-site inspection findings (2026-12-25, browser sub-agent)

- The **deployed** `https://shivammahajan.com/no-such-thing-yet/` currently renders every object as a flat disc with a platform emoji and a tiny clipped label — not the repo's SVG kit. Objects are white discs (amber when burning, lavender for unknown), so the art work in this repo is not what players see yet.
- Live gaps observed: flying balloons sink; no rotation/rolling; "heavy" has no visible effect; fire/water are contact booleans; labels clip at the floor; canvas is transparent so hero text shows through; JSON code block causes ~2348px horizontal page overflow on a 366px phone; status sticks on "Queued …".
- Live `/no-such-thing-yet/forge/` returns 404; the forge exists in the repo and works as a form/validator, but its WASM test-drop needs `dist/wasm` which is not committed, and its part picker is a 120-option text dropdown with no sprite preview.
- No console errors were observed on the live game.

## Art-trace pipeline (branch art/unlimited-svg-pipeline)

- Added `tools/art-trace/build-references.mjs`: renders 512×512 transparent reference rasters for pack objects (cache-friendly, `--scope core|all`, `--ids`, `--look 0..2`) into `art-sources/references/`.
- Added `tools/art-trace/unlimited_svg_batch.py`: batch wrapper around MIT-licensed Baidu Unlimited-SVG (`--input`, `--out`, one model load per directory run, writes `.raw.txt` and `traced-manifest.json` with source SHA-256; requires Linux CUDA GPU + `tools/art-trace/requirements.txt`).
- Added `tools/art-trace/svg-post.mjs` + `postprocess.mjs`: sanitize via the pack compiler (strip script/image/style/handlers/external refs, palette-snap), normalize arbitrary viewBox to 64×64, apply one of `none|grain|halftone|hatch|scanlines` clipped to the art, emit candidate SVGs + `report.json` + `contact-sheet.html`. Demo fixtures tested by `test/art-trace.test.ts` (part of `npm test`).
- Added `.github/workflows/art-trace.yml`: CPU demo on branch push/manual dispatch; GPU tracing job only on a self-hosted Linux GPU runner via manual dispatch.
- Not done: actual GPU trace run, model weights, automatic path simplification for >16 KB traces, and importing candidates into `parts/` or the atlas.

## Next 1-2 sessions

1. Pick **one** treatment (Ink or Paper recommended; Neon is weakest Scribblenauts match).
2. If wanted, open `sprites/index.html` locally and record any glaring visual issues before touching production art.
3. Author the five signature objects with proper sockets in the part format and run contact sheets.
4. Port the chosen procedural texture logic into a build-time preset (not per-frame browser filters), with size/perf budget checks.
5. Wire the sample's motion anchors into the live presentation channel only after replay/determinism snapshots stay identical.
