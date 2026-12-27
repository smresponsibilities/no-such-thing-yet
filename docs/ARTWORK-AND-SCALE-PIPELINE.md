# Artwork & Scale Pipeline — Architecture and Planning (v2.0)

Status: **planning / architecture target**, not an implemented claim. This document is the reference for the v2.0 roadmap (`NSTY-701`–`NSTY-712` in [ROADMAP.md](ROADMAP.md)). Every capability below stays **build-machine / offline only**; the shipped browser bundle stays zero-AI, deterministic, and never contains model weights or generated source art. Numbers are targets until a measured gate passes. Free-tier limits were checked 2026-12-27 and must be re-verified before enforcement.

Related docs: [ART_STYLE.md](ART_STYLE.md) (24-token semantic palette, 64×64 parts, 3 px world-space ink), [UNLIMITED_SVG.md](UNLIMITED_SVG.md) (existing build-time Unlimited-SVG importer), [ROADMAP.md](ROADMAP.md), [architecture.md](architecture.md).

---

## 1. Strict source-art policy

All artwork entering the pipeline must be traceable to a real, licence-compatible source. "Real" means a photograph, an artist illustration, or an open vector source with an explicit licence — never synthetic filler.

### Allowed sources

| Source class | Allowed licences | Required evidence | Promotion rule |
| --- | --- | --- | --- |
| Real photographs (animals, objects, places, museum objects) | **CC0-1.0** or **PDM-1.0** (public domain) | Source URL, original file URL, creator/author, licence URL, SHA-256, capture/download date | May enter core packs when CC0/PDM |
| Real artist illustrations | **CC0-1.0** (or explicit compatible attribution licence after licence review) | Artist/creator, source URL, licence URL, SHA-256, human review sign-off | Core packs remain CC0-1.0 only; attribution-required work stays in an attributed candidate pack |
| Open vector dumps | **MIT**, **Apache-2.0**, **CC0-1.0** | Upstream project + pinned release/tag/commit, original file path, copyright notice + licence text (NOTICE for Apache-2.0), SHA-256 | CC0 vectors may enter core; MIT/Apache-2.0 derivatives keep their notice/licence and are not relabelled CC0 |

### Explicit rejections

| Rejected input | Why | Gate behaviour |
| --- | --- | --- |
| Procedural source rasters such as `scribble_objects.py` output | Not a real source asset; generated shapes do not satisfy the source-art policy and bypass real-art provenance | Reject at manifest intake with `SOURCE_PROCEDURAL_RASTER`; never trace, style-lock, or promote |
| AI-generated source art (DALL·E, Midjourney, Stable Diffusion, model outputs, synthetic renders used as source art) | Unclear copyright/provenance, not a real photograph/illustration, and violates the project's original-or-licensed-art rule | Reject with `SOURCE_AI_GENERATED` when provenance/generator metadata or attestation says so; human attestation is mandatory for every source |
| `CC BY-SA` datasets in core packs | Share-alike terms conflict with the core packs' CC0-1.0 asset licence | Quarantine with `SOURCE_SHAREALIKE_FORBIDDEN_IN_CORE`; never auto-promoted into `packs/core` or any core atlas |
| `CC-BY-NC-*`, `CC-BY-ND-*`, unknown/proprietary licences | Non-commercial / no-derivatives / unclear redistribution terms | Reject with `SOURCE_LICENCE_FORBIDDEN` |
| Trademarked characters, brands, logos, franchise likenesses | Project denylist and IP policy | Reject with `SOURCE_DENYLIST` / existing `TRADEMARK_DENYLIST` |
| Missing source URL, creator, licence URL, or SHA-256 | Unverifiable provenance | Reject with `SOURCE_PROVENANCE_INCOMPLETE` |

### Required provenance manifest (schema v2)

Every harvested asset — and every candidate part derived from it — carries:

