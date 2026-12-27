# Roadmap — v0.0.1 → v2.0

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
| **v2.0** | Artwork scale pipeline: strict source-art policy, 3-lane harvester, inverted SAM 3/LaMa/style-lock/tiered-vectorizer/auto-rigging, Geodesic MLS + 4 universal sockets, 25k/10k WordNet+Wikidata lexicon, 9-verb 10 Hz AI, $0 infrastructure ([ARTWORK-AND-SCALE-PIPELINE.md](ARTWORK-AND-SCALE-PIPELINE.md)) | Feature flags default off until v2.0 rehearsal gate | Free-tier guardrails enforced (500 MB artifact cap + `retention-days: 3`, ~30 h/wk Kaggle ledger, R2 ≤ 8 GB/800k/8M), 25,000 nouns + 10,000 adjectives exact counts measured, rehearsal pack passes lint/contact-sheet/rig/socket gates, legacy replay hashes unchanged, zero model weights in browser bundle |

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

### Milestone v2.0 — Artwork scale pipeline: 3-lane sources, auto-rigged vector art & 25k-word lexicon

Architecture and planning reference: [ARTWORK-AND-SCALE-PIPELINE.md](ARTWORK-AND-SCALE-PIPELINE.md). All numbers are targets until a measured gate passes. GPU/model weights and harvested source masters stay build-machine/offline only and are never shipped in the browser bundle; the game runtime stays zero-AI and deterministic.

#### Epic A — Source-art governance & 3-lane automated harvester

##### `NSTY-701` Strict source-art policy, provenance schema v2 & CI gate

- **`NSTY-701.1` Source-art policy classifier (build-time only):** Implement the strict source-art policy in `tools/art-scale/source-policy.mjs`: allow real CC0/PD photos, real artist illustrations with `license` + `creator` + `sourceUrl`, and MIT/Apache-2.0/CC0 open vector dumps; reject procedural source rasters (e.g. `scribble_objects.py` generator markers/hashes), AI-generated source art (model/generator metadata or missing human attestation `generator: "none"`), `CC BY-SA` datasets in core packs, NC/ND/licence-unknown inputs, trademark denylist hits and incomplete provenance. Emit exact machine-readable error codes (`SOURCE_PROCEDURAL_RASTER`, `SOURCE_AI_GENERATED`, `SOURCE_SHAREALIKE_FORBIDDEN_IN_CORE`, `SOURCE_LICENCE_FORBIDDEN`, `SOURCE_PROVENANCE_INCOMPLETE`, `SOURCE_DENYLIST`).
- **How to Test:** Fixture suite: valid CC0 photo, CC0 artist illustration, MIT SVG, Apache-2.0 SVG and CC0 OpenClipart SVG are accepted; negative fixtures for `scribble_objects.py` output, Midjourney/Stable-Diffusion-like provenance metadata, `CC-BY-SA-4.0` core record, `CC-BY-NC-4.0`, missing creator, missing licence URL and trademark hit are each rejected with the exact expected code. Run `lint:art-sources` over all generated core pack manifests asserting zero rejected sources and every accepted record has `sourceUrl`, `originalFileUrl`, `creator`, `license`, `licenseUrl`, `sha256`, `generator: "none"`, `shareAlike: false`, `sourcePolicyVersion` and `coreEligible`.
- **`NSTY-701.2` Provenance manifest schema v2 + `lint:art-sources` gate:** Add schema v2 manifest validation (lane, source, licence/NOTICE, `redistributionAllowed`, `shareAlike`, `coreEligible`, `attribution`, `runId`, `humanApproved`) and wire it into pack promotion: core packs fail if any source is non-CC0-1.0, share-alike, AI/procedural, unattributed or missing provenance; MIT/Apache-2.0 vector derivatives must retain NOTICE/licence references and cannot be relabelled CC0.
- **How to Test:** `npm run lint:art-sources` passes on repo fixtures and fails with exact codes on negative fixtures (CC BY-SA in core, missing attribution, procedural/AI generator, missing NOTICE on MIT/Apache source); `npm run lint:packs` rejects a fixture core pack referencing a non-CC0 source; candidate part JSON round-trip preserves `sourceUrl`, `license`, `licenseUrl`, `creator`, `inputSha256`, `sourcePolicyVersion` and `humanApproved: false`; static check confirms `scribble_objects.py` and AI provenance markers are never accepted.

