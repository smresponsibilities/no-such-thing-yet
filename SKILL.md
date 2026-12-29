---
name: nsty-asset-factory
description: Add license-verified 3D objects, kitbash recipes, or country packs to the No Such Thing Yet type-to-spawn physics sandbox. Use when an agent must search the verified 3D catalog, resolve a concrete noun through the WordNet inheritance layer, validate a pack manifest against the strict license gate, or compile a rendered orthographic cel pack.
---

# No Such Thing Yet — Asset Factory Skill

This skill lets a coding agent (Claude Code, Codex, Cursor, OpenClaw, ...) add new
license-verified objects or country packs in one prompt. It never uses raw street photos,
procedural 2D doodles, AI-generated meshes, or SVG re-tracing.

## Hard rules

- Licenses allowed: `CC0-1.0`, `Public Domain` (NASA / Smithsonian), `CC-BY-4.0`.
- Rejected automatically: `CC-BY-SA`, `CC-BY-NC`, `CC-BY-ND`, QAL, AI-generated catalogs.
- `CC-BY-4.0` objects MUST carry an `attribution` string. The spider writes credits to
  `NOTICE.md`; packs copy them into `manifest.json`.
- Boot payload stays under 450 KB gzipped (`npm run check:bundle-budget`). New 3D packs are
  lazy (`dist/packs/<name>/`), never imported by the boot bundle.
- Blender is optional locally. CI renders on `ubuntu-latest` CPU (Cycles, 16 samples,
  transparent, Freestyle ink, 512 or 256 px). Locally run only `python -m py_compile`,
  `node --check`, `npm test`, `npm run lint:packs`, `npm run verify:tapes`,
  `npm run check:bundle-budget`.

## MCP server (4 tools)

Start: `python tools/mcp/nsty_asset_mcp.py` (stdio JSON-RPC 2.0, no dependencies).
Self-test: `python tools/mcp/nsty_asset_mcp.py --selftest`.

| Tool | What it does |
| --- | --- |
| `search_3d_catalog` | Search `artwork/3d-catalog.json`, Core 50, India kitbash and pilot manifests by query/license/archetype. Returns verified ids, attributions, source paths. |
| `preview_noun_resolution` | Resolve nouns through the lazy WordNet layer (`dist/packs/wordnet-inheritance.json`, 10,240 nouns + keyword fallback). Returns `baseId`, `paletteTint`, `scale`, `extraTags`, `materialOverride`. |
| `validate_pack_manifest` | Strict license gate + Schema v1 checks for an object or pack manifest path. |
| `compile_pack` | Compile a rendered pack dir (`manifest.json`, `objects.json`, `renders/*.png` + `*.rig.json`) to `dist/packs/<name>/`. |

## Add one object (in one prompt)

1. Find a verified model: call `search_3d_catalog` or run
   `python tools/assets/scrapling_3d_spider.py --out artwork/3d-catalog.json --notice NOTICE.md`
   (polite Scrapling spider: Quaternius, KayKit, Kenney 3D, NASA 3D, Poly Haven, Smithsonian;
   `robots_txt_obey=True`, AutoThrottle, adaptive parsing, resumable crawldir).
2. Add a manifest entry (`id`, `slug`, `name`, `license`, `licenseVerified: true`,
   `attribution`, `archetype`, `sourceRepo`, `source {repo,path,url,commit,license,licenseEvidence}`,
   `colorToken`, `rig`, `traits`, `material`). Or map it to a kitbash recipe
   (`tools/assets/kitbash_recipes.py`).
3. Validate: `validate_pack_manifest` tool or
   `python tools/assets/license_gate.py --self-test`.
4. Render + compile in CI (`.github/workflows/asset-factory-core.yml` or
   `.github/workflows/asset-factory-pilot.yml`), or locally if Blender is available:
   ```bash
   blender --background --factory-startup --python-exit-code 1 \
     --python tools/assets/render_ortho_cel.py -- \
     --manifest artwork/<manifest>.json --glb-dir glb-core50 \
     --out artifacts/core-3d-pack/<pack>/renders --size 256 --shard-index 0 --shard-count 5
   python tools/assets/validate_pilot_renders.py --pack artifacts/core-3d-pack/<pack>
   node tools/assets/build_pilot_pack.mjs --pack artifacts/core-3d-pack/<pack> --out dist/packs/<pack>
   ```

## Kitbash recipes (original CC0 geometry)

`tools/assets/kitbash_recipes.py` contains 26 declarative recipes (no Blender needed to
list): `python tools/assets/kitbash_recipes.py --list`. Required India cultural set:
`charpai`, `tiffin`, `kulhad`, `handpump`, `jalebi`, `diya`.
`handpump` has a hinged lever pivot; `kulhad` and `tiffin` have concave fluid-container
cavities (`cavity` metadata, `capacityMl`) consumed by the v1.1 cellular grid.

## WordNet concrete-noun inheritance

Build: `npm run build:wordnet` (downloads Open English WordNet 2024 + Brysbaert
concreteness ratings into `.cache/wordnet/`, deterministic output).
Compiled chunk: `dist/packs/wordnet-inheritance.json` — 10,240 nouns, under 35 KB gzipped,
lazy-loaded. Records inherit `baseId`, `paletteTint`, `scale`, `extraTags`,
`materialOverride` from verified Core / Continent / Country / Planet / India objects.
Preview: `node tools/lexicon/resolve.mjs panther goblet sapling`.

## Checks

```bash
python -m py_compile tools/assets/*.py tools/lexicon/*.mjs 2>/dev/null || true
node --check tools/assets/build_core50_manifest.mjs
node --check tools/assets/build_pilot_pack.mjs
node --check tools/lexicon/build_wordnet_inheritance.mjs
npm test
npm run lint:packs
npm run verify:tapes
npm run check:bundle-budget
```

## Files

- `tools/assets/scrapling_3d_spider.py` — multi-source indexer + strict gate + NOTICE writer.
- `tools/assets/license_gate.py` — pure license/attribution gate.
- `tools/assets/kitbash_recipes.py` — CC0 procedural recipes (cavities, hinges, wheels).
- `tools/assets/build_core50_manifest.mjs` — Core 50 + India showcase resolver.
- `tools/assets/render_ortho_cel.py` — Blender renderer (`--recipe`, `--shard-index/--shard-count`).
- `tools/lexicon/build_wordnet_inheritance.mjs`, `noun_rules.mjs`, `resolve.mjs`.
- `dist/packs/wordnet-inheritance.json` — lazy noun chunk (not in boot).
- `tools/mcp/nsty_asset_mcp.py` — MCP stdio server.