```json
{
  "schemaVersion": 2,
  "id": "lane1::fluent::emoji::cat",
  "sourcePolicyVersion": "2.0",
  "lane": "lane1_open_vectors",
  "source": "fluent-ui-emoji",
  "sourceUrl": "https://github.com/microsoft/fluentui-emoji/blob/<pinned>/...",
  "originalFileUrl": "https://raw.githubusercontent.com/.../cat.svg",
  "title": "Cat",
  "creator": "Microsoft",
  "license": "MIT",
  "licenseUrl": "https://github.com/microsoft/fluentui-emoji/blob/<pinned>/LICENSE",
  "notice": "NOTICE/upstream licence text reference",
  "sha256": "<sha256 of source bytes>",
  "width": 512,
  "height": 512,
  "format": "svg",
  "provenanceKind": "external",
  "generator": "none",
  "shareAlike": false,
  "redistributionAllowed": true,
  "coreEligible": false,
  "attribution": "\"...\" by Microsoft — MIT",
  "runId": "<sha256(commit + pipeline + shard + source revision)>",
  "humanApproved": false
}
```

The existing `tools/art-trace/license-policy.mjs` rules stay in force (public HTTPS URLs, licence URL match, creator/title, SHA-256, default CC0/PDM policy). v2.0 adds the source-art policy classifier and `lint:art-sources` gate: **core packs accept only `license === "CC0-1.0"`**, `shareAlike === false`, `generator === "none"`, and a complete provenance record. MIT/Apache-2.0 vector derivatives remain valid in attributed candidate packs with their notice retained.

---

## 2. 3-Lane Automated Harvester

All harvesting runs in build jobs, writes sharded manifests with `RUN_ID`, and uploads only metadata/pointers to cold storage; no harvested raster or model weight is committed to git or shipped to the browser.

| Lane | Sources | Licence policy | Ingestion mechanics | Output |
| --- | --- | --- | --- | --- |
| **Lane 1 — Open vectors** | Fluent UI Emoji (MIT), Noto Emoji (Apache-2.0), OpenClipart (CC0) | MIT / Apache-2.0 / CC0 only; capture NOTICE | Pin upstream release/tag/commit; enumerate SVG files; sanitize with the existing SVG sanitizer; normalize viewBox; dedupe by canonical SVG hash + silhouette hash; record upstream path and notice | Sanitized SVG masters, lane manifest, licence/NOTICE bundle |
| **Lane 2 — Real CC0 photos (iNaturalist)** | iNaturalist open-data S3 inventory | **CC0 only** (`license_code=cc0`); reject BY-NC, BY-SA, all-rights-reserved | Read pinned S3 inventory/manifest; filter photos ≥ 512 px, non-mature, no people where metadata allows; retain observation/taxon metadata; download originals only in build jobs; verify magic bytes + SHA-256 | Original photo masters, taxon/attribution metadata, shard manifests |
| **Lane 3 — Commons, Openverse & museums** | Wikimedia Commons CC0, Openverse CC0/PDM, The Met Open Access CSV, Smithsonian Open Access CSV, Cleveland Museum Open Access CSV | **CC0 / PDM only** for core; attribution licences never enter core; CC BY-SA quarantined | Wikimedia/Openverse API pages; museum CSV streaming importers (`is_public_domain`/CC0 rows only); map CSV columns to the provenance record; dedupe across sources by image SHA-256 and canonical source keys | Source masters, CSV row provenance, shard manifests |

### Lane contracts

1. **Deterministic shards:** shard id = `sha256(pipelineVersion + source + pinnedRevision + shardKey)`; output sort order is stable; manifest includes input revision, counts, skip reasons, and `RUN_ID`.
2. **Licence first:** a file is downloaded only after its licence metadata passes the source-art policy; rejected records are logged with exact error codes, never silently dropped.
3. **No secrets in notebooks or client code:** public reads need no token; write/upload tokens live only in GitHub Actions secrets; Kaggle notebooks receive no long-lived credentials.
4. **Quarantine:** CC BY-SA, AI-generated, procedural (`scribble_objects.py`), restricted or incomplete-provenance items go to a quarantine manifest — never to a core pack, never to a public cold-store prefix.
5. **Artifact discipline:** GitHub Actions jobs upload only small reports/contact sheets (< 500 MB) with `retention-days: 3`; photo/vector masters go directly to the Hugging Face public Dataset in chunks.

---

## 3. Inverted processing order