##### `NSTY-702` Lane 1 + Lane 2 harvester (open vectors, iNaturalist S3 CC0)

- **`NSTY-702.1` Lane 1 open-vector harvester (Fluent / Noto / OpenClipart):** Build-time harvester enumerates pinned releases/commits of Fluent UI Emoji (MIT), Noto Emoji (Apache-2.0) and OpenClipart (CC0); records upstream file path, notice/licence reference, SHA-256; sanitizes every SVG with the existing sanitizer; dedupes by canonical SVG hash + silhouette hash; emits deterministically sorted shard manifests and NOTICE bundle for cold storage. No network in tests (local fixture mirror); no binaries committed to git.
- **How to Test:** Run against local fixture mirrors of all three sources: assert exact per-source licences (MIT/Apache-2.0/CC0), zero network calls in test mode, hostile SVG fixture is stripped/sanitized, duplicate fixture counted and removed, manifest hash identical across two runs, and every output shard manifest passes schema v2 policy (`generator: "none"`, NOTICE reference present for MIT/Apache-2.0, CC0-only `coreEligible: true` records). Assert workflow upload guardrail in `.github/workflows/*.yml`: artifact cap check invoked and `retention-days: 3` present.
- **`NSTY-702.2` Lane 2 iNaturalist S3 CC0 photo harvester:** Build-time harvester reads a pinned iNaturalist open-data S3 inventory/manifest, accepts only `license_code=cc0` photos ≥ 512 px, rejects BY-NC/BY-SA/all-rights-reserved/mature/incomplete-provenance rows, verifies dimensions + magic bytes + SHA-256, records taxon/creator/source URLs and observation metadata, shards deterministically, and writes cold masters to the Hugging Face Dataset layout without committing photos. No API credentials required for public inventory read.
- **How to Test:** Mocked S3 inventory fixture with mixed licences asserts only CC0 rows are accepted, every rejected row has an exact reason code and count, accepted rows include taxon/creator/licence URL/SHA-256/dimensions; non-image or truncated bytes fail magic-byte validation; duplicate content counted/skipped; quota/shard-boundary test stops cleanly with deterministic manifest and does not write a `complete` marker until the shard manifest is finalized; test asserts zero image binaries in git and artifact budget < 500 MB.

##### `NSTY-703` Lane 3 harvester (Wikimedia / Openverse / Met / Smithsonian / Cleveland CSV)

- **`NSTY-703.1` Wikimedia Commons CC0 + Openverse CC0/PDM shard harvester:** Extend the existing link harvester into a build-time shard harvester with record/replay fixtures; ingest only CC0/PDM into core-eligible records (CC BY-SA quarantined with `SOURCE_SHAREALIKE_FORBIDDEN_IN_CORE`; attribution licences only in attributed candidate packs), strip tracking params, dedupe by canonical URL + content hash, preserve provenance in schema v2, emit deterministic shard manifests with shard `RUN_ID`.
- **How to Test:** Recorded Wikimedia/Openverse fixture replay: assert existing 10,000-link mode still resolves exact counts API-free, shard harvest yields exact expected accepted/rejected counts, CC BY-SA row is quarantined with exact code, all accepted records pass `lint:art-sources`, manifest order/hash identical across two runs, and a partial page failure leaves no `complete` marker.
- **`NSTY-703.2` Met / Smithsonian / Cleveland Museum CSV importers:** Streaming CSV importers for the three open-access dumps: accept only public-domain/CC0 rows with object URL, image URL, title, creator and licence; reject restricted/CC BY-SA/missing-provenance rows; stream large CSVs in bounded memory chunks; dedupe against Wikimedia/Openverse keys by content hash and canonical source id; map CSV fields into the schema v2 provenance record and emit cold-master manifests.
- **How to Test:** Fixture CSV per museum containing public-domain/CC0, restricted, CC BY-SA and missing-creator rows asserts only permitted rows are emitted with exact title/creator/source/licence/object URL and rejected rows carry exact codes; synthetic 100,000-row CSV processed through chunked/streaming reader without loading the full file (assert peak fixture reader chunk size and bounded process output); deterministic shard manifest + cross-source dedupe test; unit test suite performs zero network calls.

