# Roadmap — v0.0.1 → v1.0

Working plan for **No Such Thing Yet**. v0.0.1 is live at
https://shivammahajan.com/no-such-thing-yet/ and queued in Google Search Console.
Everything below is a target, not a claim. Numbers stay out of public copy until a
measured gate passes.

## Release architecture and hard gates

No milestone starts until the previous milestone's hardware and CI gate is green on
Windows desktop, mid-range Android Chrome, and iOS Safari.

| Release | Core scope | Target branch / flag | Hard exit gate |
| --- | --- | --- | --- |
| **v0.0.2** | Live polish, `/projects/wordle/` link, Schema v1 future-proofing, `itch.io` relative ZIP + GIF | `main` (live JS engine) | Zero inert starter objects, iOS Safari touch verified, `dist-itch.zip` runs cleanly in iframe |
| **v0.1** | Rust + Rapier2D (`enhanced-determinism`) WASM Worker, triple-buffer + event queue, 120-part SVG atlas, WebGL2 instancing, procedural WebAudio | `?engine=wasm` side-by-side until perf gate passes | Measured benchmarks on mid Android + iOS Safari (300 awake bodies, 2,000 parts, chaos scene); Ubuntu = Windows snapshot hash; boot `< 450 KB` gz |
| **v0.2** | `256×144` cellular fluid/fire/gas/heat grid (two-way Rapier coupling), SoA chemistry + 10 Hz AI, articulated rigs, multilingual trie routing | `main` (WASM default) | Full active grid `< 1.0 ms` WASM; 50-explosive chaos degrades smoothly with zero NaNs; 10k-alias routing index size measured |
| **v0.3** | Pack governance linter, automated Contact-Sheet CI, offline batch drafter, in-browser `/forge` (`noindex`) | `/no-such-thing-yet/forge/` excluded from sitemap | Bad-PR fixtures auto-rejected; non-coder exports valid JSON in `< 3 min`; 50 → 300+ objects verified |
| **v0.4** | Interactive Earth Atlas, all **7 Continents** (distinct physics/biomes), Country Pack standard, flagship **India (`in`)** + 4 starter packs, emergent situations | Public launch wave (`r/WebGames`, `Show HN`, presskit) | All 7 continents alter chemistry deterministically; every starter situation passes CI with 3+ distinct word solutions |
| **v0.5** | GitHub PR Visual GIF Bot, shareable deterministic replay URLs (`#r=...`), 8s WebM clip recorder, live Earth Coverage board, archetype presentation motion, cleaned 120-part semantic SVG kit | Landed behind `?engine=wasm` (`?engine=js` remains default until `NSTY-107` mobile/desktop gate passes) | `< 500` char replay URL matches frame-identically cross-OS; PR bot comments animated drop/fire/water WebP automatically |
| **v1.0** | Solar & exoplanet packs (Moon, Mars, Waterworld, Gas Giant), phrase-seeded infinite world forger (`#w=...`), chunk hibernation | Pure `WorldConfig` swap (zero engine branches) | Swapping `earth.asia.india` → `planet.moon` kills fire (0% oxygen) & alters gravity/drag cleanly; 50-chunk round-trip hash matches |

---

## Detailed milestone roadmap, subtickets and per-subticket testing

Every ticket (`NSTY-XXX`) ships as one PR broken into atomic subtickets (`NSTY-XXX.Y`).
Every subticket defines its exact **How to Test** contract so nothing merges without
reproducible proof.

### Milestone v0.0.2 — Post-launch polish & `itch.io` unblock

#### `NSTY-010` Live v0.0.1 hardening & Schema v1 future-proofing

- **`NSTY-010.1` Activate inert launch objects:** Give `fan` directional air impulse, `ice` melt-to-water near heat, `rain` extinguishing droplet emitters, `rope` multi-segment link behavior, and `cat`/`duck` simple idle hop + flee-fire movement.
- **How to Test:** Unit tests in Vitest asserting: (a) `fan` increases horizontal velocity of adjacent `balloon`/`wood` within 30 ticks; (b) `fire` next to `ice` converts `ice` to `water` within 120 ticks; (c) `cat` moves away from adjacent `fire` within 20 ticks.
- **`NSTY-010.2` Lock zero-migration Schema v1 fields & `WorldConfig` stub:** Namespace all 20 starter IDs (`core.wood`, `core.chai`), add optional `rot`, `scale`, `z`, `material` (`density`, `restitution`, `friction`), and `license` (`"CC0-1.0"`) fields to Schema v1, and move hardcoded gravity/ambient temp into a `WorldConfig` struct defaulting to Earth baseline.
- **How to Test:** Run `npm run lint:packs` against all 20 objects + 4 negative fixture files (un-namespaced ID, invalid material density `<= 0`, missing `schemaVersion`, invalid license string) asserting exact failure codes.
- **`NSTY-010.3` SEO & Mobile Safari loose ends:** Add contextual internal link from `/projects/wordle/` to `/no-such-thing-yet/`, verify `<title>` stays unclipped on mobile SERPs, and verify `viewport` + `touch-action: none` on the canvas prevent pinch/focus zoom jank on iOS Safari.
- **How to Test:** Playwright WebKit mobile viewport test (`390×844`, `hasTouch: true`): tap input, type `"giant flaming anvil"`, submit, drag spawned object across canvas, assert zero console errors, non-zero body displacement, and `sitemap-0.xml` still has exactly 1 entry for `/no-such-thing-yet/`.

