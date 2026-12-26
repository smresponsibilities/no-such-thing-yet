#!/usr/bin/env python3
"""Batch raster -> editable SVG tracer around Baidu Unlimited-SVG (MIT).

Upstream: https://github.com/baidu/Unlimited-SVG (see UPSTREAM-LICENSE in this folder).
Requires x86-64 Linux, a BF16-capable NVIDIA GPU, and the model baidu/Unlimited-SVG.
This wraps the upstream Transformers inference example for a directory of images,
keeps model loading out of the loop, validates each generated <svg>, and writes
a manifest with input hashes. It does not add textures; run
tools/art-trace/postprocess.mjs afterwards.

Usage:
  python3 tools/art-trace/unlimited_svg_batch.py --input art-sources/references --out art-traces/raw
"""
import argparse
import hashlib
import json
import re
import sys
import tempfile
from pathlib import Path
from xml.etree import ElementTree

IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
MODEL_NAME = "baidu/Unlimited-SVG"


def flatten_alpha(image):
    """Composite transparent pixels onto white, matching the upstream example."""
    if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
        return image.convert("RGB")
    rgba = image.convert("RGBA")
    white = Image.new("RGB", rgba.size, (255, 255, 255))
    white.paste(rgba, mask=rgba.getchannel("A"))
    return white


def prepare_image(path, out_path, Image, ImageOps):
    with Image.open(path) as image:
        ImageOps.pad(
            flatten_alpha(ImageOps.exif_transpose(image)),
            (2048, 2048),
            method=Image.Resampling.BICUBIC,
            color=(127, 127, 127),
        ).save(out_path)


def load_model(model_name, torch, snapshot_download, AutoModel, AutoTokenizer, safe_open, load_file):
    model_path = snapshot_download(model_name)
    tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=True)
    options = {"low_cpu_mem_usage": True}
    weights = list(Path(model_path).glob("model*.safetensors"))
    if len(weights) == 1:
        with safe_open(weights[0], framework="pt", device="cpu") as shard:
            metadata = shard.metadata()
        if metadata is None:
            options = {"low_cpu_mem_usage": False, "state_dict": load_file(weights[0])}
    model = AutoModel.from_pretrained(
        model_path,
        trust_remote_code=True,
        use_safetensors=True,
        torch_dtype=torch.bfloat16,
        attn_implementation="eager",
        **options,
    ).eval()
    if not torch.cuda.is_available():
        raise SystemExit("Unlimited-SVG needs a CUDA GPU; none is available in this environment.")
    model = model.cuda()
    return model, tokenizer


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", default="art-sources/references", help="directory of source images")
    parser.add_argument("--out", default="art-traces/raw", help="output directory for traced SVG")
    parser.add_argument("--model", default=MODEL_NAME)
    parser.add_argument("--max-new-tokens", type=int, default=30000)
    parser.add_argument("--limit", type=int, default=0, help="optional cap for a small first run")
    parser.add_argument("--overwrite", action="store_true", help="re-trace images that already have output SVG")
    args = parser.parse_args()

    in_dir, out_dir = Path(args.input), Path(args.out)
    if not in_dir.is_dir():
        raise SystemExit(f"input directory not found: {in_dir}")
    images = sorted(p for p in in_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
    if args.limit > 0:
        images = images[: args.limit]
    if not images:
        raise SystemExit(f"no source images in {in_dir} — run tools/art-trace/build-references.mjs first")
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        import torch
        from PIL import Image, ImageOps
        from huggingface_hub import snapshot_download
        from safetensors import safe_open
        from safetensors.torch import load_file
        from transformers import AutoModel, AutoTokenizer
    except Exception as exc:  # pragma: no cover - environment dependent
        raise SystemExit(f"missing Python dependencies ({exc}); see tools/art-trace/requirements.txt") from exc

    if not torch.cuda.is_available():
        raise SystemExit("Unlimited-SVG requires a CUDA GPU (upstream expects BF16 on x86-64 Linux).")
    print(f"loading {args.model} (one-time; ~GBs on first run) ...", flush=True)
    model, tokenizer = load_model(args.model, torch, snapshot_download, AutoModel, AutoTokenizer, safe_open, load_file)
    original_generate = model.generate

    def generate(*call_args, **kwargs):
        kwargs.pop("temperature", None)
        kwargs.update(max_new_tokens=args.max_new_tokens, no_repeat_ngram_size=0, do_sample=False, repetition_penalty=1)
        return original_generate(*call_args, **kwargs)

    model.generate = generate
    entries, failures = [], []
    for index, image_path in enumerate(images, 1):
        slug = re.sub(r"[^a-z0-9]+", "-", image_path.stem.lower()).strip("-") or f"item-{index}"
        out_svg = out_dir / f"{slug}.svg"
        if out_svg.exists() and not args.overwrite:
            print(f"[{index}/{len(images)}] skip existing {out_svg.name}", flush=True)
            continue
        print(f"[{index}/{len(images)}] tracing {image_path.name} ...", flush=True)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                prepared = Path(tmp) / "input.png"
                prepare_image(image_path, prepared, Image, ImageOps)
                with torch.inference_mode():
                    raw = model.infer(
                        tokenizer,
                        prompt="<image> SVG:",
                        image_file=str(prepared),
                        output_path=tmp,
                        base_size=2048,
                        image_size=2048,
                        crop_mode=False,
                        eval_mode=True,
                    )
            match = re.search(r"<svg\b.*?</svg>", raw, re.DOTALL)
            if match is None:
                raise ValueError("model returned no complete <svg> element")
            svg = match.group(0)
            ElementTree.fromstring(svg)  # reject malformed output before it reaches the next stage
            out_svg.write_text(svg, encoding="utf-8")
            digest = hashlib.sha256(image_path.read_bytes()).hexdigest()
            entries.append({
                "slug": slug,
                "name": slug.replace("-", " "),
                "input": image_path.name,
                "inputSha256": digest,
                "png": str(image_path),
                "svg": str(out_svg),
                "bytes": out_svg.stat().st_size,
                "traceModel": args.model,
                "upstream": "https://github.com/baidu/Unlimited-SVG (MIT)",
            })
            (out_dir / f"{slug}.raw.txt").write_text(raw, encoding="utf-8")
        except Exception as exc:
            failures.append({"input": image_path.name, "error": str(exc)})
            print(f"  FAILED {image_path.name}: {exc}", file=sys.stderr, flush=True)

    # Preserve previously completed entries when a later run uses --limit.
    manifest_path = out_dir / "traced-manifest.json"
    if manifest_path.exists():
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            known = {e["slug"]: e for e in old.get("entries", [])}
            for e in entries:
                known[e["slug"]] = e
            entries = list(known.values())
        except Exception:
            pass
    manifest_path.write_text(json.dumps({
        "schemaVersion": 1,
        "note": "Raw Unlimited-SVG traces; post-process with tools/art-trace/postprocess.mjs before use.",
        "traceModel": args.model,
        "upstreamLicense": "MIT (tools/art-trace/UPSTREAM-LICENSE)",
        "count": len(entries),
        "failures": failures,
        "entries": entries,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"done: {len(entries)} traced, {len(failures)} failed -> {out_dir}")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    # Deferred imports: --help and py_compile work without torch/PIL installed.
    main()
