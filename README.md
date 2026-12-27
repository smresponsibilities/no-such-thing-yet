# No Such Thing Yet — free open-source type-to-spawn physics sandbox

Type a noun and an adjective to spawn deterministic physics objects in your browser. Words turn into objects: try `giant anvil`, `flaming balloon`, `heavy magnet`, `flying ladder`, `tiny chai`.

Play: https://shivammahajan.com/no-such-thing-yet/

![No Such Thing Yet — flaming balloon, wood, rain and a giant anvil](docs/cover.gif)

## How it works
One canvas, one prompt. Drag and throw objects, clear/reset. No download, no sign-up, no runtime AI APIs, no tracking. Runs locally in your browser.

## Supported words
20 objects: wood, crate, stone, rubber ball, anvil, iron ball, balloon, rope, ladder, bridge plank, magnet, fire, water, ice, rain, chai, tree, fan, cat, duck.
5 adjectives: giant, tiny, flaming, heavy, flying.
Unknown words spawn a deterministic procedural fallback object, labelled unknown.

## Traits and rules
Gravity + collision; burning (fire ignites flammable, water extinguishes); buoyancy (water zone, balloon lift, heavy sinks); magnetism (magnet attracts iron/anvil). Seeded RNG, fixed timestep: same seed + inputs = same result (covered by test).

## Add an object in JSON
Pack schema v1 (see `packs/example.json`): namespaced `id`, `rig`, `traits[]`, `parts[]`, `material`, `license`.
```json
{ "schemaVersion": 1, "id": "core.kettle", "license": "CC0-1.0", "rig": "rigid",
  "material": "iron", "traits": ["magnetic"],
  "parts": [{ "part": "core.body-round", "pos": [0, 0], "color": "steel", "joint": null }] }
```

## Develop
`cargo test --workspace` · `npm test` · `npm run build` (TypeScript → `dist/`) · `npm run build:wasm` · `npm run build:packs` · `npm run lint:packs` · `npm run build:itch` (`dist-itch.zip`) · `npm run cover:gif` (`docs/cover.gif`) · `npm run test:browser` · `npm run test:browser:v05`

## Changelog
v0.5 (WASM preview `?engine=wasm`) — deterministic `#r=` replay sharing (`PhysicsRules` v1/v2), lazy 8s WebM/PNG clip recorder, Earth Coverage board, archetype squash-stretch/gait/cel-FX presentation, and cleaned 120-part semantic SVG kit (`CC0-1.0`).
v0.0.2 — active fan/ice/rain/rope/cat/duck, namespaced `core.*` pack schema + `lint:packs`, trimmed mobile title + canonical/JSON-LD, relative `dist-itch.zip`, 630×500 cover GIF.
v0.0.1 — playable micro-sandbox: 20 objects, 5 adjectives, 4 rules, unknown-word fallback.

Code MIT (LICENSE). Original assets CC0 (ASSETS-LICENSE).

## Roadmap
v0.0.1 JS/Canvas micro-sandbox with pack schema v1 and guardrails. Later, staged behind measured gates: Rust/Rapier2D WASM worker, cellular grid, offline asset factory. See docs/ROADMAP.md for the full v0.0.2 → v2.0 plan and docs/architecture.md for design notes — targets, not claims. v2.0 artwork-scale architecture (strict source-art policy, 3-lane harvester, inverted processing + auto-rigging, 25k/10k lexicon, $0 infrastructure): [docs/ARTWORK-AND-SCALE-PIPELINE.md](docs/ARTWORK-AND-SCALE-PIPELINE.md).