#### `NSTY-011` `itch.io` relative build & gameplay cover GIF

- **`NSTY-011.1` Relative-base static bundle (`npm run build:itch`):** Emit `dist-itch.zip` built with `base: './'` (no hardcoded `/no-such-thing-yet/` asset paths) and responsive full-bleed iframe layout.
- **How to Test:** Unzip `dist-itch.zip` into a nested temp directory (`/tmp/sub/path/`), serve via static HTTP server, open in Playwright Chromium & WebKit, assert zero 404 network requests and full spawn-and-simulate pass.
- **`NSTY-011.2` Automated 5-second cover GIF recorder:** Deterministic headless script plays a curated 300-tick showcase tape (`"flaming balloon"` + `"wood"` + `"rain"` + `"giant anvil"`) and encodes a `630×500` px `< 3 MB` GIF for `itch.io` and README hero.
- **How to Test:** Assert output dimensions (`630×500`), file size `< 3,000,000` bytes, frame count `>= 60`, and non-identical first/middle/last frame hashes (prevents blank/frozen capture).

---

### Milestone v0.1 — Rust/WASM Rapier2D worker & instanced WebGL2 engine

#### `NSTY-101` Rust simulation workspace & deterministic Rapier2D core

- **`NSTY-101.1` Workspace & pure-Rust `sim-core` crate:** Create `crates/sim-core` (zero `web-sys`/`js-sys` dependencies) and `crates/sim-wasm` (`wasm-bindgen`, `wasm-pack`). Enable Rapier2D `enhanced-determinism` and explicitly disable `simd-stable`/`simd-nightly` features. Implement fixed timestep (`dt = 1/60s`) with injected `PCG32`/`Mulberry32` `sim_rng` separate from `fx_rng`.
- **How to Test:** `cargo test --workspace` + `cargo clippy --all-targets -- -D warnings`. Static grep/CI test verifying `sim-core/Cargo.toml` contains neither `simd` nor `web-sys` and no `HashMap` is used for iteration-order-sensitive physics state (enforce `BTreeMap` or sorted `Vec`).
- **`NSTY-101.2` Rigid body builder, compound colliders & CCD policy:** Translate Schema v1 `parts[]` into compound colliders on one rigid body by default (reserving joints for moving sub-parts). Enable Rapier CCD strictly when `speed > radius * 30`; enable aggressive island sleeping.
- **How to Test:** Rust integration tests: (a) fast projectile (`80 m/s`) hits a thin `0.1m` wall without tunneling; (b) 20 stacked crates settle to `is_sleeping() == true` within 240 ticks; (c) overlapping spawn solver nudges newly spawned body upward so initial velocity stays `< 5 m/s` (no overlap explosion).
- **`NSTY-101.3` Core circuit-breaker guardrails:** Enforce dynamic body hard cap (`300`, evicting oldest off-screen sleeping debris first), spawn/explosion queue (`6/tick` max), linear/angular velocity clamps (`<= 100 m/s`), minimum mass (`>= 0.05`), and immediate `NaN` body quarantine with structured error event emission.
- **How to Test:** Unit tests injecting: (a) 400 spawns in 1 tick → asserts active body count `<= 300` and queued spawns drain at `6/tick`; (b) zero-mass / `f32::NAN` impulse injection → asserts body is quarantined within 1 tick and remaining world stays finite.
- **`NSTY-101.4` Headless CLI tape runner & 3-fault mutation verifier:** Build `crates/sim-cli` accepting `cases/*.tape.json` (seed, `WorldConfig`, `replayVersion`, timestamped inputs) and outputting canonical `stepHash` + `rngDraws` per N frames. Add mutation script that injects 3 deliberate faults (gravity +5%, disable burning rule, +1 extra RNG draw).
- **How to Test:** Run `verify:tapes` in GitHub Actions matrix `[ubuntu-latest, windows-latest]` asserting byte-identical `stepHash` across OSes. Run `verify:mutations` asserting all 3 injected faults fail with an exact field-path diff (never a crash or false green).

#### `NSTY-102` Triple-buffer worker ring & append-only event queue