#### Epic B — Inverted artwork processing & auto-rigging

##### `NSTY-704` SAM 3 part clubbing, LaMa occlusion inpainting & 5 px pivot collar

- **`NSTY-704.1` SAM 3 part clubbing build job:** Implement build-machine segmentation wrapper (pinned SAM 3 model/weights hash + licence record, never imported by app bundle) that produces masks and clubs them into semantic part groups (torso/hull, head, limbs, wings, wheels, attachments) using IoU/overlap, adjacency, containment and area rules with deterministic tie-breaks; cap candidate groups (≤ 8/object target) and emit `part-mask-manifest.json` + contact sheet; stub/CPU fixture mode for tests.
- **How to Test:** Fixture images (cat, auto rickshaw, balloon/anvil) with stubbed deterministic masks assert exact part-club labels/order, parent links, bbox/area/confidence fields, ≤ 8 groups cap, manifest hash identical across two runs, and `RUN_ID` present; static/bundle test asserts SAM 3/model imports are absent from `src/`, `dist/`, `tools/art-trace/svg-post.mjs` browser paths and `check:bundle-budget`; low-confidence fixture falls back to a single whole-object mask with warning code.
- **`NSTY-704.2` LaMa occlusion inpainting + 5 px pivot collar:** Implement build-machine LaMa inpainting for occluder masks (pinned weights/hash/licence, deterministic seed) and a deterministic **5 px pivot collar** around every joint/overlap anchor at the 64×64 working scale; record `inpaintMaskSha256`, `collarPx: 5`, and collar mask validation inside part bounds; reject remaining transparent holes with `INPAINT_HOLE_REMAINING`.
- **How to Test:** Fixture masks with synthetic occlusion assert alpha has no transparent hole inside the part silhouette after inpaint (pixel coverage check), collar thickness measured 5 px ± 1 px at all socket anchors, collar stays inside part bounds, `inpaintMaskSha256` recorded; CPU test uses fixture/stub inpaint; static check confirms GPU model files/weights not in package, browser bundle, or git; repeat run produces identical mask hash.

##### `NSTY-705` 24-token style-lock & tiered vectorizer

- **`NSTY-705.1` 24-token style-lock before vectorization:** Implement palette-aware quantization of source rasters to the existing 24 semantic tokens + ink `#1b1b1b`, preserve alpha, enforce 3 px world-space stroke, round caps/joins, flat 2-tone rule, forbid gradients/filters/rasters; emit style-lock report (token histogram, off-palette count) and reject > 0 off-palette or style violations before vectorization; assert stage order in pipeline log (`segment → inpaint → styleLock → vectorize`).
- **How to Test:** Golden fixture cards assert every emitted hex is in the 24-token palette or `#1b1b1b`, stroke widths are normalized to 3 px, zero gradient/filter nodes survive, quantization output hash is identical across two CPU runs, and a gradient/blur/raster fixture fails with exact `STYLE_LOCK_VIOLATION` code; pipeline stage-log test verifies style-lock runs before vectorize; a known source colour histogram asserts expected token mapping.
- **`NSTY-705.2` Tiered vectorizer — VTracer CPU default + quantized Unlimited-SVG RegionTrace for hero parts:** Implement deterministic VTracer CPU default producing valid 64×64 sanitized SVGs ≤ 16 KB; route only flagged complex hero parts (silhouette/path-complexity score + explicit hero list, cap ≤ 2% of parts and ≤ 20 hero parts/run) to quantized Unlimited-SVG RegionTrace on region-cropped, palette-quantized inputs on a CUDA build machine; reuse existing sanitizer/validator/provenance/candidate-part contract; fallback to VTracer with warning when GPU/model unavailable; no model weights/browser imports.
- **How to Test:** Unit tests route standard fixtures to VTracer and a hero fixture to mocked RegionTrace; both outputs pass sanitize/64×64 bounds/palette/budget validation (≤ 16 KB) and carry provenance + `traceModel`/region bbox; mock GPU failure falls back to VTracer and records warning; hero-ratio cap test fails batch > 2% or > 20 hero parts; two VTracer runs produce identical SVG hash; bundle/static test asserts zero Unlimited-SVG/model imports in browser bundle and no weights in repo; contact-sheet candidate output count matches accepted parts.

