# Architecture roadmap

Targets to benchmark, not claims. v0.0.1 is lightweight JS/Canvas2D.
Full release plan, subtickets and test contracts: [ROADMAP.md](ROADMAP.md). v2.0 artwork-scale architecture (strict source-art policy, 3-lane harvester, inverted processing + auto-rigging, WordNet/Wikidata lexicon, $0 infrastructure): [ARTWORK-AND-SCALE-PIPELINE.md](ARTWORK-AND-SCALE-PIPELINE.md).

- v0.0.1: JS Canvas2D micro-sandbox; pack JSON schema v1; guardrails (300 entity cap, spawn queue 6/tick, velocity clamp, NaN quarantine); seeded fixed-timestep deterministic test.
- v0.1: Rust + Rapier2D WASM in a Web Worker, transferable-buffer ping-pong; 120-part semantic SVG atlas + WebGL2 instanced renderer (Canvas2D fallback) + cel particle FX.
- v0.2: cellular fluid/fire/heat grid with two-way coupling to rigid bodies, articulated rigs (`wheeled_2`, `wheeled_4`, `biped`, `quadruped`, `winged`, `rope_chain`), and procedural presentation motion.
- v0.3: offline asset factory + in-browser /forge builder (noindex) + contact-sheet CI; scale packs beyond 50 objects.
- v0.4–v0.5: Earth Atlas (7 continents, 195 countries, emergent situations), PR visual preview bot, deterministic `#r=` replay links (`PhysicsRules` v1/v2), 8s clip recorder, and Earth Coverage board. `?engine=js` stays default until `NSTY-107` mobile/desktop perf gate passes.
- v2.0 (planning): strict source-art policy + 3-lane harvester, inverted SAM 3 / LaMa / 24-token style-lock / tiered vectorizer / zero-shot auto-rigging pipeline, Geodesic MLS deformation with 4 universal sockets, 25k-noun / 10k-adjective WordNet+Wikidata lexicon, 9-verb 10 Hz tag AI, $0 GitHub Actions / Kaggle / Hugging Face / Pages→R2 infrastructure. All build-machine/offline; browser stays zero-AI and deterministic. See [ARTWORK-AND-SCALE-PIPELINE.md](ARTWORK-AND-SCALE-PIPELINE.md).

Frame budgets are targets to measure on mid-range Android and iOS Safari before any performance claim is published.

## Schema v1
Namespaced IDs (`core.kettle`, parts `core.spout`). Objects carry `rig`, `traits[]`, optional `material` token (wood/iron/rubber/organic/fabric/glass) or `{density, restitution, friction}` override, and a `license` field. Parts carry `pos`, `rot` (default 0), `scale` (default 1), `z` (default 0), `color`, optional per-part `material`, and `joint`. See packs/example.json.
`WorldConfig` exposes independent gravity, temperature, wind, air density and oxygen. A vacuum removes atmospheric wind and balloon/wing lift, not gravity. Setting gravity itself to zero gives weightlessness. The JS and Rust engines retain separate integrators; they are not expected to produce identical coordinates to one another.

## Later-stage design notes (targets)
- Triple-buffer ring with an events queue between worker and main thread; slow frames coalesce instead of stalling.
- Guest scratch atlas for user/unknown objects so procedural fallback never evicts core packs.
- Rapier enhanced-determinism must pass a benchmark + snapshot-hash CI gate before adoption claims.
- Cellular grid: scanline-parity updates with dirty chunks, deterministic order.


### Replay physics compatibility

Replay format 1 is unchanged: its bytes implicitly select physics rules **1**,
as does historical format 0. A format-2 replay places one rules byte after the
envelope byte. Unknown versions never run. Each replay, including implicit rules-1 links, is attested by the
real WASM world before playback, and re-sharing retains that envelope. A rules-2
request cannot fall back to the JS mock, and no replay reports success on a mock world. New recordings still use format 1
and the default game still uses JS.

Rules **2** opt into the Rapier grid changes. They estimate displaced liquid from
row-major cell centers inside the body's circular collider, including shoreline
contact with a dry center. Density-weighted buoyancy and drag use the immersed
fraction. Only overlapping liquid cells receive splash wind; an edge fan still
moves the in-bounds cells. No new solver, art, or auto-promotion of old links.
Rules-1 tapes retain their original expected hashes. Verify explicit rules-2
fixtures against their separate expected hashes with:

```sh
cargo run -p sim-cli -- verify-tapes --cases cases/physics-rules-v2
```

The browser also replays the fan link and runs the shoreline geometry in real
WASM, then compares both against those CLI golden snapshots. Rules 2 are tagged
in the step hash; changing rules on an already-running world is rejected.