Traditional pipelines vectorize first and rig after, which bakes occlusion holes, stray colours and wrong silhouettes into editable paths. v2.0 deliberately **inverts** the order: fix the raster/part semantics first, lock style before vectorization, vectorize last from a corrected source, then rig and deform only valid vector parts.

```
source master
  ├─ 1. SAM 3 part clubbing (segmentation → semantic part masks)
  ├─ 2. LaMa occlusion inpainting + 5 px pivot collar
  ├─ 3. 24-token style-lock (palette quantize, 3 px ink, 2-tone flat)
  ├─ 4. Tiered vectorizer: VTracer CPU default → quantized Unlimited-SVG RegionTrace (hero only)
  └─ 5. Zero-shot auto-rigging + 6. Geodesic MLS deformation + 4 universal sockets
        → candidate part JSON + contact sheet + human approval
```

### Stage 1 — SAM 3 part clubbing

- Run a pinned **SAM 3** (Segment Anything) model on the build machine (Kaggle GPU or CPU fixture stub). Record model name, weight hash, licence verification, and `RUN_ID`.
- Generate masks, then **club** masks into semantic part groups: torso/hull, head, limbs, wings, wheels, attachments/props. Clubbing uses mask IoU/overlap, spatial adjacency, containment, and relative area rules with deterministic tie-breaks.
- Limits: capped part count per object (target ≤ 8 candidate groups per object; configurable), each group has `mask`, `bbox`, `parent`, `area`, `confidence`, `sourceHash`.
- Failure: segmentation confidence below threshold falls back to whole-object mask; no model output is accepted without the sanitizer and a reviewable preview.

### Stage 2 — LaMa occlusion inpainting + 5 px pivot collar

- When a part is occluded by another part (overlap masks, limbs behind body, wheels behind cart), remove the occluder mask and inpaint the hidden region with pinned **LaMa** (build-machine GPU; deterministic seed, recorded model hash/licence).
- **5 px pivot collar:** around every joint/hinge/overlap anchor, expand the part mask by exactly **5 px ± 1 px** (at 64×64 working scale after resize) so rotation/deformation never exposes a transparent seam or hole. Collar mask is recorded and validated inside part bounds.
- Record `inpaintMaskSha256`, `collarPx: 5`, and the inpainted source hash; fail with `INPAINT_HOLE_REMAINING` if transparent pixels remain inside the part silhouette after compositing.

### Stage 3 — 24-token style-lock

- Before any vectorization, quantize the source to the existing **24 semantic palette tokens** in `docs/ART_STYLE.md` plus ink `#1b1b1b`; preserve alpha; no gradients, blurs, filters or raster embeds.
- Enforce the art spec: **3 px world-space ink stroke**, round caps/joins, flat 2-tone shading, 64×64 tile orientation. Output a style-lock report with token histogram and off-palette count; reject > 0 off-palette colours after snapping or any non-palette colour format.
- The existing sanitizer (`tools/pack-compiler.mjs::sanitizeSvg`) remains the final enforcement layer; style-lock happens **before** vectorization so vectorizers never see off-palette or gradient input.

### Stage 4 — Tiered vectorizer

| Tier | Engine | Where | When used | Contract |
| --- | --- | --- | --- | --- |
| Default | **VTracer** (CPU) | GitHub Actions/public runner or build Linux CPU | All standard parts and fallback | Deterministic config (fixed colour precision, path mode, speckle/smoothness, 64×64 viewBox), output sanitized and validated ≤ 16 KB, candidate JSON + contact sheet |
| Hero only | **Quantized Unlimited-SVG RegionTrace** (GPU, MIT) | Kaggle T4 x2 or self-hosted CUDA build machine only | Complex hero parts flagged by silhouette/path-complexity score, capped at ≤ 2% of parts per batch and ≤ 20 hero parts per run | Region-crop + palette-quantized input, trace on a cropped region, sanitize/normalize/validate; record `traceModel`, model hash, region bbox; fallback to VTracer if GPU/model unavailable; model never enters browser bundle |