##### `NSTY-706` Zero-shot auto-rigging, 8 motion archetypes, Geodesic MLS & 4 universal sockets

- **`NSTY-706.1` Zero-shot auto-rigging models & 8 universal motion archetypes:** Implement build-machine zero-shot rig inference: SuperAnimal-Quadruped and SuperAnimal-Bird keypoint backbones (pinned weights hash/licence, CPU stub for tests), wheel circle-fit (contour least-squares/RANSAC → center/radius/axle anchor), and overlap-centroid hinge (overlap mask centroid + principal axis → revolute hinge); classify every object into exactly 8 archetypes (`rigid_impact`, `wheeled_roll`, `biped_step`, `quadruped_stride`, `winged_flap`, `swimmer_undulate`, `buoyant_drift`, `chain_swing`); emit `rig.json` with `anchors`, `sockets`, `archetype`, `keypointSource`, `confidence`, `RUN_ID`; fallback to `rigid_impact`.
- **How to Test:** Fixture cat → quadruped anchors, bird/duck → bird keypoints/biped or winged, synthetic auto-rickshaw wheels → circle-fit center within 1 px and radius ± 1 px, synthetic overlapping hinge → axis within 5° of expected, all outputs contain one of the 8 archetype names and deterministic JSON hash across runs; no-keypoint fixture falls back to `rigid_impact`; static/bundle tests assert SuperAnimal/model imports absent from browser bundle and weights not committed; assert wheel-fit rejects degenerate/elliptical fixtures with exact code.
- **`NSTY-706.2` Geodesic MLS organic deformation + 4 universal attachment sockets:** Implement Geodesic MLS deformation on part silhouette/contour geodesic distance (no ARAP 2D warping; no `arap` module/code path anywhere), with pinned sockets moving 0 px, bounded edge stretch, deterministic per-archetype pose bake; define exactly four universal sockets (`socket_rider`, `socket_mount`, `socket_grip`, `socket_weld`) in part/candidate/rig schema with finite in-bounds validation and a legacy adapter for existing sockets (`socket_wheel_front/rear` → wheel metadata + `socket_mount`, `socket_flame`/`socket_top`/`socket_base` → mapped universal equivalents).
- **How to Test:** Deformation unit tests assert pinned socket vertices have 0 px displacement, deformation finite with bounded edge stretch and deterministic pose hash; static grep/test confirms no ARAP implementation and Geodesic MLS module is used; socket validator rejects unknown socket names and accepts only the 4 universal names (plus adapter metadata); fixture rigs attach wheel/bird/quadruped anchors to expected sockets; all existing repo packs still pass `lint:packs` through the legacy adapter; snapshot test confirms legacy physics/replay golden hashes byte-identical.

#### Epic C — Lexicon scale & 10 Hz tag-driven reactions

##### `NSTY-707` Open English WordNet 25,000 nouns / 10,000 adjectives + Wikidata 3-tier resolution pyramid

