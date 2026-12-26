# Optional Unlimited-SVG importer (not wired into the game)

Checked 2026-12-25: [baidu/Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) is an MIT-licensed Python inference project that redraws an input raster image as editable SVG. Its README requires x86-64 Linux, an NVIDIA GPU, and the Hugging Face model `baidu/Unlimited-SVG`. It is not a browser library and is not a runtime dependency of this sandbox.

## What it could do here

1. Draw or select an original licensed image for one object (for example a new chai pot or auto rickshaw), then run the upstream trace on a build machine.
2. Inspect and simplify the generated SVG. Strip text, unsupported nodes, and external references. Keep only geometry.
3. Pass through a validation step: valid SVG, no tracking/trademark likeness, source license, bounds/sockets, and contact-sheet review at 0.5× / 1× / 2×.
4. Recolor through a chosen style preset and add the generated SVG as a candidate source, **not** as a ready part. The current `parts/` pipeline expects numeric shape output, 64×64 bounds and semantic palette tokens; arbitrary traced SVG needs adaptation.

This avoids letting a generative model silently invent a third-party character or rewrite an existing object's rig. It also means only one image->SVG pass per object; "traces" with embedded rasters or 10k paths must be rejected.

## Upstream use (requires GPU; not run here)

Follow the upstream README for environment setup (Python 3.12, torch, transformers, `baidu/Unlimited-SVG`). The model card and code are MIT; preserve the license and attribution for the tool. The output's rights depend on the **input image and its provenance**, not the MIT license of the tool.

```sh
python infer_hf.py original-source.png       # upstream sample, writes output.svg
```

Do not commit model weights, tokens, or generated outputs with unclear input rights. Keep `output.svg` provenance beside any accepted part.

## Do not use it for textures

Unlimited-SVG is an image-to-vector model. If you need grain, halftone, hatch or scanlines, prefer procedural SVG patterns/filters (as in `sprites/gallery.js`) or CC0 raster textures packed into the atlas. Turning a texture into thousands of traced paths is wasteful and hard to validate.
