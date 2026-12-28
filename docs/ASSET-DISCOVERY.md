# CC0 3D Asset Discovery (Agent-Reach + Scrapling)

This guide covers the discovery half of the Unified CC0 3D Asset Factory. Discovery only
finds candidate links. The strict license gate in
`tools/assets/validate_3d_manifest.py` decides what may enter a pack.

## 1. Install Agent-Reach locally (never from PyPI)

Install the released archive with `uv` and run the setup command:

```bash
uv tool install https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip && agent-reach setup
```

Do not install an `agent-reach` package from PyPI. The GitHub release archive is the
supported source. `agent-reach setup` wires the local CLI to the discovery channels
(GitHub, Reddit and X).

Use Agent-Reach to search those channels for new CC0 3D repositories, posts and release
notes, for example:

```bash
agent-reach search github "CC0 glb 3D models low poly"
agent-reach search reddit "CC0 3D model pack glb"
agent-reach search x "CC0 glb pack release"
```

Write the candidate page URLs (GitHub repos, release pages, Reddit threads, X posts) to
a text file, one URL per line, with `#` comments allowed:

```bash
mkdir -p .cache
agent-reach search github "CC0 glb 3D models low poly" > .cache/3d-candidates.txt
```

## 2. Install the Scrapling spider dependencies

Scrapling is only used by the catalog crawler, not by the game runtime:

```bash
python -m pip install -r tools/assets/requirements-assets.txt
```

## 3. Run the catalog spider

```bash
python tools/assets/scrapling_3d_spider.py \
  --out artwork/3d-catalog.json \
  --candidates .cache/3d-candidates.txt \
  --crawldir .scrapling_crawl/open3d
```

The spider does the following:

- Obeys `robots.txt` (`robots_txt_obey=True`), uses AutoThrottle
  (`autothrottle_enabled=True`) and keeps concurrency low.
- Saves resumable checkpoints in `.scrapling_crawl/open3d` (`crawldir`); run the same
  command again after an interruption to continue the crawl.
- Enables Scrapling adaptive parsing (`adaptive=True`) so selectors survive markup
  changes on GitHub pages.
- Indexes `.glb` files from `trebeljahr/quaternius-showcase` only after `LICENSES.md`
  marks the pack `CC0-1.0`, and from
  `KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0` only after `LICENSE.txt` declares
  Creative Commons Zero (CC0).
- Accepts candidate URLs from `--candidates FILE` or the `NSTY_3D_CANDIDATES` env var.
  Candidate pages must contain a CC0 marker and `.glb` links before the spider keeps
  them. Spider output is a candidate index; every model still needs a pinned SHA-256
  before rendering.

Bundled source hooks live in `PROVIDER_HOOKS` in
`tools/assets/scrapling_3d_spider.py`: `kenney`, `poly_pizza`, `smithsonian` and
`nasa_3d` are disabled by default. Each hook must declare `licenseMarkers`; enable a
hook only after confirming that the source declares CC0 for the specific model. Extra
hooks can be added with `--providers-file hooks.json` without editing the spider.

## 4. Promote candidates into a pilot manifest

1. Pick candidate `.glb` URLs from `artwork/3d-catalog.json`.
2. Pin each URL to a raw GitHub commit SHA.
3. Download each file and record `bytes` and `sha256` in
   `artwork/pilot-3d-manifest.json` together with `license: "CC0-1.0"` and the license
   evidence URL (`LICENSES.md` or `LICENSE.txt`).
4. Run the strict gate and download the verified files:

```bash
python tools/assets/validate_3d_manifest.py \
  --manifest artwork/pilot-3d-manifest.json \
  --download-dir .cache/pilot-3d/glb \
  --report artifacts/pilot-3d-validation.json
```

5. Run the GitHub Actions workflow **asset-factory-pilot** (manual
   `workflow_dispatch` also works). It installs Scrapling and headless Blender, renders
   the 10 pilot models with Cycles on CPU, compiles `packs/pilot-3d/`, builds the
   review montage, runs lint/QA/bundle budget and uploads
   `artifacts/pilot-3d-montage.png` and `artifacts/pilot-3d-report.json`.

## 5. License gate rules

- Only `CC0-1.0` is accepted. No CC-BY, no "free for personal use", no unknown licenses.
- Every source pack needs license evidence in the repository (`LICENSES.md` for
  Quaternius, `LICENSE.txt` for KayKit, equivalent file for new providers).
- The validator checks HTTP 200, the `glTF` magic header, SHA-256, byte length and the
  license evidence before the Blender step is allowed to run.
- Do not commit raw `.glb` files or rendered sprites into the boot payload. The pilot
  pack is lazy and lives under `packs/pilot-3d/`.