- **`NSTY-707.1` WordNet ingestion to exact corpus targets:** Build-time ingestion of pinned Open English WordNet (`CC BY 4.0`) that dedupes/filters via denylist and stop rules to **25,000 nouns** and **10,000 adjectives**, retaining lemma/synset/POS/definitions/relations and emitting compact chunks + attribution/licence manifest; record exact counts and gzip byte size; no runtime network.
- **How to Test:** Full build/index manifest asserts `nounCount === 25000`, `adjectiveCount === 10000`, zero denylist hits, `license === "CC BY 4.0"` + attribution file present and linked; deterministic index hash across two runs; unit lookup benchmark averages `< 0.2 ms` per lookup on the 35k-entry index; malformed fixture WordNet record rejected with exact code; static test asserts no runtime WordNet API usage.
- **`NSTY-707.2` Wikidata CC0 enrichment + 3-tier resolution pyramid:** Ingest pinned Wikidata subset (labels, aliases, `P31`/`P279`, CC0 notice) into compact chunks; implement Tier 1 exact/alias/typo (pack precedence `Active Country > Active Continent > Core`), Tier 2 WordNet synset/hypernym + Wikidata class → closed rig/traits/motion-archetype mapping with provenance (`wordnet:<synset>`, `wikidata:<qid>`), Tier 3 deterministic compound/procedural fallback; lazy-load chunks from Pages/R2; no runtime AI.
- **How to Test:** Table-driven suite ≥ 100 cases covers exact word, alias, native script, Levenshtein ≤ 1 typo, hypernym noun (`roller coaster` → wheeled archetype), adjective conflicts (`giant tiny` → `tiny`, `fireproof flammable` → `flammable`), Tier-2 WordNet/Wikidata provenance, and Tier-3 unknown fallback determinism; assert tier id recorded per parse; benchmark lookup budget and index gz budget met; Playwright mocked slow-3G test lazy-fetches an off-region index chunk and resolves the word; static check confirms zero external calls at boot and attribution notices include CC BY 4.0 + CC0.

##### `NSTY-708` 9-verb tag-driven 10 Hz AI reaction matrix

- **`NSTY-708.1` Closed tag taxonomy & 9-verb matrix:** Define the tag taxonomy (`burning`, `flammable`, `liquid`, `cold`, `magnetic`, `metallic`, `edible`, `threat`, `tool`, `container`, `shelter`, `fragile`, `explosive`, `climbable`, `bridgeable`, `creature`, …) and the exact 9 verbs (`flee`, `seek`, `follow`, `carry`, `push`, `ignite`, `extinguish`, `climb`, `build`) with a deterministic priority/utility reaction matrix keyed only by tags/traits, not noun-ID branches; schedule evaluation at **10 Hz** (every 6th 60 Hz tick) with deterministic tie-breaks and a new opt-in rules version (`rules-3`) so rules-1/2 golden tapes stay unchanged.
- **How to Test:** Golden matrix unit test (9 verbs × tag columns) asserts every action/priority cell matches the documented table and unknown tags are neutral; static grep/test asserts zero noun-specific string branches in the AI module; mixed-scene deterministic tape (fire, water, ladder, plank, creature, bridge gap) asserts 10 Hz cadence exactly every 6 ticks and identical `stepHash` across repeated runs; rules-1 and rules-2 golden tapes remain byte-identical when rules-3 is off.
- **`NSTY-708.2` Reaction integration, bounds & replay gate:** Wire the 9-verb matrix into the existing 10 Hz staggered AI scheduler (spatial hash, bounded candidates, deterministic seeded `sim_rng` separate from `fx_rng`) so `flee`, `seek`, `follow`, `carry`, `push`, `ignite`, `extinguish`, `climb` and `build` produce observable outcomes, using tags from lexicon/WordNet resolution and candidate rigs/sockets.
- **How to Test:** Deterministic situation tapes: creature flees adjacent fire within 20 ticks, seeks edible within 60 ticks, carries item into target zone, water-bearing entity extinguishes fire, plank/stone entity satisfies `bridge_span_connected`; 30 active creatures stay `< 0.3 ms/tick` in release WASM; rules-3 fixtures match across Ubuntu/Windows; NaN quarantine and event queue unchanged; static test confirms no runtime/network AI dependency and no wall-clock/RNG calls.

#### Epic D — $0/month infrastructure & zero-cost guardrails

##### `NSTY-709` Zero-cost GitHub Actions & Kaggle GPU runner guardrails

