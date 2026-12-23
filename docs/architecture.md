# Architecture roadmap

Targets to benchmark, not claims. v0.0.1 is lightweight JS/Canvas2D.
Full release plan, subtickets and test contracts: [ROADMAP.md](ROADMAP.md).

- v0.0.1: JS Canvas2D micro-sandbox; pack JSON schema v1; guardrails (300 entity cap, spawn queue 6/tick, velocity clamp, NaN quarantine); seeded fixed-timestep deterministic test.
- v0.1: Rust + Rapier2D WASM in a Web Worker, transferable-buffer ping-pong; ~120-part atlas + WebGL2 instanced renderer (Canvas2D fallback).
- v0.2: cellular fluid/fire/heat grid with two-way coupling to rigid bodies.
- v0.3: offline asset factory + in-browser /forge builder (noindex) + contact-sheet CI; scale packs beyond 50 objects.

Frame budgets are targets to measure on mid-range Android and iOS Safari before any performance claim is published.

## Schema v1
Namespaced IDs (`core.kettle`, parts `core.spout`). Objects carry `rig`, `traits[]`, optional `material` token (wood/iron/rubber/organic/fabric/glass) or `{density, restitution, friction}` override, and a `license` field. Parts carry `pos`, `rot` (default 0), `scale` (default 1), `z` (default 0), `color`, optional per-part `material`, and `joint`. See packs/example.json.
`WorldConfig` exposes independent gravity, temperature, wind, air density and oxygen. A vacuum removes atmospheric wind and balloon/wing lift, not gravity. Setting gravity itself to zero gives weightlessness. The JS and Rust engines retain separate integrators; they are not expected to produce identical coordinates to one another.

## Later-stage design notes (targets)
- Triple-buffer ring with an events queue between worker and main thread; slow frames coalesce instead of stalling.
- Guest scratch atlas for user/unknown objects so procedural fallback never evicts core packs.
- Rapier enhanced-determinism must pass a benchmark + snapshot-hash CI gate before adoption claims.
- Cellular grid: scanline-parity updates with dirty chunks, deterministic order.