Both tiers reuse the existing candidate-part contract (`tools/art-trace/svg-post.mjs` validation: bounds, palette, unsafe nodes, 64×64, 16 KB budget, provenance) and emit `verification.json` + `contact-sheet.html` for human review.

### Stage 5 — Zero-shot auto-rigging across 8 universal motion archetypes

No hand-labelled rigs for every new noun. Build-time zero-shot models infer anchors/poses, then map every object to one of **8 universal motion archetypes**:

| # | Archetype | Behaviour | Rig mapping / source |
| --- | --- | --- | --- |
| 1 | `rigid_impact` | Fall, lean, landing squash, rest | Existing rigid body; default fallback |
| 2 | `wheeled_roll` | Wheel spin tracks axle, suspension bob | **Wheel circle-fit** (contour least-squares/RANSAC → center/radius); `wheeled_2` / `wheeled_4` |
| 3 | `biped_step` | Alternating legs, stride, waddle | **SuperAnimal-Bird** leg keypoints + biped template |
| 4 | `quadruped_stride` | Four-leg stride, tail/head lag | **SuperAnimal-Quadruped** keypoints |
| 5 | `winged_flap` | Wing flap, glide, lift | **SuperAnimal-Bird** keypoints + **overlap-centroid hinge** |
| 6 | `swimmer_undulate` | Body wave, tail lag, buoyant swim | Geodesic MLS spine/contour anchors |
| 7 | `buoyant_drift` | Rise/drift, rotation, no permanent vertical loop | Existing balloon/kite/boat lift channels |
| 8 | `chain_swing` | Bend along linked segments, break at threshold | `rope_chain` + **overlap-centroid hinge** + MLS |

- **SuperAnimal-Quadruped** and **SuperAnimal-Bird** (DeepLabCut SuperAnimal keypoint models) run only on the build machine; pin weight checksums, verify model-weight licences before automation, and never embed weights in the app.
- **Wheel circle-fit:** fit circles to wheel-like closed contours; reject ellipses beyond tolerance; output center, radius, and axle anchor within 1 px on synthetic fixtures.
- **Overlap-centroid hinge:** for overlapping articulated parts, compute the overlap mask centroid + principal axis → hinge anchor/orientation; reject low-area overlaps and fall back to socket_mount.
- Every rig output includes `archetype`, `anchors[]`, `sockets[]`, `keypointSource`, `confidence`, `RUN_ID`; deterministic fallback picks `rigid_impact`.

### Stage 6 — Geodesic MLS organic deformation + 4 universal sockets

**Geodesic MLS** (moving least squares using geodesic distances along the part silhouette/contour graph) drives smooth organic bending for limbs, tails, wings, flags, cloth and ropes:

- Geodesic distance is computed on the part silhouette graph (visibility/constrained triangulation), not screen-space Euclidean distance, so opposite sides of a thin limb do not cross-influence.
- Pinned sockets have zero displacement; max edge stretch and anchor drift are bounded; all poses are deterministic and hashable.
- **Explicitly rejected: ARAP 2D warping** (as-rigid-as-possible). Reason: ARAP needs a mesh/topology and rigid anchor constraints that over-constrain thin limbs and overlapping vector parts, produces shear/pinching and non-local artefacts around hinges, and is fragile when sockets are inferred zero-shot. No ARAP module is added to production or build tools; a static test enforces that rejection.

**4 universal attachment sockets** replace the growing ad-hoc socket list; legacy sockets remain readable through a build-time adapter:

| Universal socket | Semantics | Legacy mapping (adapter) |
| --- | --- | --- |
| `socket_rider` | Top/back mount where a rider, head, seat or cargo sits | `socket_rider` unchanged; `socket_top` where category is rider-seat |
| `socket_mount` | Structural attachment to body/hull/roof/flame/axle | `socket_wheel_front` / `socket_wheel_rear` (plus wheel hinge metadata), `socket_flame`, `socket_base`/`socket_top` when structural |
| `socket_grip` | Hand/tool/handle grip point for carrying, pulling, wielding | `socket_grip` unchanged |
| `socket_weld` | Rigid weld/contact point joining two parts without rotation | `socket_base`, `socket_top`, `socket_wheel_*` weld fallback when no wheel hinge is inferred |