- **`NSTY-709.1` GitHub Actions public-lane guardrails:** Enforce public repo 4-vCPU runners only (`ubuntu-latest`, no `self-hosted`/paid labels/GPU cloud), workflow `concurrency` + tight `timeout-minutes`, **500 MB artifact cap** enforced by `tools/check-artifact-budget.mjs` before upload, and **`retention-days: 3` on every `actions/upload-artifact`** step; reports/contact sheets only in artifacts, cold masters go to Hugging Face Dataset.
- **How to Test:** Workflow-lint test parses every `.github/workflows/*.yml`: asserts no paid/self-hosted runner labels, every `upload-artifact` has `retention-days: 3`, and each art-scale job calls `check-artifact-budget`; unit tests feed a > 500 MB fixture to the budget checker (fails exact code) and small fixture (passes); CI job timeout/concurrency assertions; test confirms workflow artifacts never include photo/SVG/model master trees.
- **`NSTY-709.2` Kaggle GPU T4 x2 shard runner with strict `complete` + `RUN_ID`:** Implement shard invocation wrapper for Kaggle free T4 x2 (~30 h/week quota): `RUN_ID = sha256(git_commit + pipeline_version + shard_id + pinned_source_revision)`, pinned HF Dataset input revision, quota ledger stopping before ~30 h/week, outputs uploaded per shard; atomic `complete` marker containing `status: "complete"`, `runId`, counts and checksums written last; resume rejects missing/partial/mismatched `complete`/`RUN_ID` and re-runs shard; no credentials or model weights in notebook/repo.
- **How to Test:** State-machine fixture tests: normal run writes outputs + `complete` + matching `RUN_ID`; killed/timeout/partial run without `complete` rejected on resume; wrong `RUN_ID` and checksum mismatch rejected with exact codes; quota-ledger fixture triggers stop before 30 h/week and logs usage; static test asserts notebook contains no long-lived API tokens/secrets and no model files are tracked in git or browser bundle; mock end-to-end shard round-trip preserves exact manifest and only finalizes after validation.

##### `NSTY-710` Hugging Face cold master storage & GitHub Pages → Cloudflare R2 lazy atlases

- **`NSTY-710.1` Hugging Face public Dataset cold master layout & sync:** Define and implement the public dataset layout (`sources/<lane>/<run_id>/...`, `indexes/...`, `licenses/...`, `manifests/<run_id>.json`), content-addressed SHA-256, dataset card generated with all source licences/attributions (CC BY 4.0 WordNet, CC0 Wikidata, lane source notices), pinned revision reads, chunked upload/download `RUN_ID` + `complete` checks, dedupe/GC, public-read no-secret access, cold storage only.
- **How to Test:** Dry-run sync fixture round-trips layout and verifies SHA-256 equality; dataset card snapshot contains required licence/attribution sections and source policy version; pinned revision mismatch fails exact code; secret scanner finds no tokens/credentials in dataset metadata; incomplete shard without `complete` never indexed; test verifies public read requires no write token and no binaries are committed to git.
- **`NSTY-710.2` GitHub Pages → Cloudflare R2 free-tier lazy atlas delivery:** Pages serves app shell + compact routing index; R2 public read-only bucket serves per-pack lazy atlas/lexicon chunks with content-hash filenames and immutable cache headers; runtime fetches only active pack atlas; graceful fallback to guest/procedural path when R2 blocked; `check:r2-budget` enforces free-tier guardrails (**≤ 8 GB projected storage**, **≤ 800k Class A ops/mo**, **≤ 8M Class B ops/mo** against 10 GB/1M/10M free limits) and no R2 credentials in client bundle.
- **How to Test:** Build budget fixtures over 8 GB / 800k / 8M fail exact codes and release fixture passes; Playwright tests assert Pages shell boots `< 450 KB` gz, lazy requests use hashed R2 URLs + immutable `Cache-Control`, active-pack fetch works on mocked slow 3G, and blocking R2 falls back with zero console errors; static check finds no R2 write credentials in `index.html`/`src/`/`dist/`; verify atlas manifest URLs include SHA-256 and index points only to complete shards.