- **`NSTY-102.1` Binary frame protocol (`48 bytes/part`):** Define flat `Float32Array` layout `[x, y, rot, sx, sy, u0, v0, u1, v1, tintRGBA, stateFlags, zLayer]` written directly inside WASM linear memory and copied into a transferable `ArrayBuffer`.
- **How to Test:** Rust-to-JS round-trip serialization unit test verifying exact byte offsets, bitmask unpacking (`flaming`, `frozen`, `wet`, `electrified`, `metallic`, `ghostly`), and endianness consistency.
- **`NSTY-102.2` Zero-copy triple-buffer ring (no `SharedArrayBuffer`):** Maintain 3 pre-allocated `ArrayBuffer` slots rotating between Worker and Main Thread via `postMessage(buf, [buf])` so GitHub Pages works without COOP/COEP headers and a slow main thread coalesces stale snapshots without blocking the simulation worker.
- **How to Test:** Playwright test throttling main thread with artificial `40 ms` render stalls for 3 seconds: assert worker tick counter stays at steady `60 Hz`, zero dropped/leaked buffers (`ownedBuffers + inFlight === 3`), and zero `SharedArrayBuffer` usage.
- **`NSTY-102.3` Append-only discrete event queue:** Pair the transform snapshot with a bounded (`64`-slot) append-only ring buffer for one-shot events (collision impulse for audio, ignition, extinguishment, unmapped-word prompt, quarantine alert) cleared only when the main thread acknowledges consumption.
- **How to Test:** Under the same `40 ms` main-thread stall test, trigger 15 discrete collisions across 5 coalesced worker ticks and assert all 15 event records arrive intact on the next main-thread drain (capped cleanly at 64 with overflow counter).

#### `NSTY-103` Visual style grammar & 120-part parametric SVG kit

- **`NSTY-103.1` Style spec & 24-token semantic palette (`docs/ART_STYLE.md`):** Define world-space stroke (`3px`), rounded caps/joins, 2-tone cel shading rules, and 24 semantic tokens (`wood_primary`, `metal_dark`, `accent_warm`, etc.). Record per-part provenance/license (`CC0-1.0`) in `parts/manifest.json`.
- **How to Test:** Automated manifest check verifying every SVG in `parts/` has a matching `manifest.json` entry with valid `CC0-1.0` license and non-empty source attribution.
- **`NSTY-103.2` 120 base vector parts with named anchor sockets:** Author/normalize 120 reusable parts (`wheels`, `limbs`, `wings`, `hulls`, `roofs`, `blades`, `containers`, `foliage`, `eyes`, `flames`) with explicit socket metadata (`socket_wheel_front`, `socket_rider`, `socket_flame`, `socket_grip`). Migrate all 20 launch objects + 30 new core objects to part-composed recipes.
- **How to Test:** Validation script checks every referenced `part` ID and `socket` exists, verifies zero orphan/unattached parts (`distance_to_parent <= 0.05m`), and confirms all 50 core objects build cleanly with zero hand-drawn PNGs.

#### `NSTY-104` Build-time SVG normalizer, auto-convex hulls & atlas compiler

- **`NSTY-104.1` SVG sanitizer & style-locker:** Strip `<script>`, `<foreignObject>`, external `<image>`/`href`, and inline event handlers; normalize stroke widths to world scale; snap all fill/stroke hex colors to nearest semantic palette token.
- **How to Test:** Security & style unit suite feeding malicious/off-style SVGs (XSS `<script>`, embedded base64 PNG, 12px sharp miter stroke, random neon hex) and asserting sanitized output strips unsafe nodes and locks stroke/palette.
- **`NSTY-104.2` Automated convex-hull decomposition (`<= 8` vertices/piece):** Extract vector silhouettes, simplify contours, run convex decomposition capped at `<= 8` vertices per piece and `<= 4` convex pieces per part, and emit binary collider definitions consumed by Rapier.
- **How to Test:** Geometry verification test across all 120 parts asserting: (a) every hull is strictly convex (positive cross-product winding), (b) vertex count `3 <= V <= 8`, (c) zero self-intersections, and (d) hull-to-silhouette area delta `<= 4%`.
- **`NSTY-104.3` Per-pack WebP texture atlas packer (`4px` gutter):** Rasterize normalized SVGs at `2x` DPR into packed power-of-two WebP atlases (`core.atlas.webp`, `<region>.atlas.webp`) with `4px` extruded edge padding + compact binary UV table.
- **How to Test:** Assert `core.atlas.webp` `< 120 KB`, verify zero UV rectangle overlaps, verify `4px` gutter isolation (no pixel bleeding when rotating sprites `45°` in headless WebGL render test).

#### `NSTY-105` WebGL2 instanced renderer, guest scratch atlas & Canvas2D fallback

