# Contributing to No Such Thing Yet

Thanks for helping. This project is a small, deterministic, local-first physics sandbox.

## Runtime is strictly zero-AI

The game that ships to players (`index.html`, `src/`, `dist/`, `dist-itch.zip`) does **not** call any AI, LLM or remote generation service. Every word is resolved locally by the deterministic lexicon and the simulation runs locally in the browser. Do not add AI/LLM SDK packages to runtime dependencies or `dist/`.

## How to add pack objects

1. Copy `packs/example.json` or add an entry to `packs/core/objects.json`.
2. Use only the verified vocabulary:
   - the 120 part ids and their named anchor sockets in `parts/manifest.json`
   - the 24 semantic palette tokens in `tools/generate-parts.mjs`
   - the trait list and rig templates in `crates/sim-core/rigs.json`
3. Set `"license": "CC0-1.0"`. Assets must be original or CC0; no trademarks, franchises, brands or profanity (see `tools/denylist.json`).
4. Keep within the physics budgets: at most 5 traits, at most 4 sub-bodies/parts, positive density and scale up to 4, and no spawn/dependency cycles.
5. Run the gates:
   ```
   npm run lint:packs
   npm run qa:contact-sheet
   npm test
   ```
   `qa:contact-sheet` renders a PNG contact sheet (`artifacts/contact-sheet.png`) with collider hulls and center-of-mass crosshairs, and runs a 180-tick WASM arena test (gravity drop, fire contact, water basin) for every object.

## Build-time / offline AI drafting (optional)

`tools/draft-pack.mjs` is an optional **build-time only** helper for drafting candidate pack JSON from a strict closed vocabulary. It is not imported by the game and it never runs for players.

- It accepts only the closed part/trait/palette/rig vocabulary and rejects hallucinated part ids, trademarked or profane names, over-budget objects and invalid geometry.
- Accepted candidates are still only drafts. Before merge, every object must pass `lint:packs`, `qa:contact-sheet`, and **human visual and cultural review** (someone must look at the contact sheet and check the name, meaning and cultural fit in each target language/region).
- AI drafting does not replace human review, asset licensing checks or the deterministic tests. Do not present unreviewed drafts as finished content.

## Commit style

Make small atomic commits per phase. Keep the CI jobs green: `lint-and-packs`, `determinism (ubuntu-latest)`, `determinism (windows-latest)`, `browser-e2e`.