#### Epic E — Scale QA, human review & v2.0 rollout gate

##### `NSTY-711` Automated QA, human approval queue & candidate-to-pack handoff

- **`NSTY-711.1` Scale contact-sheet QA + approval queue:** Extend contact-sheet QA for harvested batches showing source thumbnail, segmentation/part overlay, style-locked/vectorized result at 0.5×/1×/2×, rig anchors/sockets/deformation pose strip, and provenance/licence badge; deterministic review manifest requires explicit human approval before promotion; fail with exact codes on detached wheel, bad collar, off-palette, invalid socket, > 16 KB, CC BY-SA/AI/procedural source, missing provenance.
- **How to Test:** Fixture batch with good candidate + 5 known-broken candidates asserts every broken one fails with exact expected code and annotated contact sheet, good candidate passes but stays unapproved until approval flag set; assert unapproved candidates never enter `packs/` or the R2 index; review manifest deterministic and includes source/licence/provenance fields; Playwright/static check ensures contact-sheet output contains source, 0.5×/1×/2× and pose strip.
- **`NSTY-711.2` Candidate → pack compiler handoff with colliders/atlas/index:** Promotion pipeline consumes approved candidate part JSON + rig/sockets and emits pack schema v1 objects, 64×64 parts, convex colliders (`3–8` verts/piece, ≤ 4 pieces), manifest entries, pack JSON and atlas chunk hashes/index entries for R2; enforce gzip/budget measurement and produce a rollback manifest.
- **How to Test:** End-to-end fixture approves a small object + hero part, runs promotion: `lint:packs` exits 0, geometry suite passes hull convexity/vertex/area constraints, generated pack parts are CC0-1.0 or attributed per policy, atlas/index hashes match simulated R2 upload manifest, boot/index gz budget measured and reported; rollback fixture removes canary pack and restores previous manifest hash exactly.

##### `NSTY-712` v2.0 end-to-end scale rehearsal, feature flags & release gate

- **`NSTY-712.1` Free-stack dry-run rehearsal & measured report:** Execute a small end-to-end rehearsal (3-lane harvest sample → SAM 3/LaMa/style-lock/tiered vectorizer/auto-rig/QA → approved 25-object rehearsal pack; WordNet 25k/Wikidata 10k index build; 9-verb rules-3 tape) using the $0 stack, record `RUN_ID`, git SHA, wall-clock/quota/artifact sizes, corpus counts, contact sheets and provenance; commit only the report/manifest (no masters/weights).
- **How to Test:** Rehearsal report JSON asserts all gates: Actions artifacts ≤ 500 MB and `retention-days: 3`, Kaggle ledger ≤ 30 h/week, HF dataset layout valid with `complete` + matching `RUN_ID`, R2 projected usage under 8 GB/800k/8M, boot gz `< 450 KB`, exact 25,000 nouns / 10,000 adjectives, all rehearsal parts pass `lint:packs` + contact-sheet/socket/archetype validation, rules-1/2 golden hashes unchanged, rules-3 rehearsal hash deterministic; static check confirms no model weights/large rasters committed.
- **`NSTY-712.2` Feature flags, fallback kill switches & no-cost/claims gate:** Add opt-in flags (`artScale`, `lexiconScale`, `aiVerbs10hz`) default off; canary one pack with guest/procedural fallback and R2/CDN kill switch; `check:zero-cost-budget` fails CI if projected usage exceeds free-tier thresholds; docs/README link the architecture doc and contain no unmeasured v2.0 claims.
- **How to Test:** Playwright tests with flags off assert legacy behavior and replay hashes unchanged; flags on load lazy atlas + resolve Tier-1/2/3 words and run rules-3 AI; kill R2/flag toggle falls back with zero console errors; budget checker fails over-limit fixture and passes release manifest; link/claims test verifies `README.md`, `docs/architecture.md` and `docs/ROADMAP.md` link `docs/ARTWORK-AND-SCALE-PIPELINE.md` and no banned unmeasured claims appear; one-command rollback restores previous pack/index manifest hash.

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