- **`NSTY-105.1` Custom WebGL2 instanced pipeline (`<= 2` draw calls):** Implement ~400-line WebGL2 renderer uploading the flat 12-float instance buffer via `gl.bufferSubData` and drawing each active atlas in one `gl.drawElementsInstanced()` pass.
- **How to Test:** Playwright Chromium test with SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`) instrumenting `gl.drawElementsInstanced` calls: spawn 500 objects (~1,800 parts), assert `drawCalls <= 2`, zero `gl.getError()` codes, and non-blank canvas pixel check.
- **`NSTY-105.2` Bitmask state shader (zero extra sprites for adjectives):** Implement fragment shader effects keyed off `stateFlags` (`flaming` rim-glow, `frozen` crystal tint, `wet` darkening, `electrified` arc pulse, `metallic` specular band, `ghostly` alpha).
- **How to Test:** Render golden test cards of one base object with each individual flag toggled in SwiftShader + WebKit; assert pixel-region luminance/hue shifts match expected bounds (e.g., `flaming` increases warm red/orange channel delta; `ghostly` lowers alpha).
- **`NSTY-105.3` 4-Atlas LRU cache + `512×512` dynamic guest scratch atlas:** Cap resident full pack atlases at 4 (`core` + active region + 2 recent), pinning atlases needed by the current frame, and copy individual off-region sprites into a dynamic `512×512` scratch atlas via `texSubImage2D` when players mix items from 5+ countries simultaneously.
- **How to Test:** Automated VRAM stress test spawning 1 item each from 10 distinct mock packs in one frame: assert resident full atlases never exceed 4, zero evicted textures are bound mid-draw, and total estimated GPU texture bytes stay `< 64 MB`.
- **`NSTY-105.4` Canvas2D fallback path:** Detect WebGL2 unavailability or `webglcontextlost` and fall back seamlessly to the Canvas2D atlas renderer using the exact same flat instance buffer.
- **How to Test:** Playwright test mocking `HTMLCanvasElement.prototype.getContext('webgl2')` to return `null` and firing synthetic `webglcontextlost`: assert game remains playable with zero uncaught exceptions and visible rendered bodies.

#### `NSTY-106` Procedural WebAudio foley synth

- **`NSTY-106.1` Material-pair synthesis & voice limiter:** Map `(materialA, materialB, impactImpulse)` from the append-only event queue to filtered noise bursts and pitch-bent oscillators (`< 15 KB` JS, zero MP3 assets). Enforce `80 ms` per-entity cooldown, impulse floor, and 12-voice hard pool cap.
- **How to Test:** Offline `OfflineAudioContext` unit test triggering 100 simultaneous collisions in 1 tick: assert active voice count never exceeds 12, peak sample amplitude stays `<= 1.0` (zero clipping), and iOS gesture-unlock state machine resumes cleanly after first pointerdown.

#### `NSTY-107` v0.1 hardware performance gate & feature-flag cutover

- **`NSTY-107.1` Automated benchmark harness & real-device gate:** Implement `?bench=bodies|parts|chaos` harness running: (1) 300 awake rigid bodies, (2) 2,000 instanced parts, (3) 50 giant flaming explosives chaos scene. Measure P50/P95/P99 worker step ms, main render ms, GC heap churn, and initial gzipped boot size (`< 450 KB`).
- **How to Test:** Run on Windows desktop, mid-range Android Chrome, and iPhone Safari. Log measured numbers to `docs/benchmarks/v0.1.md`. Only flip default from `?engine=js` to `?engine=wasm` and add `rust`/`webassembly` GitHub topics once all three scenes meet targets without freezes or NaNs.

---

### Milestone v0.2 — Cellular physics grid, articulated rigs & multilingual lexicon

#### `NSTY-201` `256×144` cellular fluid, fire, smoke, ice & heat grid

- **`NSTY-201.1` Dirty-chunk flat-array cellular solver:** Implement `256×144` cell grid (`32×32` dirty chunks, 9×5 chunk array) in `sim-core` for `water`, `rain`, `oil`, `fire`, `smoke`, `steam`, `sand`, `ice`, and `lava`, plus scalar temperature and wind fields. Enforce alternating X-scanline traversal (`tick % 2 === 0 ? L→R : R→L`) and strict index-ordered chunk iteration.
- **How to Test:** Rust unit tests verifying: (a) water conserves total cell count in a closed basin over 600 ticks (zero mass leak); (b) alternating scanline produces symmetric pile spread (`|leftCount - rightCount| <= 2%`); (c) Ubuntu vs. Windows 2,000-tick grid hash is byte-identical; (d) full active grid step `< 1.0 ms` in WASM benchmark.
- **`NSTY-201.2` Phase changes & thermal conduction:** Couple scalar temperature field to `WorldConfig.temperatureC` and `WorldConfig.oxygen`: water freezes below `0°C`, ice melts above `0°C`, water boils to steam above `100°C`, fire dies immediately when `oxygen < 0.12` or contacted by water.
- **How to Test:** Parametric Rust tests running the same fire+water scene under 3 configs: Earth (`25°C, 21% O2`), Antarctica (`-25°C, 21% O2` → water freezes solid), Moon (`0% O2` → fire extinguishes in `<= 3` ticks).

#### `NSTY-202` Two-way rigid body ↔ cellular grid coupling

- **`NSTY-202.1` Rigid-to-grid injection & grid-to-rigid buoyancy/drag/wind:** Awake rigid bodies inject splash velocity and thermal radiation into overlapped cells; once per tick, each awake body samples overlapped cells to apply net buoyancy impulse, fluid drag, thermal ignition, and wind force to Rapier.
- **How to Test:** Golden deterministic tapes verifying: (a) low-density `core.wood` floats in water basin while high-density `core.anvil` sinks; (b) `flaming anvil` entering water generates `>= 10` steam cells and drops temperature below ignition threshold; (c) `fan` injects directional wind cells pushing a `balloon` across the screen.

#### `NSTY-203` SoA spatial-hash chemistry, electricity BFS & 10 Hz creature AI

- **`NSTY-203.1` Flat SoA chemistry & `2m` spatial hash:** Store `temp[]`, `hp[]`, `traitsBitmask[]`, `charge[]` in contiguous arrays queried via a fixed-size `2m` spatial hash for magnetism, shockwaves, and creature vision (zero $O(N^2)$ scans).
- **How to Test:** Benchmark test with 250 active entities asserting spatial-hash chemistry pass `< 0.8 ms/tick`; unit tests asserting magnet attraction drops cleanly to `0` beyond cutoff radius $R$.
- **`NSTY-203.2` Ephemeral union-find/BFS electricity conduction:** Run conduction graph only when `activeVoltageSources > 0`, traversing touching `conductive` rigid bodies and connected `wet` grid cells.
- **How to Test:** Unit tests verifying: (a) battery + dry wood = zero shock; (b) battery + wet puddle + metal crate = crate receives `electrified` flag within 1 tick; (c) zero CPU spent on conduction when no voltage source exists.
- **`NSTY-203.3` Staggered 10 Hz creature utility AI:** Evaluate creature decisions (`flee_fire`, `seek_edible`, `jump_obstacle`, `idle_hop`) round-robin every 6th tick while applying smooth movement forces at 60 Hz.
- **How to Test:** Deterministic tape proving 30 active creatures stay `< 0.3 ms/tick` combined, flee adjacent fire, and move toward nearby `edible` items predictably across seeds.

#### `NSTY-204` Parametric articulated rigs & scale-aware physics

- **`NSTY-204.1` JSON-driven multi-body rig assembler:** Implement `wheeled_2`, `wheeled_4`, `biped`, `quadruped`, `winged` (lift `∝ airDensity * speed^2`), and `rope_chain` (breakable distance joints at force threshold). Scale `mass ∝ scale^2` and joint `torque ∝ scale^3` for `giant`/`tiny` adjectives.
- **How to Test:** Golden tapes testing `"auto-rickshaw"`, `"giant auto-rickshaw"`, `"tiny bicycle"`, `"flying chair"`, and `"rope"` holding a heavy weight until snap threshold: assert zero joint explosions (`maxVelocity < 50 m/s`), vehicle travels `>= 5m` horizontally, and overloaded rope breaks cleanly at target tension.

#### `NSTY-205` Compressed lexicon routing index & multilingual parser

- **`NSTY-205.1` Longest-match trie & stacked-adjective conflict resolver:** Parse up to 3 stacked adjectives + multi-word nouns (`"giant flying flaming auto rickshaw"`) with rightmost-wins conflict resolution (`"giant tiny"` → `tiny`; `"fireproof flammable"` → `flammable`).
- **How to Test:** Table-driven unit suite with 100 edge-case inputs (extra whitespace, punctuation, repeated adjectives, contradictory adjectives, multi-word nouns, empty input) asserting `< 0.2 ms` lookup and exact resolved trait delta.
- **`NSTY-205.2` Multilingual aliases, pack precedence & lazy remote fetch:** Support native scripts + Romanized aliases (`chai`, `चाय`, `patang`, `diya`), Levenshtein `<= 1` typo suggestions, precedence `Active Country > Active Continent > Core`, and on-demand pack fetch via compact `word -> packId` routing index.
- **How to Test:** Generate synthetic 10,000-alias benchmark index and record exact gzipped byte size (assert within target budget). Playwright test mocking slow 3G network (`150 ms` latency) typing an off-region word: assert placeholder/loading state resolves cleanly into the spawned remote object using the guest scratch atlas.

---

### Milestone v0.3 — Offline assembly factory, contact-sheet CI & `/forge`

#### `NSTY-301` Pack governance, IP denylist & physics budget linter

- **`NSTY-301.1` `tools/lint-packs` CLI gate:** Enforce Schema v1, unique namespaced IDs, zero intra-pack alias collisions, trademark/franchise/profanity denylist, SVG size `<= 16 KB`, max 5 traits, max 4 sub-bodies, and static graph cycle check blocking infinite self-spawning loops.
- **How to Test:** Positive suite (all repo packs pass) + 8 negative fixture PRs (trademark brand `"pikachu"`, duplicate alias, `20 KB` SVG, 6 traits, 5 sub-bodies, self-spawning loop, missing license, unnormalized hex color) asserting non-zero exit code and exact `file:line` error output.

#### `NSTY-302` Automated visual & physics contact-sheet CI

- **`NSTY-302.1` Multi-scale collider contact sheet + 180-tick arena test:** For every added/modified object in a PR, headless Playwright + WASM renders `0.5x`, `1x`, and `2x` views with collider hull and center-of-mass overlays, then drops the object into a 180-tick test arena (gravity + fire + water). Fails automatically on bad COM (outside bounding box), self-intersecting hulls, detached parts, clipping, or `NaN`.
- **How to Test:** Feed 4 known-broken test objects (floating wheel, inverted COM, self-intersecting hull, exploding joint) and assert CI flags every single one and saves an annotated diagnostic PNG artifact.

#### `NSTY-303` Constrained offline batch pack drafter (build-time only)

- **`NSTY-303.1` Closed-vocabulary CLI batch generator:** Local developer script that prompts an offline/API model *only* with the closed list of 120 part IDs, 15 traits, 24 palette tokens, and rig templates, pipes output directly through `lint-packs` + Contact-Sheet QA, and outputs PR-ready JSON flagged for mandatory human review (never touches runtime code).
- **How to Test:** Dry-run test with mocked LLM JSON outputs (1 valid batch, 1 hallucinated part ID, 1 trademarked noun): assert valid entries pass straight to contact-sheet preview while hallucinated/trademarked entries are dropped with clear error logs. Verify bundle check confirms zero LLM SDKs in `apps/web` dependencies.

#### `NSTY-304` In-browser `/forge` pack builder (`noindex`)

- **`NSTY-304.1` Visual part composer & live drop-box:** Mount `/no-such-thing-yet/forge/` with `<meta name="robots" content="noindex, nofollow">` and explicit exclusion from `sitemap-0.xml`. Contributors snap parts onto sockets, pick palette tokens, toggle traits, test-drop into a live WASM physics box, and click **Export Pack PR JSON** (runs client-side Schema v1 + budget validation before download).
- **How to Test:** Playwright E2E test: load `/no-such-thing-yet/forge/`, assemble a 3-part wheeled object, click **Test Drop** (assert canvas animates with zero errors), export JSON, pass exported JSON directly into `tools/lint-packs` (assert exit code 0). SEO test asserts `<meta name="robots" content="noindex, nofollow">` is present and `/forge` is absent from `sitemap-0.xml`.

---

### Milestone v0.4 — Earth Atlas: 7 continents, country packs & emergent situations

#### `NSTY-401` Interactive vector Earth Atlas selector

- **`NSTY-401.1` Lightweight TopoJSON/SVG Earth map (`< 40 KB`):** Render 7 Continents and 195 ISO-2 country polygons colored by pack status (`Playable`, `Continent-Seeded`, `Unmapped — Claim on GitHub`). Clicking an unmapped country offers instant play with continent defaults or opens `/forge?country=<iso2>`.
- **How to Test:** Assert map asset `< 40 KB` gzipped; Playwright desktop + mobile touch test clicking all 7 continents and an unmapped country, asserting correct `WorldConfig` switch and prefilled `/forge` query param.

#### `NSTY-402` All 7 continents — procedural terrain, weather & native archetypes

- **`NSTY-402.1` Seeded biome & weather profiles for all 7 continents:** Implement deterministic terrain heightfield/cave generators, ambient `WorldConfig` profiles, and 10–15 starter native archetypes per continent (Asia monsoon floods, Africa high-heat savanna/dunes, Europe alpine snow/canals, North America canyon thermals/lightning, South America rainforest vine ropes/currents, Oceania bushfire wind/returning boomerang, Antarctica `-25°C` glaciers/low-friction ice).
- **How to Test:** 7 golden continent tapes proving: (a) identical terrain hash across reloads and OSes; (b) continent physics measurably alter chemistry (e.g., water freezes in Antarctica within 180 ticks; wood ignites faster in Africa than Europe; monsoon rain extinguishes fire in Asia; boomerang reverses X-velocity in Oceania).

#### `NSTY-403` Country pack auto-discovery + flagship India (`in`) & 4 global packs

- **`NSTY-403.1` Zero-code ISO-2 folder loader:** Build-time registry scans `packs/earth/<continent>/<iso2>/` (`manifest.json`, `objects.json`, `aliases.json`, `situations.json`, `sprites/`), compiles each pack's atlas, updates the globe status map, and merges aliases automatically.
- **How to Test:** Integration test dropping a synthetic `packs/earth/europe/is/` folder into a temp workspace and running `npm run build:packs`: assert Iceland flips to `Playable`, its atlas compiles, and its aliases resolve with zero changes to engine code.
- **`NSTY-403.2` Flagship India (`in`, 40+ objects) + starter packs (`jp`, `br`, `us`, `eg`, 10+ each):** Author and human-review India pack (`auto-rickshaw`, `masala chai`, `banyan`, `diya`, `lathi`, `tiffin`, `patang`, `charpai`, `kulhad`, `pushpaka vimana`, Hinglish + Hindi aliases) plus 4 global starter packs so the Earth globe feels populated at public launch.
- **How to Test:** Full `lint-packs` + Contact-Sheet QA + multilingual alias lookup test across all 5 packs; human visual review sign-off recorded in PR checklist.

#### `NSTY-404` Emergent situations (predicate-based micro-challenges)

- **`NSTY-404.1` Physics predicate evaluator:** Implement stateless win-condition predicates (`entity_in_zone`, `fire_count == 0`, `entity_alive`, `bridge_span_connected`, `temp_below`) with zero hardcoded solution checks, and ship 2–3 starter situations per continent + 5 for India.
- **How to Test:** Mandatory **3-solution CI rule**: every situation JSON must include 3 distinct golden replay tapes using completely different word combinations (e.g., solving *"Cross the Flooded Street"* via `bridge plank`, `wooden boat`, and `flying carpet` / `giant balloon`) that all trigger `status === "won"` deterministically.

#### `NSTY-405` Presskit, engineering postmortem & public launch gate

- **`NSTY-405.1` Static presskit (`/no-such-thing-yet/press/`) & benchmark devlog:** Ship press assets (high-res stills, 5s WebM chaos loops, fact sheet, canonical URL attribution) and publish real measured mobile/desktop WASM benchmarks and deterministic verification findings.
- **How to Test:** Automated link/media checker verifying all presskit assets return HTTP 200, zero unmeasured performance claims exist in copy, and canonical/sitemap integrity holds before staging external community launches (`r/WebGames`, `r/proceduralgeneration`, `Show HN`).

---

### Milestone v0.5 — Open-source contributor flywheel & replay sharing

#### `NSTY-501` Automated GitHub PR visual preview bot

- **`NSTY-501.1` `pr-pack-preview.yml` workflow:** On any PR touching `packs/**` or `parts/**`, run headless Contact-Sheet QA + 3-second drop/fire/water WebP capture and post/update one PR comment containing the animated preview, collider overlay, and atlas byte delta.
- **How to Test:** Open an internal test PR adding 1 dummy object and assert the workflow uploads artifacts, posts the formatted preview comment cleanly, and updates (rather than spams) the same comment on a second push.

#### `NSTY-502` Shareable deterministic replay URLs (`#r=...`)

- **`NSTY-502.1` Compact replay codec & version banner:** Encode `{replayVersion, rapierVersion, worldId, seed, deltaEncodedInputs}` into URL-safe base64 hash (`#r=...`). Display a clear non-breaking banner if a replay was recorded on an older simulation version.
- **How to Test:** Unit tests verifying a 20-spawn session encodes to `< 500` chars; Playwright E2E opens `#r=...` in a fresh browser context and asserts final `stepHash` matches the recording session byte-for-byte; test mismatched `replayVersion` displays the graceful warning banner.

#### `NSTY-503` Client-side 8-second chaos clip recorder

- **`NSTY-503.1` Canvas stream capture & subtle watermark:** Capture 8-second rolling/on-demand clips via `canvas.captureStream(60)` → `MediaRecorder` WebM download with subtle `No Such Thing Yet` corner label; provide graceful animated-frame/PNG snapshot fallback when `MediaRecorder` WebM is unsupported (e.g., older iOS Safari).
- **How to Test:** Playwright Chromium test verifying non-empty valid WebM blob export (`size > 10 KB`) with `< 1 ms` per-frame overhead; WebKit test verifying fallback path exports cleanly without throwing.

#### `NSTY-504` Live Earth coverage board & contributor attribution

- **`NSTY-504.1` Build-time coverage stats generator:** Parse merged `packs/earth/**` manifests at build time to compute `Countries Mapped: X / 195`, `Total Objects`, `Active Languages`, and per-country contributor credits rendered inside the globe modal.
- **How to Test:** Unit test with mock country manifests asserting exact counts, deduplicated contributor handles, and zero runtime GitHub API calls.

---

### Milestone v1.0 — Planets, infinite chunks & phrase-seeded worlds

#### `NSTY-601` Solar & exoplanet starter pack (`packs/planets/`)

- **`NSTY-601.1` Zero-branch `WorldConfig` planet presets:** Ship **Moon** (`0.16g`, `0% O2`, `0` air density), **Mars** (`0.38g`, thin CO2, dust gusts), **Waterworld** (deep buoyant ocean, wave currents), and **Gas Giant Cloud-Deck** (floating islands, extreme lift/wind).
- **How to Test:** Golden deterministic tapes proving: (a) Moon drops objects at `0.16g` with zero air drag and extinguishes fire instantly; (b) Gas Giant gives winged objects sustained lift; (c) static code check confirms zero `if (worldId === "moon")` branches in `sim-core`.

#### `NSTY-602` Phrase-seeded infinite world forger (`#w=...`)

- **`NSTY-602.1` Deterministic phrase-to-`WorldConfig` generator:** Hash arbitrary player phrases (`"frozen metallic swamp"`, `"low-g monsoon canyon"`) with keyword modifiers (`frozen`, `low-g`, `volcanic`, `stormy`, `vacuum`) into bounded physical parameters `(gravity, temperatureC, oxygen, airDensity, wind, palette, terrainNoise)` shareable via `#w=...`.
- **How to Test:** Fuzz test 500 random phrases asserting all generated `WorldConfig` values stay within stable physics bounds (`0.05g <= gravity <= 2.5g`, `-100°C <= temp <= 400°C`), identical phrases always yield identical configs across OSes, and `#w=...` round-trips cleanly.

#### `NSTY-603` Chunk hibernation & infinite horizontal exploration

- **`NSTY-603.1` Seeded terrain streaming & entity hibernation:** Stream deterministic terrain chunks around the camera and serialize dynamic entities beyond `2.5` screens away into compact deterministic chunk snapshots, waking them seamlessly when the player scrolls back.
- **How to Test:** Long-walk deterministic tape: spawn 20 objects at `x = 0`, move camera `+50` chunks right (spawning objects along the way), return to `x = 0` — assert original 20 objects restore with exact saved positions/states, active dynamic body count stays bounded (`<= 300`), and WASM linear memory stays flat across the entire traversal.

---

## CI pipeline & automated verification matrix

| CI workflow & trigger | Job name | Exact checks run | Failure artifact / action |
| --- | --- | --- | --- |
| **`ci-pr.yml`** *(every PR & `main`, target `< 4 min`)* | `lint-and-packs` | `tsc --noEmit`, ESLint (bans `Math.random`/`Date.now` in sim), `cargo fmt --check`, `cargo clippy -D warnings`, `lint:packs` (Schema v1, IP denylist, SVG sanitize, budgets) | Fails PR with `file:line` diagnostic |
| **`ci-pr.yml`** | `determinism-matrix` *(Ubuntu + Windows)* | `cargo test --workspace`, `verify:tapes` (cross-OS `stepHash` + `rngDraws` parity), `verify:mutations` (3 deliberate faults must fail with exact diff), 3-solution situation checks | Uploads diverging tick JSON diff |
| **`ci-pr.yml`** | `browser-e2e` *(Chromium SwiftShader + WebKit)* | `npm run build`, `check:bundle-budget` (`< 450 KB` gz), Playwright E2E via deterministic `window.__nstyStep(n)` hook, WebGL2 draw-call & Canvas2D fallback tests, SEO assertions (`canonical`, JSON-LD, `/forge` `noindex`, 1 sitemap URL) | Uploads Playwright trace, console log, and failure PNG |
| **`pr-pack-preview.yml`** *(PRs touching `packs/**` or `parts/**`)* | `contact-sheet-qa` | `0.5x/1x/2x` render + collider/COM overlay + 180-tick gravity/fire/water arena test + animated WebP preview | Posts/updates PR comment with WebP + atlas byte delta; fails on bad COM/clipping/NaN |
| **`nightly-fuzz.yml`** *(daily cron `20:00 UTC`)* | `chaos-fuzzer` | 1,000 random multi-adjective prompt sequences × 600 ticks each across random `WorldConfig`s | Saves minimal failing `.tape.json` artifact and opens/updates a GitHub issue only on panic, `NaN` quarantine, or memory leak |
| **`deploy.yml`** *(green `main`)* | `build-and-smoke` | Builds with `base: '/no-such-thing-yet/'`, verifies `sitemap-0.xml` count & `VideoGame` JSON-LD, deploys, runs post-deploy HTTP 200 + live prompt smoke test | Auto-flags broken deploy for 1-command `git revert` rollback |

---

## Execution discipline & release checklists

Follow four strict operational rules so solo velocity stays high and technical debt never stalls the project:

1. **One subticket chain per PR:** Land `NSTY-101` (headless Rust sim + CI matrix) before touching Worker plumbing (`NSTY-102`), and land `NSTY-103/104` (120-part atlas) before wiring the WebGL2 renderer (`NSTY-105`). `main` stays shippable every week.
2. **Regression tape before bug fix:** Whenever a player, nightly fuzz run, or iOS Safari test triggers a physics explosion, tunneling bug, or desync, commit the minimal failing `.tape.json` first, watch `verify:tapes` fail red, then commit the fix so that bug can never recur.
3. **No unmeasured claims:** Keep README, `itch.io`, and launch copy strictly grounded in shipped reality — no `"60 FPS"`, `"thousands of objects"`, or `"offline-first"` phrasing until the corresponding hardware benchmark or offline cache actually passes.
4. **Immediate next order of operations:**
   1. Finish **`NSTY-010`** + **`NSTY-011`** (quick live polish + `dist-itch.zip` + cover GIF → approve & publish `itch.io`).
   2. Open **`NSTY-101`** PR to bootstrap `crates/sim-core` + Rapier2D `enhanced-determinism` + Ubuntu/Windows determinism CI matrix while keeping v0.0.1 live and untouched.
   3. Hold major Reddit / `Show HN` / Awesome-list distribution until **v0.1** (or **v0.4** Earth) gives players crisp vector art, cellular fire/water, and instant visual magic.