Every candidate part and rig JSON may define only those four names (plus adapter metadata), and all four are validated for finite coordinates inside part bounds.

---

## 4. Lexicon scale: Open English WordNet + Wikidata

### Sources and targets

| Source | Licence | Target scale | Use |
| --- | --- | --- | --- |
| **Open English WordNet** | **CC BY 4.0** (attribution + licence link required) | **25,000 nouns** and **10,000 adjectives** after filtering | Synsets, lemmas, POS, definitions, hypernyms/relations, adjective groups |
| **Wikidata** | **CC0** | Entity subset for mapped concepts/proper nouns/translations and `P31`/`P279` class links | Tier-2 ontology enrichment and aliases |
| Existing repo lexicon/packs | MIT code / CC0 data | Current core + Earth aliases | Tier-1 exact/alias priority |

Build-time only: WordNet/Wikidata dumps are pinned by release/commit, filtered through the trademark/profanity denylist, count-checked to the exact 25,000/10,000 targets (reported in the index manifest), and emitted as compact chunks with attribution metadata. No runtime WordNet/Wikidata API calls.

### 3-tier resolution pyramid

| Tier | Trigger | Mechanism | Latency / budget | Output |
| --- | --- | --- | --- | --- |
| **Tier 1 — Exact & alias** | Word matches a pack/object/alias, WordNet lemma, or Levenshtein ≤ 1 correction | Existing compressed radix trie + pack precedence (`Active Country > Active Continent > Core`) | `< 0.2 ms` target lookup; compact gz index | Canonical object/pack prompt; if no pack object, WordNet lemma + synset |
| **Tier 2 — Sense & ontology** | Known WordNet lemma without a pack object, or Wikidata entity/class | WordNet hypernym chain + Wikidata `P31`/`P279` mapped to closed vocabularies: rig, traits, 8 motion archetypes, palette family, tags | Deterministic classifier; cached index, no model | Generated candidate recipe + provenance (`wordnet:<synset>`, `wikidata:<qid>`) |
| **Tier 3 — Compositional fallback** | Unknown word/compound, no synset mapping | Compound/modifier decomposition (known root + tags) then deterministic procedural fallback object; never runtime AI/LLM | Deterministic seeded `hash(word)`; no local model | Unknown-labelled procedural object with stable seed; never claims a real asset |

Attribution: `ATTRIBUTION.md` generated by the index build carries Open English WordNet (CC BY 4.0) and Wikidata (CC0) notices; every generated resolution record retains source + licence. Boot/routing index chunks are lazy-loaded from GitHub Pages/R2, never bundled wholesale.

### 9-verb tag-driven 10 Hz AI reaction matrix

Decisions are driven by **tags/traits**, not noun-ID branches. The closed verb vocabulary has exactly **9 verbs**:

`flee`, `seek`, `follow`, `carry`, `push`, `ignite`, `extinguish`, `climb`, `build`

Closed trigger-tag columns (extended only by a schema change): `burning`, `flammable`, `liquid`, `cold`, `magnetic`, `metallic`, `edible`, `threat`, `tool`, `container`, `shelter`, `fragile`, `explosive`, `climbable`, `bridgeable`.

| Verb | Primary trigger tags | Reaction | Priority |
| --- | --- | --- | --- |
| `flee` | `burning`, `threat`, `explosive` | Move away from the tagged source within 20 ticks; self-preservation first | High |
| `seek` | `edible`, `shelter`, `liquid` (when dry), `cold`/heat comfort | Move toward nearest matching tag within 60 ticks | Medium |
| `follow` | leader/player marker, `creature` (same species) | Trail tagged entity with bounded speed | Low |
| `carry` | `edible`/`tool`/`container` + `socket_grip` | Grasp/deliver to target zone or container | Medium |
| `push` | `fragile`, `bridgeable`, `container`, wind/fan tags | Apply bounded directional impulse to tagged body | Low |
| `ignite` | `flammable` + heat/fire or `tool` spark | Ignite flammable tag if oxygen > threshold | High |
| `extinguish` | `burning` + `liquid`/`cold` | Apply extinguish/smother toward burning tag | High |
| `climb` | `climbable` (rope/ladder/tree/vine) | Climb/ascend attached surface when gap or height detected | Medium |
| `build` | `bridgeable` + `tool`/plank/stone tags | Place/carry piece into bridge span until predicate satisfied | Medium |

