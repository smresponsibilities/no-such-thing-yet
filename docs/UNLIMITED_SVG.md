# Unlimited-SVG batch art-trace pipeline

Checked 2026-12-25: [baidu/Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) is an MIT-licensed Python inference project that redraws an input raster image as editable SVG. Its README requires x86-64 Linux, an NVIDIA CUDA GPU, and the Hugging Face model `baidu/Unlimited-SVG`. It is not a browser library and is not a runtime dependency of this sandbox.

The batch pipeline is implemented on branch `art/unlimited-svg-pipeline`:

| Step | Command | Output |
| --- | --- | --- |
| 1. Build licensed reference rasters for pack objects (512×512 transparent PNG) | `npm run art:references -- --scope core` (or `--scope all`, `--ids core.cat,in.auto-rickshaw`) | `art-sources/references/*.png` + `manifest.json` |
| 2. Batch trace on a Linux CUDA build machine (model cached once; one process for many images) | `python3 tools/art-trace/unlimited_svg_batch.py --input art-sources/references --out art-traces/raw` | `art-traces/raw/*.svg`, `.raw.txt`, `traced-manifest.json` (SHA-256 of each source) |
| 3. Sanitize, fit to 64×64, apply textures, render contact sheet | `npm run art:postprocess -- --in art-traces/raw --out art-output --textures none,grain,halftone,hatch,scanlines` | `art-output/<texture>/<slug>.svg`, `report.json`, `contact-sheet.html` |
| 4. Human review, then integrate candidates into packs/atlas | follow `tools/lint-packs.mjs` + contact-sheet QA | candidate only until approved |

Run steps 1–3 on the phone/CPU first as a no-GPU dry run: `node tools/art-trace/postprocess.mjs --demo --out artifacts/art-trace-demo --textures none,grain,halftone,hatch,scanlines`. This tests sanitization, 64×64 normalization, texture clipping and the contact sheet on built-in fixtures without the model.

GitHub Actions: `.github/workflows/art-trace.yml` runs the unit/demo job on branch pushes and manual dispatch; the `gpu-trace` job runs only from manual dispatch (`mode: gpu`) on a self-hosted Linux runner labeled `gpu`. No hosted GPU is assumed and no model weights are committed.

What the sanitizer does (via `tools/pack-compiler.mjs`): removes `<script>`, `<foreignObject>`, `<image>`, `<style>`, `<iframe>`, event handlers, external refs, and snaps colors to the 24-token semantic palette. The post-processor then centers the trace inside a 64×64 viewBox and adds one deterministic SVG `<pattern>` clipped to the artwork. It also records bytes and issue counts in `report.json`.

Limits: dotted/halftone edges from an arbitrary trace can exceed the 16 KB SVG budget; the report flags byte sizes but does not yet auto-simplify path points. The GPU trace itself is not run by this branch's automated test. The output's rights depend on the input image provenance; the built-in references are CC0 original compositions from this repo.

## Do not use it for textures

Unlimited-SVG is an image-to-vector model. If you need grain, halftone, hatch or scanlines, prefer procedural SVG patterns/filters (as in `sprites/gallery.js` and `tools/art-trace/svg-post.mjs`) or CC0 raster textures packed into the atlas. Turning a texture into thousands of traced paths is wasteful and hard to validate.

