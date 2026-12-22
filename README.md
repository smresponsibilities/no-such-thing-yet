# No Such Thing Yet — free open-source type-to-spawn physics sandbox

Type a noun and an adjective to spawn deterministic physics objects in your browser. Words turn into objects: try `giant anvil`, `flaming balloon`, `heavy magnet`, `flying ladder`, `tiny chai`.

Play: https://shivammahajan.com/no-such-thing-yet/

## How it works
One canvas, one prompt. Drag and throw objects, clear/reset. No download, no sign-up, no runtime AI APIs, no tracking. Runs locally in your browser.

## Supported words
20 objects: wood, crate, stone, rubber ball, anvil, iron ball, balloon, rope, ladder, bridge plank, magnet, fire, water, ice, rain, chai, tree, fan, cat, duck.
5 adjectives: giant, tiny, flaming, heavy, flying.
Unknown words spawn a deterministic procedural fallback object, labelled unknown.

## Traits and rules
Gravity + collision; burning (fire ignites flammable, water extinguishes); buoyancy (water zone, balloon lift, heavy sinks); magnetism (magnet attracts iron/anvil). Seeded RNG, fixed timestep: same seed + inputs = same result (covered by test).

## Add an object in JSON
Objects are data in `src/core.ts` (`OBJECTS`): add a word with emoji, mass and trait flags, e.g.
```json
{ "kettle": { "emoji": "🫖", "mass": 2, "magnetic": true } }
```

## Develop
`npm test` · `npm run build` (TypeScript → `dist/`)

## Changelog
v0.0.1 — playable micro-sandbox: 20 objects, 5 adjectives, 4 rules, unknown-word fallback.

Code MIT (LICENSE). Original assets CC0 (ASSETS-LICENSE).

## Roadmap
v0.0.1 JS/Canvas micro-sandbox with pack schema v1 and guardrails. Later, staged behind measured gates: Rust/Rapier2D WASM worker, cellular grid, offline asset factory. See docs/architecture.md — targets, not claims.