- Evaluated at **10 Hz** (every 6th 60 Hz tick), round-robin deterministic, with utility score = tag priority × distance falloff × need; ties resolved by deterministic entity id / seeded `sim_rng`, never wall-clock or `Math.random`.
- Bounded candidate checks per tick (no O(N²) scan; use the spatial hash); budget `< 0.3 ms/tick` for 30 active creatures.
- **Replay compatibility:** new verbs/matrix run under a new opt-in physics rules version (`rules-3` fixtures) so existing rules-1/rules-2 golden tapes and hashes stay byte-identical.

---

## 5. $0/month infrastructure stack and hard guardrails

All components are free tiers only. No paid runners, GPU rentals or object-storage plans. A build-time `check:zero-cost-budget` job enforces the guardrails and fails the PR/deploy before any free-tier limit is exceeded.

| Component | Free tier (checked 2026-12-27; re-verify) | Role | Hard guardrail | Enforcement |
| --- | --- | --- | --- | --- |
| **GitHub Actions** (public repo) | 4-vCPU Ubuntu public runners, unlimited minutes for public repos | Lint, unit tests, CPU vectorization (VTracer), manifest/shard validation, Pages deploy | Public 4-vCPU runners only; **500 MB artifact cap** per artifact; **`retention-days: 3`** on every `upload-artifact`; no large masters uploaded | Workflow lint test + `check-artifact-budget` before upload; fail if > 500 MB or retention ≠ 3 |
| **Kaggle Notebooks GPU** | NVIDIA **T4 x2**, ~**30 h/week** quota | SAM 3 segmentation, LaMa inpainting, hero Unlimited-SVG RegionTrace, SuperAnimal keypoints | Never exceed ~30 h/week; one shard per run; strict `RUN_ID` + atomic `complete` sentinel | Quota ledger; resume rejects missing/mismatched `complete`/`RUN_ID`; abort on timeout; no secrets in notebook |
| **Hugging Face public Dataset** | Free public dataset hosting | **Cold master storage**: source photos/SVGs, provenance manifests, model-independent shard indexes, licence/NOTICE bundles | Public data only; no secrets; content-addressed SHA-256; pinned revisions; dataset card lists all source licences/attributions | Sync dry-run/checksum test; no private token needed for public reads; size report |
| **GitHub Pages → Cloudflare R2 free tier** | Pages static hosting; R2 free: 10 GB-month storage, 1M Class A ops, 10M Class B ops/month, zero egress | Pages serves app shell + compact routing index; R2 serves lazy per-pack atlases via hashed immutable URLs | Storage **≤ 8 GB** projected, Class A **≤ 800k/mo**, Class B **≤ 8M/mo**; no R2 write credentials in client; graceful fallback if R2 blocked | `check:r2-budget` estimate gate + Playwright fallback test + cache-header test |

### GitHub Actions guardrails

- Every workflow uses `runs-on: ubuntu-latest` on the public repo (no `self-hosted`, no larger/paid runner labels, no macOS/Windows GPU runners for art jobs).
- Every `actions/upload-artifact` step must set `retention-days: 3`; uploads are reports/contact sheets only (< 500 MB). Large masters and shards go to Hugging Face Dataset.
- Workflows set `concurrency` and tight `timeout-minutes`; artifact budget is checked by `tools/check-artifact-budget.mjs` before upload.
- Existing `ci-pr.yml` gates stay mandatory; the v2.0 art-scale lint/test job is additive and must not exceed public-runner CPU limits.

### Kaggle GPU runner contract (`complete` + `RUN_ID`)

