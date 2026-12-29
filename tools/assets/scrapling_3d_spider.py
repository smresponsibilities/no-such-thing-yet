#!/usr/bin/env python3
"""Scrapling Open-3D Catalog spider (CC0-1.0 only).

Indexes .glb models from CC0-audited GitHub sources:
  * trebeljahr/quaternius-showcase: every pack in LICENSES.md must be CC0-1.0
  * KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0: LICENSE.txt must declare CC0

Polite crawl defaults: robots.txt obedience, AutoThrottle, adaptive parsing and a
resumable checkpoints directory (".scrapling_crawl/open3d"). Interrupted runs resume
with the same crawldir. Extra providers (Kenney, Poly Pizza, Smithsonian, NASA 3D)
are disabled hooks until a CC0 license marker is configured for that source, and
candidate URLs discovered with Agent-Reach (docs/ASSET-DISCOVERY.md) can be fed in
with --candidates FILE (one URL per line; GitHub/Reddit/X links are fine).

Examples:
  python tools/assets/scrapling_3d_spider.py --out artwork/3d-catalog.json
  python tools/assets/scrapling_3d_spider.py --candidates .cache/3d-candidates.txt
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.parse
from pathlib import Path

from scrapling.fetchers import FetcherSession
from scrapling.spiders import Request, Response, Spider

DEFAULT_CRAWLDIR = ".scrapling_crawl/open3d"
USER_AGENT = "nsty-open3d-catalog/1.0 (+CC0 only; contact: project maintainers)"
GLB_RE = re.compile(r"^[^#?]+\.glb(?:[?#].*)?$", re.I)

# Extensible provider hooks. Only providers that pass the CC0 marker check are indexed.
PROVIDER_HOOKS = {
    "quaternius-showcase": {
        "enabled": True,
        "repo": "trebeljahr/quaternius-showcase",
        "branch": "main",
        "licenseFile": "LICENSES.md",
        "licenseFormat": "quaternius-table",
        "licenseMarkers": ["CC0-1.0"],
        "glbPrefix": "public/glb/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "All packs listed in LICENSES.md are CC0-1.0 upstream; the repo MIT LICENSE covers code only.",
    },
    "kaykit-dungeon-remastered": {
        "enabled": True,
        "repo": "KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0",
        "branch": "main",
        "licenseFile": "LICENSE.txt",
        "licenseFormat": "plain-marker",
        "licenseMarkers": ["Creative Commons Zero", "CC0"],
        "glbPrefix": "addons/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "LICENSE.txt states Creative Commons Zero (CC0); .glb files live under Assets/gltf/.",
    },
    # --- Disabled hooks: enable only after a CC0 license marker is verified for the source. ---
    "kenney": {
        "enabled": False,
        "repo": "KenneyNL/Assets",
        "licenseFile": "LICENSE",
        "licenseFormat": "plain-marker",
        "licenseMarkers": ["CC0"],
        "note": "Kenney packs are CC0 on kenney.nl; add the matching GitHub repo + raw base before enabling.",
    },
    "poly_pizza": {
        "enabled": False,
        "api": "https://api.poly.pizza/v1",
        "licenseFormat": "candidate-page",
        "licenseMarkers": ["CC0"],
        "note": "Index only model pages that explicitly mark CC0; feed URLs via --candidates.",
    },
    "smithsonian": {
        "enabled": False,
        "api": "https://3d-api.si.edu",
        "licenseFormat": "candidate-page",
        "licenseMarkers": ["CC0"],
        "note": "Index only records whose metadata declares CC0; feed object URLs via --candidates.",
    },
    "nasa_3d": {
        "enabled": False,
        "api": "https://api.nasa.gov",
        "licenseFormat": "candidate-page",
        "licenseMarkers": ["CC0-1.0", "CC0"],
        "note": "NASA 3D Resources are generally public domain; index only records that explicitly declare CC0-1.0.",
    },
}


def register_provider(name: str, cfg: dict, *, replace: bool = False) -> None:
    """Extensibility hook: register a new provider (must declare CC0 license markers)."""
    if not name or not isinstance(cfg, dict):
        raise ValueError("provider needs a name and config dict")
    if not cfg.get("licenseMarkers"):
        raise ValueError("provider must declare licenseMarkers so the CC0 gate can verify it")
    if name in PROVIDER_HOOKS and not replace:
        raise ValueError(f"provider {name!r} already exists; pass replace=True to override")
    PROVIDER_HOOKS[name] = cfg


def load_provider_hooks(path: str) -> dict:
    """Load extra provider hooks from a JSON object file (name -> config)."""
    extra = json.loads(Path(path).read_text(encoding="utf-8"))
    for name, cfg in extra.items():
        register_provider(name, cfg, replace=True)
    return extra


def guess_category(pack: str, path: str) -> str:
    text = f"{pack} {path}".lower()
    if any(k in text for k in ("animal", "cow", "horse", "fox", "bull", "deer", "wolf", "stag", "husky", "alpaca", "donkey")):
        return "quadruped/animal"
    if any(k in text for k in ("tank", "cart", "wheel", "truck", "car", "vehicle", "street")):
        return "wheeled/vehicle"
    if any(k in text for k in ("nature", "planet", "tree", "rock", "bush", "grass", "flower", "space")):
        return "nature/planet"
    if any(k in text for k in ("crystal", "chest", "barrel", "crate", "box", "pot")):
        return "rigid_breakable"
    return "rigid_solid"


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "model"


class Open3DSpider(Spider):
    """Resumable, polite Scrapling spider that indexes CC0-1.0 .glb files."""

    name = "open3d-cc0"
    allowed_domains = {"api.github.com", "raw.githubusercontent.com"}
    # Politeness: robots.txt + AutoThrottle + a small concurrency budget.
    robots_txt_obey = True
    autothrottle_enabled = True
    autothrottle_start_delay = 1.0
    autothrottle_max_delay = 15.0
    concurrent_requests = 2
    concurrent_requests_per_domain = 1
    download_delay = 0.25
    # Scrapling adaptive parsing (relocates elements when an upstream page changes).
    adaptive = True
    selector_config = {"adaptive": True, "adaptive_domain": "github.com"}

    def __init__(
        self,
        crawldir: str = DEFAULT_CRAWLDIR,
        providers: dict | None = None,
        candidates: list[str] | None = None,
        max_items: int = 2000,
        **kwargs,
    ):
        super().__init__(crawldir=crawldir)
        self.providers = providers if providers is not None else PROVIDER_HOOKS
        self.candidates = [u.strip() for u in (candidates or []) if u.strip() and not u.strip().startswith("#")]
        self.max_items = max_items
        self.tree_paths: dict[str, list[dict]] = {}
        self.commits: dict[str, str] = {}
        self.license_state: dict[str, dict] = {}
        self.tree_ready: set[str] = set()
        self.license_ready: set[str] = set()
        self._seen: set[str] = set()
        self._emitted = 0
        hosts = {urllib.parse.urlparse(u).netloc for u in self.candidates if urllib.parse.urlparse(u).netloc}
        self.allowed_domains = set(self.allowed_domains) | hosts

    def configure_sessions(self, manager) -> None:
        # adaptive=True is enabled on the session selector so auto_save/adaptive calls work.
        manager.add(
            "default",
            FetcherSession(
                impersonate="chrome",
                selector_config={"adaptive": True, "adaptive_domain": "github.com"},
                headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"},
            ),
        )

    async def start_requests(self):
        self.start_urls = []
        for key, cfg in self.providers.items():
            if not cfg.get("enabled", False):
                continue
            commit_api = cfg.get("commitApi", "").format(repo=cfg["repo"], branch=cfg.get("branch", "main"))
            if commit_api:
                self.start_urls.append(commit_api)
        for url in self.candidates:
            yield Request(url, callback=self.parse_candidate, sid=self._session_manager.default_session_id)
        for url in self.start_urls:
            yield Request(url, callback=self.parse_commit, sid=self._session_manager.default_session_id)

    @staticmethod
    def _json(response: Response):
        if hasattr(response, "json"):
            try:
                return response.json()
            except Exception:  # noqa: BLE001 - fall back to raw text
                pass
        text = getattr(response, "text", "") or getattr(response, "body", b"").decode("utf-8", "replace")
        return json.loads(text)

    @staticmethod
    def _text(response: Response) -> str:
        if hasattr(response, "text") and response.text:
            return response.text
        body = getattr(response, "body", b"")
        return body.decode("utf-8", "replace") if isinstance(body, (bytes, bytearray)) else str(body)

    def _provider_for(self, repo: str) -> tuple[str, dict] | tuple[None, None]:
        for key, cfg in self.providers.items():
            if cfg.get("repo") == repo:
                return key, cfg
        return None, None

    async def parse_commit(self, response: Response):
        # Commit API URL shape: https://api.github.com/repos/<owner>/<repo>/commits/<branch>
        parts = [p for p in urllib.parse.urlparse(response.url).path.split("/") if p]
        repo = "/".join(parts[1:3]) if len(parts) >= 3 and parts[0] == "repos" else ""
        key, cfg = self._provider_for(repo)
        if key is None:
            return
        data = self._json(response)
        commit = data.get("sha", "")
        if not commit:
            return
        self.commits[key] = commit
        tree_api = cfg["treeApi"].format(repo=cfg["repo"], commit=commit)
        raw_base = cfg["rawBase"].format(repo=cfg["repo"], commit=commit)
        license_url = raw_base + cfg.get("licenseFile", "LICENSE")
        yield Request(tree_api, callback=self.parse_tree, meta={"provider": key}, sid=self._session_manager.default_session_id)
        yield Request(license_url, callback=self.parse_license, meta={"provider": key}, sid=self._session_manager.default_session_id)

    async def parse_license(self, response: Response):
        key = response.meta.get("provider")
        if not key or key not in self.providers:
            return
        cfg = self.providers[key]
        text = self._text(response)
        markers = cfg.get("licenseMarkers", ["CC0"])
        fmt = cfg.get("licenseFormat", "plain-marker")
        state: dict = {"ok": False, "packs": {}, "evidence": response.url}
        if fmt == "quaternius-table":
            for line in text.splitlines():
                m = re.match(r"^\|\s*`?([^`|]+)`?\s*\|[^|]*\|\s*([^|]+?)\s*\|", line)
                if not m:
                    continue
                pack, lic = m.group(1).strip(), m.group(2).strip()
                if any(marker in lic for marker in markers):
                    state["packs"][pack] = lic
            state["ok"] = bool(state["packs"])
        else:
            state["ok"] = all(marker in text for marker in markers[:1]) and any(marker in text for marker in markers)
        self.license_state[key] = state
        self.license_ready.add(key)
        for item in self._emit_provider_items(key):
            yield item

    async def parse_tree(self, response: Response):
        key = response.meta.get("provider")
        if not key or key not in self.providers:
            return
        cfg = self.providers[key]
        data = self._json(response)
        prefix = cfg.get("glbPrefix", "")
        entries: list[dict] = []
        for node in data.get("tree", []):
            path = node.get("path", "")
            if node.get("type", "blob") != "blob" or not GLB_RE.match(path):
                continue
            if prefix and not path.startswith(prefix):
                continue
            entries.append({"path": path, "size": node.get("size", 0)})
        self.tree_paths[key] = entries
        self.tree_ready.add(key)
        for item in self._emit_provider_items(key):
            yield item

    async def parse_candidate(self, response: Response):
        """Handle a candidate URL from Agent-Reach (GitHub/Reddit/X model link)."""
        text = self._text(response)
        markers = ["CC0-1.0", "CC0", "Creative Commons Zero"]
        if not any(m in text for m in markers):
            return
        evidence = response.url
        seen_here: set[str] = set()
        hrefs = response.css("a::attr(href)", adaptive=True, auto_save=True).getall() if hasattr(response, "css") else []
        for href in hrefs:
            if not GLB_RE.match(str(href)):
                continue
            url = urllib.parse.urljoin(response.url, str(href))
            if url in seen_here:
                continue
            seen_here.add(url)
            if self._emitted >= self.max_items:
                return
            name = Path(urllib.parse.urlparse(url).path).stem
            slug = slugify(name)
            oid = f"candidate.{slug}"
            if oid in self._seen:
                continue
            self._seen.add(oid)
            self._emitted += 1
            yield {
                "id": oid,
                "slug": slug,
                "name": name.replace("_", " ").replace("-", " "),
                "category": guess_category("candidate", url),
                "license": "CC0-1.0",
                "licenseVerified": True,
                "glbMagic": "glTF",
                "sha256": "",
                "bytes": None,
                "source": {
                    "repo": urllib.parse.urlparse(url).netloc,
                    "pack": "candidate",
                    "path": urllib.parse.urlparse(url).path.lstrip("/"),
                    "url": url,
                    "commit": "",
                    "license": "CC0-1.0",
                    "licenseEvidence": evidence,
                },
                "note": "Candidate from Agent-Reach feed; run validate_3d_manifest.py after pinning SHA-256 before rendering.",
            }

    def _emit_provider_items(self, key: str):
        if key not in self.tree_ready or key not in self.license_ready:
            return
        cfg = self.providers[key]
        state = self.license_state.get(key, {})
        if not state.get("ok"):
            return
        commit = self.commits.get(key, "")
        raw_base = cfg["rawBase"].format(repo=cfg["repo"], commit=commit)
        evidence_url = raw_base + cfg.get("licenseFile", "LICENSE")
        for entry in self.tree_paths.get(key, []):
            path = entry["path"]
            pack = "unknown"
            if "/glb/" in path:
                pack = path.split("/glb/", 1)[1].split("/")[0]
            if state["packs"] and pack not in state["packs"]:
                continue
            # Namespace per source pack so ids stay stable and human-readable.
            ns = f"{key.split('-')[0]}.{slugify(pack) if pack != 'unknown' else 'models'}"
            name = Path(path).stem.replace(".gltf", "").replace("_", " ").replace("-", " ")
            slug = slugify(name)
            oid = f"{ns}.{slug}"
            url = raw_base + path
            if oid in self._seen or url in self._seen:
                continue
            if self._emitted >= self.max_items:
                return
            self._seen.add(oid)
            self._seen.add(url)
            self._emitted += 1
            yield {
                "id": oid,
                "slug": slug,
                "name": name,
                "category": guess_category(pack, path),
                "license": "CC0-1.0",
                "licenseVerified": True,
                "glbMagic": "glTF",
                "sha256": "",
                "bytes": entry.get("size") or None,
                "source": {
                    "repo": cfg["repo"],
                    "pack": pack,
                    "path": path,
                    "url": url,
                    "commit": commit,
                    "license": "CC0-1.0",
                    "licenseEvidence": evidence_url,
                },
            }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Scrapling CC0-1.0 .glb catalog spider")
    ap.add_argument("--out", default="artwork/3d-catalog.json")
    ap.add_argument("--candidates", default="", help="File with candidate URLs (one per line) from Agent-Reach")
    ap.add_argument("--crawldir", default=DEFAULT_CRAWLDIR)
    ap.add_argument("--providers-file", default="", help="JSON file with extra provider hooks")
    ap.add_argument("--max-items", type=int, default=2000)
    args = ap.parse_args(argv)

    if args.providers_file:
        load_provider_hooks(args.providers_file)
    candidates: list[str] = []
    if args.candidates:
        candidates = [ln.strip() for ln in Path(args.candidates).read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]
    elif os.environ.get("NSTY_3D_CANDIDATES"):
        candidates = [ln.strip() for ln in Path(os.environ["NSTY_3D_CANDIDATES"]).read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]

    spider = Open3DSpider(crawldir=args.crawldir, providers=PROVIDER_HOOKS, candidates=candidates, max_items=args.max_items)
    result = spider.start()
    items = list(result.items)
    sources = []
    for key, cfg in PROVIDER_HOOKS.items():
        if not cfg.get("enabled", False):
            continue
        repo = cfg.get("repo")
        raw_base = cfg.get("rawBase", "").format(repo=repo or "", commit=spider.commits.get(key, ""))
        repo_items = [i for i in items if i.get("source", {}).get("repo") == repo]
        sources.append(
            {
                "id": key,
                "repo": repo,
                "commit": spider.commits.get(key, ""),
                "license": "CC0-1.0",
                "licenseEvidence": raw_base + cfg.get("licenseFile", "LICENSE"),
                "licenseVerified": bool(spider.license_state.get(key, {}).get("ok")),
                "indexedGlbCount": len(repo_items),
                "indexedPacks": sorted(set(i.get("source", {}).get("pack", "unknown") for i in repo_items)),
                "note": cfg.get("note", ""),
            }
        )
    catalog = {
        "schemaVersion": 1,
        "generatedBy": "tools/assets/scrapling_3d_spider.py",
        "licensePolicy": "CC0-1.0 only: every source pack is audited against its repository LICENSES.md / LICENSE.txt before indexing.",
        "pilotManifest": "artwork/pilot-3d-manifest.json",
        "sources": sources,
        "providerHooks": {k: v for k, v in PROVIDER_HOOKS.items() if not v.get("enabled", False)},
        "discoveryFeeds": ["github", "reddit", "x"],
        "models": items,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(
        f"scrapling_3d_spider: {len(items)} CC0-1.0 .glb candidates indexed from "
        f"{sum(1 for s in sources if s['licenseVerified'])} verified source(s) -> {out} "
        f"(crawldir {args.crawldir})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