- `RUN_ID = sha256(git_commit + pipeline_version + shard_id + pinned_source_revision)`.
- Inputs are downloaded from a pinned Hugging Face Dataset revision; outputs are uploaded per shard.
- A shard is valid only when its output manifest is followed by an atomic **`complete`** marker containing `status: "complete"`, `runId`, row/asset counts and output checksums. A run killed at timeout/partial upload writes no `complete`; resume discards partial outputs and re-runs the shard unless `complete` and `RUN_ID` match exactly.
- Quota ledger: track run seconds against the ~30 h/week free budget; stop before the budget is consumed; log usage in the Actions report.
- Model weights (SAM 3, LaMa, SuperAnimal, Unlimited-SVG) are downloaded to ephemeral build storage only, pinned by hash, licence-checked, never committed or shipped.

### Hugging Face public Dataset layout

```
dataset/
  sources/<lane>/<run_id>/<shard>.json        # provenance records (no binaries in git)
  sources/<lane>/<run_id>/<shard>.tar.zst     # cold master assets
  indexes/wordnet-wikidata/<version>/...      # compact lexicon chunks + attribution
  licenses/                                   # CC BY 4.0 WordNet, source NOTICE bundles
  manifests/<run_id>.json                     # counts, SHA-256, RUN_ID, complete=true
  README.md                                   # dataset card with source licences/attributions
```

Consumers pin a dataset revision/commit. The public dataset is cold storage; the browser never reads the dataset directly.

### GitHub Pages → Cloudflare R2 lazy atlas delivery

- GitHub Pages serves the app shell and a tiny routing/manifest index (boot `< 450 KB` gzip target stays enforced by `check:bundle-budget`).
- Cloudflare R2 (public read-only bucket, free tier) stores per-pack lazy atlas chunks and optional lexicon shards with **content-hash filenames** and `Cache-Control: public, max-age=31536000, immutable`.
- The app fetches only the active pack's atlas chunk; missing/blocked R2 falls back to the guest scratch atlas/procedural fallback with zero console errors.
- `check:r2-budget` projects storage and Class A/B operations from the release manifest and fails if projected values exceed **8 GB / 800k / 8M** (leaving headroom under 10 GB / 1M / 10M); no client credentials are bundled.

---

## 6. Security, licence and quality gates

1. **Zero-AI runtime:** no LLM/AI SDKs, model weights, or generated source art in `index.html`, `src/`, `dist/`, or `dist-itch.zip`; build-time scripts stay under `tools/` and are not imported by the game.
2. **Source-art policy gate:** `lint:art-sources` rejects procedural rasters (`scribble_objects.py`), AI-generated art, CC BY-SA/NC/ND and incomplete provenance before any GPU spend.
3. **Existing SVG pipeline:** sanitizer strips unsafe nodes/external refs; validator enforces 64×64, 24-token palette, bounds, ≤ 16 KB, provenance; candidate parts stay `humanApproved: false` until review.
4. **Contact-sheet QA at scale:** every harvested candidate is reviewed with source, segmentation overlay, 0.5×/1×/2× renders, rig/socket/deformation strip, and licence badge; broken fixtures (detached wheel, bad collar, off-palette, forbidden provenance) fail with exact codes.
5. **Determinism:** all indexes, shard IDs, rigs and deformation poses are hash-stable; new AI rules are opt-in under a new replay rules version so existing golden tapes stay byte-identical.
6. **No unmeasured claims:** README and docs keep v2.0 labelled as architecture/planning until the rehearsal gate produces measured numbers.

---

## 7. Open decisions / truthful limits

- Model-weight licences for SAM 3, LaMa, SuperAnimal and Unlimited-SVG must be verified and recorded per pinned revision before any automated use; this document does not assert them beyond the MIT Unlimited-SVG upstream noted in `docs/UNLIMITED_SVG.md`.
- Open English WordNet is CC BY 4.0: generated attribution must accompany the lexicon index and app distribution where required; Wikidata is CC0.
- MIT/Apache-2.0 vector derivatives must keep copyright notices/licence text; they cannot be relabelled CC0. Core packs remain CC0-1.0 only.
- Museum CSV metadata quality varies; rows missing creator/title/licence are skipped and counted, not guessed.
- Free-tier quotas and terms can change; the guardrail numbers above are enforced targets checked on 2026-12-27 and must be re-verified before public rollout.
- Human review remains the bottleneck for hero art; automation produces candidates and evidence, never unreviewed core-pack art.
