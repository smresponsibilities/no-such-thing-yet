#!/usr/bin/env python3
"""Scrapling Open-3D Catalog spider (strict license gate: CC0-1.0 / Public Domain / CC-BY-4.0).

Indexes 3D models from license-audited sources. All sources run behind
``license_gate`` (``tools/assets/license_gate.py``): CC-BY-SA, CC-BY-NC, QAL and
AI-generated catalogs are rejected automatically. CC-BY-4.0 attribution is written
to NOTICE.md and copied into the catalog so packs can repeat it in manifest.json.

GitHub-tree adapters (license file is fetched and classified before indexing):
  * trebeljahr/quaternius-showcase  (CC0-1.0)
  * KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0  (CC0-1.0)
  * shorepine/kenney  (CC0-1.0 — 4,812 .glb across 49 kits: vehicles, furniture, nature, city)
  * nasa/NASA-3D-Resources  (Public Domain — spacecraft, rovers, planets)

Politeness: robots.txt obedience, AutoThrottle, adaptive parsing and a resumable
checkpoints directory (".scrapling_crawl/open3d"). Interrupted runs resume with the
same crawldir.

API adapters (license evidence URL is recorded per source):
  * Poly Haven  (CC0-1.0 glTF models; linked as format=gltf, convert to GLB before render)
  * Smithsonian Open Access 3D  (CC0-1.0 .glb via 3d-api.si.edu)

Examples:
  python tools/assets/scrapling_3d_spider.py --out artwork/3d-catalog.json --notice NOTICE.md
  python tools/assets/scrapling_3d_spider.py --candidates .cache/3d-candidates.txt --max-items 6000
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from license_gate import (  # noqa: E402
    ALLOWED_LICENSES,
    archetype_for,
    build_attribution,
    classify_license_text,
    detect_rejected,
    render_notice,
    slugify as _gate_slugify,
)

from scrapling.fetchers import FetcherSession  # noqa: E402
from scrapling.spiders import Request, Response, Spider  # noqa: E402

DEFAULT_CRAWLDIR = ".scrapling_crawl/open3d"
USER_AGENT = "nsty-open3d-catalog/2.0 (+CC0/PD/CC-BY-4.0 only; contact: project maintainers)"
GLB_RE = re.compile(r"^[^#?]+\.(?:glb|gltf)(?:[?#].*)?$", re.I)

# Provider hooks. `enabled` providers must declare an allowed expectedLicense and
# license markers (or a licenseEvidence URL for API adapters).
PROVIDER_HOOKS = {
    "quaternius-showcase": {
        "enabled": True,
        "kind": "github",
        "namespace": "quaternius",
        "repo": "trebeljahr/quaternius-showcase",
        "branch": "main",
        "licenseFile": "LICENSES.md",
        "licenseFormat": "quaternius-table",
        "licenseMarkers": ["CC0-1.0", "CC0"],
        "expectedLicense": "CC0-1.0",
        "attribution": "Quaternius (quaternius.com) — CC0-1.0",
        "glbPrefix": "public/glb/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "All packs listed in LICENSES.md are CC0-1.0 upstream; the repo MIT LICENSE covers code only.",
    },
    "kaykit-dungeon-remastered": {
        "enabled": True,
        "kind": "github",
        "namespace": "kaykit",
        "repo": "KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0",
        "branch": "main",
        "licenseFile": "LICENSE.txt",
        "licenseFormat": "plain-marker",
        "licenseMarkers": ["Creative Commons Zero", "CC0"],
        "expectedLicense": "CC0-1.0",
        "attribution": "Kay Lousberg (KayKit) — CC0-1.0",
        "glbPrefix": "addons/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "LICENSE.txt states Creative Commons Zero (CC0); .glb files live under Assets/gltf/.",
    },
    "kenney-3d": {
        "enabled": True,
        "kind": "github",
        "namespace": "kenney",
        "repo": "shorepine/kenney",
        "branch": "main",
        "licenseFile": "LICENSE.txt",
        "licenseFormat": "plain-marker",
        "licenseMarkers": ["CC0", "Creative Commons Zero"],
        "expectedLicense": "CC0-1.0",
        "attribution": "Kenney (kenney.nl) — CC0-1.0",
        "glbPrefix": "3d/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "Full Kenney CC0 library mirrored by shorepine/kenney: 4,812 .glb models across 49 kits (vehicles, furniture, nature, city, food, space).",
    },
    "nasa-3d-resources": {
        "enabled": True,
        "kind": "github",
        "namespace": "nasa",
        "repo": "nasa/NASA-3D-Resources",
        "branch": "master",
        "licenseFile": "README.md",
        "licenseFormat": "plain-marker",
        "licenseMarkers": ["without copyright", "public domain"],
        "expectedLicense": "Public Domain",
        "attribution": "NASA 3D Resources (nasa3d.arc.nasa.gov) — Public Domain",
        "glbPrefix": "3D Models/",
        "rawBase": "https://raw.githubusercontent.com/{repo}/{commit}/",
        "treeApi": "https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1",
        "commitApi": "https://api.github.com/repos/{repo}/commits/{branch}",
        "note": "README.md: assets are free and without copyright; NASA media usage guidelines apply (Public Domain).",
    },
    "polyhaven": {
        "enabled": True,
        "kind": "polyhaven",
        "namespace": "polyhaven",
        "api": "https://api.polyhaven.com/assets?t=models",
        "filesApi": "https://api.polyhaven.com/files/{asset}",
        "expectedLicense": "CC0-1.0",
        "licenseMarkers": ["CC0"],
        "licenseEvidence": "https://polyhaven.com/license",
        "attribution": "Poly Haven (polyhaven.com) — CC0-1.0",
        "apiLimit": 80,
        "note": "Poly Haven models are CC0. The files API serves glTF (+ .bin + textures); convert to GLB before Blender render.",
    },
    "smithsonian-3d": {
        "enabled": True,
        "kind": "smithsonian",
        "namespace": "smithsonian",
        "api": "https://3d-api.si.edu/api/v1.0/content/file/search?q={query}&start=0&rows=100",
        "queries": ["pottery", "vessel", "tool", "mask", "basket", "lamp", "statue", "doll", "furniture", "arrowhead"],
        "expectedLicense": "CC0-1.0",
        "licenseMarkers": ["CC0"],
        "licenseEvidence": "https://www.si.edu/openaccess",
        "attribution": "Smithsonian Institution, Open Access — CC0-1.0",
        "note": "Smithsonian Open Access 3D records marked Web3D/glb; CC0 per the Smithsonian Open Access policy.",
    },
    # --- Disabled hook: enable only after a CC0 license marker is verified for the source. ---
    "poly_pizza": {
        "enabled": False,
        "kind": "candidate",
        "api": "https://api.poly.pizza/v1",
        "expectedLicense": "CC0-1.0",
        "licenseMarkers": ["CC0"],
        "note": "Index only model pages that explicitly mark CC0; feed URLs via --candidates.",
    },
}


def register_provider(name: str, cfg: dict, *, replace: bool = False) -> None:
    """Extensibility hook: register a new provider (must declare an allowed license)."""
    if not name or not isinstance(cfg, dict):
        raise ValueError("provider needs a name and config dict")
    if not cfg.get("licenseMarkers"):
        raise ValueError("provider must declare licenseMarkers so the license gate can verify it")
    if cfg.get("expectedLicense") not in ALLOWED_LICENSES:
        raise ValueError(f"provider expectedLicense must be one of {ALLOWED_LICENSES}")
    if name in PROVIDER_HOOKS and not replace:
        raise ValueError(f"provider {name!r} already exists; pass replace=True to override")
    PROVIDER_HOOKS[name] = cfg


def load_provider_hooks(path: str) -> dict:
    extra = json.loads(Path(path).read_text(encoding="utf-8"))
    for name, cfg in extra.items():
        register_provider(name, cfg, replace=True)
    return extra


def guess_category(pack: str, path: str) -> str:
    text = f"{pack} {path}".lower()
    if any(k in text for k in ("animal", "cow", "horse", "fox", "bull", "deer", "wolf", "stag", "husky", "alpaca", "donkey", "cat", "dog", "bird", "fish", "duck", "turtle", "frog", "penguin", "seal")):
        return "quadruped/animal"
    if any(k in text for k in ("tank", "cart", "wheel", "truck", "car", "vehicle", "street", "rocket", "space", "satellite", "shuttle", "rover")):
        return "wheeled/vehicle"
    if any(k in text for k in ("nature", "planet", "tree", "rock", "bush", "grass", "flower", "space", "plant", "fence", "tent")):
        return "nature/planet"
    if any(k in text for k in ("crystal", "chest", "barrel", "crate", "box", "pot", "cup", "bowl", "jar", "vessel", "basket", "bucket", "lamp", "lantern")):
        return "rigid_breakable"
    if any(k in text for k in ("tool", "anvil", "hammer", "sword", "axe", "ladder", "magnet", "pick", "shovel")):
        return "tool"
    if any(k in text for k in ("house", "tower", "building", "bridge", "sign", "gate", "pillar", "statue", "furniture", "chair", "table", "stool", "desk")):
        return "structure/furniture"
    return "rigid_solid"


def slugify(name: str) -> str:
    return _gate_slugify(name)


def _safe_api_source(cfg: dict, key: str) -> dict:
    return {
        "id": key,
        "repo": cfg.get("repo") or cfg.get("api", ""),
        "sourceRepo": cfg.get("repo") or cfg.get("namespace", key),
        "commit": "",
        "license": cfg.get("expectedLicense"),
        "licenseEvidence": cfg.get("licenseEvidence", ""),
        "licenseVerified": False,
        "attribution": cfg.get("attribution", ""),
        "indexedGlbCount": 0,
        "indexedModelCount": 0,
        "indexedPacks": [],
        "note": cfg.get("note", ""),
    }


class Open3DSpider(Spider):
    """Resumable, polite Scrapling spider that indexes license-verified 3D models."""

    name = "open3d-cc0"
    allowed_domains = {"api.github.com", "raw.githubusercontent.com", "api.polyhaven.com", "3d-api.si.edu"}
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
        max_items: int = 6000,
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
        self.api_ready: set[str] = set()
        self._seen: set[str] = set()
        self._emitted = 0
        hosts = {urllib.parse.urlparse(u).netloc for u in self.candidates if urllib.parse.urlparse(u).netloc}
        self.allowed_domains = set(self.allowed_domains) | hosts

    def configure_sessions(self, manager) -> None:
        manager.add(
            "default",
            FetcherSession(
                impersonate="chrome",
                selector_config={"adaptive": True, "adaptive_domain": "github.com"},
                headers={"User-Agent": USER_AGENT, "Accept": "application/json, text/plain, */*"},
            ),
        )

    async def start_requests(self):
        self.start_urls = []
        for key, cfg in self.providers.items():
            if not cfg.get("enabled", False):
                continue
            kind = cfg.get("kind", "github")
            if kind == "github":
                commit_api = cfg.get("commitApi", "").format(repo=cfg["repo"], branch=cfg.get("branch", "main"))
                if commit_api:
                    self.start_urls.append(commit_api)
            elif kind == "polyhaven":
                self.start_urls.append(cfg["api"])
            elif kind == "smithsonian":
                for query in cfg.get("queries", []):
                    self.start_urls.append(cfg["api"].format(query=urllib.parse.quote_plus(str(query))))
        for url in self.candidates:
            yield Request(url, callback=self.parse_candidate, sid=self._session_manager.default_session_id)
        for url in self.start_urls:
            yield Request(url, callback=self.parse_dispatch, sid=self._session_manager.default_session_id)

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

    def _provider_for_url(self, url: str) -> tuple[str, dict] | tuple[None, None]:
        host = urllib.parse.urlparse(url).netloc.lower()
        for key, cfg in self.providers.items():
            if not cfg.get("enabled", False):
                continue
            kind = cfg.get("kind", "github")
            if kind == "polyhaven" and "polyhaven" in host:
                return key, cfg
            if kind == "smithsonian" and "si.edu" in host:
                return key, cfg
            if kind == "github" and "github" in host and f"/repos/{cfg.get('repo')}/" in url:
                return key, cfg
        return None, None

    async def parse_dispatch(self, response: Response):
        """Route one response to the right adapter (GitHub commit/tree/license, API index, files)."""
        url = response.url
        parsed = urllib.parse.urlparse(url)
        path_parts = [p for p in parsed.path.split("/") if p]
        meta_provider = response.meta.get("provider") if hasattr(response, "meta") else None
        if meta_provider and "asset" in (response.meta or {}):
            async for item in self.parse_polyhaven_files(response):
                yield item
            return
        if "polyhaven" in parsed.netloc:
            async for item in self.parse_polyhaven_index(response):
                yield item
            return
        if "si.edu" in parsed.netloc:
            async for item in self.parse_smithsonian_search(response):
                yield item
            return
        if path_parts[:1] == ["repos"] and len(path_parts) >= 4:
            repo = "/".join(path_parts[1:3])
            key, cfg = self._provider_for(repo)
            if key is None:
                return
            tail = path_parts[3]
            if tail == "commits":
                async for item in self.parse_commit(response):
                    yield item
            elif tail == "git":
                async for item in self.parse_tree(response):
                    yield item
            else:
                # raw.githubusercontent.com/<owner>/<repo>/<commit>/<license file>
                response.meta = dict(getattr(response, "meta", {}) or {})
                response.meta["provider"] = key
                async for item in self.parse_license(response):
                    yield item
            return
        # raw.githubusercontent.com responses (license files)
        if parsed.netloc == "raw.githubusercontent.com":
            key, cfg = self._provider_for("/".join(path_parts[:2]))
            if key is None:
                return
            response.meta = dict(getattr(response, "meta", {}) or {})
            response.meta["provider"] = key
            async for item in self.parse_license(response):
                yield item

    async def parse_commit(self, response: Response):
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
        expected = cfg.get("expectedLicense")
        state: dict = {"ok": False, "packs": {}, "evidence": response.url, "license": None, "reason": "unknown"}
        if fmt == "quaternius-table":
            for line in text.splitlines():
                m = re.match(r"^\|\s*`?([^`|]+)`?\s*\|[^|]*\|\s*([^|]+?)\s*\|", line)
                if not m:
                    continue
                pack, lic = m.group(1).strip(), m.group(2).strip()
                verdict = classify_license_text(lic, expected=expected)
                if verdict["ok"]:
                    state["packs"][pack] = verdict["license"]
            state["ok"] = bool(state["packs"])
            state["license"] = expected if state["ok"] else None
            if state["ok"]:
                state["reason"] = "ok"
            else:
                state["reason"] = classify_license_text(text, expected=expected)["reason"]
        else:
            verdict = classify_license_text(text, expected=expected, markers=markers)
            state["ok"] = bool(verdict["ok"])
            state["license"] = verdict["license"]
            state["reason"] = verdict["reason"]
            state["attributionRequired"] = bool(verdict.get("attributionRequired"))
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

    async def parse_polyhaven_index(self, response: Response):
        key, cfg = self._provider_for_url(response.url)
        if key is None:
            return
        try:
            data = self._json(response)
        except Exception:  # noqa: BLE001 - upstream API shape changes fail closed
            return
        if not isinstance(data, dict):
            return
        limit = int(cfg.get("apiLimit", 80))
        asset_ids = sorted(data.keys())[:limit]
        self.api_ready.add(key)
        self.license_state[key] = {
            "ok": True,
            "license": cfg.get("expectedLicense", "CC0-1.0"),
            "evidence": cfg.get("licenseEvidence", ""),
            "reason": "provider-policy",
            "attributionRequired": cfg.get("expectedLicense") == "CC-BY-4.0",
        }
        for asset in asset_ids:
            meta = data.get(asset) or {}
            yield Request(
                cfg["filesApi"].format(asset=urllib.parse.quote(str(asset))),
                callback=self.parse_polyhaven_files,
                meta={"provider": key, "asset": asset, "assetMeta": {"name": meta.get("name", asset), "categories": meta.get("categories", []), "tags": meta.get("tags", []), "authors": list((meta.get("authors") or {}).keys())}},
                sid=self._session_manager.default_session_id,
            )

    async def parse_polyhaven_files(self, response: Response):
        key = response.meta.get("provider")
        asset = response.meta.get("asset")
        if not key or not asset or key not in self.providers:
            return
        cfg = self.providers[key]
        try:
            data = self._json(response)
        except Exception:  # noqa: BLE001
            return
        gltf = (data.get("gltf") or {}) if isinstance(data, dict) else {}
        chosen = None
        for res in ("1k", "2k", "512"):
            node = (gltf.get(res) or {}).get("gltf")
            if isinstance(node, dict) and node.get("url"):
                chosen = (res, node)
                break
        if chosen is None:
            return
        res, node = chosen
        meta = response.meta.get("assetMeta") or {}
        name = str(meta.get("name") or asset).replace("_", " ").strip()
        slug = slugify(name)
        oid = f"{cfg.get('namespace', 'polyhaven')}.{slug}"
        if oid in self._seen or self._emitted >= self.max_items:
            return
        self._seen.add(oid)
        self._emitted += 1
        url = str(node["url"])
        evidence = cfg.get("licenseEvidence", "https://polyhaven.com/license")
        pack = (meta.get("categories") or ["models"])[0]
        yield {
            "id": oid,
            "slug": slug,
            "name": name,
            "category": guess_category(pack, " ".join([name, *meta.get("tags", [])])),
            "archetype": archetype_for(name, " ".join([pack, *meta.get("tags", [])])),
            "license": cfg.get("expectedLicense", "CC0-1.0"),
            "licenseVerified": True,
            "attribution": build_attribution(name, cfg.get("attribution", "Poly Haven"), cfg.get("expectedLicense", "CC0-1.0"), evidence),
            "sourceRepo": cfg.get("namespace", key),
            "format": "gltf",
            "renderable": False,
            "glbMagic": None,
            "sha256": "",
            "bytes": node.get("size") or None,
            "source": {
                "repo": cfg.get("namespace", key),
                "pack": pack,
                "path": f"{asset}/{res}",
                "url": url,
                "commit": "",
                "license": cfg.get("expectedLicense", "CC0-1.0"),
                "licenseEvidence": evidence,
                "attribution": cfg.get("attribution", ""),
                "note": "Poly Haven serves glTF (with .bin + textures); convert to GLB before render.",
            },
        }

    async def parse_smithsonian_search(self, response: Response):
        key, cfg = self._provider_for_url(response.url)
        if key is None:
            return
        try:
            data = self._json(response)
        except Exception:  # noqa: BLE001
            return
        self.license_state[key] = {
            "ok": True,
            "license": cfg.get("expectedLicense", "CC0-1.0"),
            "evidence": cfg.get("licenseEvidence", ""),
            "reason": "provider-policy",
            "attributionRequired": cfg.get("expectedLicense") == "CC-BY-4.0",
        }
        self.api_ready.add(key)
        best: dict[str, dict] = {}
        rank = {"Thumb": 0, "Low": 1, "Medium": 2, "High": 3}
        for row in data.get("rows", []) if isinstance(data, dict) else []:
            content = row.get("content") or {}
            if content.get("file_type") != "glb" or content.get("usage") != "Web3D":
                continue
            uri = content.get("uri")
            model = content.get("model_url") or uri
            if not uri or not model:
                continue
            quality = content.get("quality", "Thumb")
            prev = best.get(model)
            if prev is None or rank.get(quality, 0) < rank.get(prev.get("quality", "Thumb"), 0):
                best[model] = {"uri": uri, "quality": quality, "title": row.get("title") or "", "model": model}
        evidence = cfg.get("licenseEvidence", "https://www.si.edu/openaccess")
        for model in sorted(best):
            if self._emitted >= self.max_items:
                return
            rec = best[model]
            mid = str(rec["model"]).split(":")[-1]
            name = (rec.get("title") or mid.replace("-", " ")).strip()
            slug = slugify(f"{name}-{mid[-6:]}")
            oid = f"{cfg.get('namespace', 'smithsonian')}.{slug}"
            if oid in self._seen:
                continue
            self._seen.add(oid)
            self._emitted += 1
            yield {
                "id": oid,
                "slug": slug,
                "name": name,
                "category": guess_category("smithsonian", name),
                "archetype": archetype_for(name, "artifact vessel tool"),
                "license": cfg.get("expectedLicense", "CC0-1.0"),
                "licenseVerified": True,
                "attribution": build_attribution(name, "Smithsonian Institution", cfg.get("expectedLicense", "CC0-1.0"), evidence),
                "sourceRepo": cfg.get("namespace", key),
                "format": "glb",
                "renderable": True,
                "glbMagic": "glTF",
                "sha256": "",
                "bytes": None,
                "source": {
                    "repo": cfg.get("namespace", key),
                    "pack": "smithsonian-open-access",
                    "path": rec["uri"].split("/")[-1],
                    "url": rec["uri"],
                    "commit": "",
                    "license": cfg.get("expectedLicense", "CC0-1.0"),
                    "licenseEvidence": evidence,
                    "attribution": cfg.get("attribution", ""),
                    "quality": rec["quality"],
                    "modelUrl": rec["model"],
                },
            }

    async def parse_candidate(self, response: Response):
        """Handle a candidate URL from Agent-Reach (GitHub/Reddit/X model link)."""
        text = self._text(response)
        verdict = classify_license_text(text)
        if not verdict["ok"]:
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
            lic = verdict["license"]
            yield {
                "id": oid,
                "slug": slug,
                "name": name.replace("_", " ").replace("-", " "),
                "category": guess_category("candidate", url),
                "archetype": archetype_for(name, url),
                "license": lic,
                "licenseVerified": True,
                "attribution": build_attribution(name, urllib.parse.urlparse(url).netloc, lic, url),
                "sourceRepo": "candidate",
                "format": "glb" if str(url).lower().split("?")[0].endswith(".glb") else "gltf",
                "renderable": str(url).lower().split("?")[0].endswith(".glb"),
                "glbMagic": "glTF" if str(url).lower().split("?")[0].endswith(".glb") else None,
                "sha256": "",
                "bytes": None,
                "source": {
                    "repo": urllib.parse.urlparse(url).netloc,
                    "pack": "candidate",
                    "path": urllib.parse.urlparse(url).path.lstrip("/"),
                    "url": url,
                    "commit": "",
                    "license": lic,
                    "licenseEvidence": evidence,
                    "attribution": build_attribution(name, urllib.parse.urlparse(url).netloc, lic, url),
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
        ns = cfg.get("namespace") or key.split("-")[0]
        license_id = state.get("license") or cfg.get("expectedLicense", "CC0-1.0")
        for entry in self.tree_paths.get(key, []):
            path = entry["path"]
            pack = "unknown"
            if "/glb/" in path:
                pack = path.split("/glb/", 1)[1].split("/")[0]
            elif path.startswith("3d/"):
                pack = path.split("/")[1]
            elif path.startswith("3D Models/"):
                pack = path.split("/")[1]
            if state.get("packs") and pack not in state["packs"]:
                continue
            name = Path(path).stem.replace(".gltf", "").replace("_", " ").replace("-", " ")
            slug = slugify(name)
            oid = f"{ns}.{slugify(pack) if pack != 'unknown' else 'models'}.{slug}"
            url = raw_base + urllib.parse.quote(path)
            if oid in self._seen or url in self._seen:
                continue
            if self._emitted >= self.max_items:
                return
            self._seen.add(oid)
            self._seen.add(url)
            self._emitted += 1
            is_glb = path.lower().endswith(".glb")
            yield {
                "id": oid,
                "slug": slug,
                "name": name,
                "category": guess_category(pack, path),
                "archetype": archetype_for(name, f"{pack} {path}"),
                "license": license_id,
                "licenseVerified": True,
                "attribution": build_attribution(name, cfg.get("attribution", cfg["repo"]), license_id, evidence_url),
                "sourceRepo": cfg["repo"],
                "format": "glb" if is_glb else "gltf",
                "renderable": is_glb,
                "glbMagic": "glTF" if is_glb else None,
                "sha256": "",
                "bytes": entry.get("size") or None,
                "source": {
                    "repo": cfg["repo"],
                    "pack": pack,
                    "path": path,
                    "url": url,
                    "commit": commit,
                    "license": license_id,
                    "licenseEvidence": evidence_url,
                    "attribution": cfg.get("attribution", ""),
                },
            }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Scrapling 3D catalog spider (CC0-1.0 / Public Domain / CC-BY-4.0)")
    ap.add_argument("--out", default="artwork/3d-catalog.json")
    ap.add_argument("--notice", default="NOTICE.md", help="Attribution file (NOTICE.md) updated with CC-BY-4.0 credits")
    ap.add_argument("--candidates", default="", help="File with candidate URLs (one per line) from Agent-Reach")
    ap.add_argument("--crawldir", default=DEFAULT_CRAWLDIR)
    ap.add_argument("--providers-file", default="", help="JSON file with extra provider hooks")
    ap.add_argument("--max-items", type=int, default=8000)
    args = ap.parse_args(argv)

    if args.providers_file:
        load_provider_hooks(args.providers_file)
    for key, cfg in PROVIDER_HOOKS.items():
        if cfg.get("enabled", False) and cfg.get("expectedLicense") not in ALLOWED_LICENSES:
            raise SystemExit(f"provider {key}: expectedLicense {cfg.get('expectedLicense')!r} is not allowed")
    candidates: list[str] = []
    if args.candidates:
        candidates = [ln.strip() for ln in Path(args.candidates).read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]
    elif os.environ.get("NSTY_3D_CANDIDATES"):
        candidates = [ln.strip() for ln in Path(os.environ["NSTY_3D_CANDIDATES"]).read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]

    # GitHub-tree adapters (Quaternius, KayKit, Kenney, NASA) run by default. The HTTP API
    # adapters (Poly Haven, Smithsonian) are enabled with NSTY_3D_API_ADAPTERS=1 so a single
    # throttled upstream API cannot stall the default GitHub-only crawl.
    api_enabled = os.environ.get("NSTY_3D_API_ADAPTERS", "").lower() in ("1", "true", "yes")
    providers = {
        k: (dict(v) if not (v.get("enabled") and v.get("kind") in ("polyhaven", "smithsonian") and not api_enabled) else {**v, "enabled": False, "note": v.get("note", "") + " [enable with NSTY_3D_API_ADAPTERS=1]"})
        for k, v in PROVIDER_HOOKS.items()
    }
    spider = Open3DSpider(crawldir=args.crawldir, providers=providers, candidates=candidates, max_items=args.max_items)
    result = spider.start()
    items = list(result.items)
    # Final gate: never emit an item that fails the strict license policy or lacks attribution for CC-BY.
    gated: list[dict] = []
    rejected = 0
    for item in items:
        lic = item.get("license")
        blob = json.dumps(item.get("source", {}), ensure_ascii=False)
        if lic not in ALLOWED_LICENSES or detect_rejected(blob) is not None:
            rejected += 1
            continue
        if lic == "CC-BY-4.0" and not item.get("attribution"):
            rejected += 1
            continue
        item["licenseVerified"] = True
        item["attributionRequired"] = lic == "CC-BY-4.0"
        gated.append(item)
    items = gated

    sources = []
    for key, cfg in providers.items():
        if not cfg.get("enabled", False):
            continue
        kind = cfg.get("kind", "github")
        repo = cfg.get("repo")
        if kind == "github":
            raw_base = cfg.get("rawBase", "").format(repo=repo or "", commit=spider.commits.get(key, ""))
            state = spider.license_state.get(key, {})
            repo_items = [i for i in items if i.get("source", {}).get("repo") == repo]
            sources.append({
                "id": key,
                "repo": repo,
                "sourceRepo": repo,
                "commit": spider.commits.get(key, ""),
                "license": state.get("license") or cfg.get("expectedLicense"),
                "attribution": cfg.get("attribution", ""),
                "licenseEvidence": raw_base + cfg.get("licenseFile", "LICENSE"),
                "licenseVerified": bool(state.get("ok")),
                "licenseReason": state.get("reason", "not-run"),
                "indexedGlbCount": sum(1 for i in repo_items if i.get("format") == "glb"),
                "indexedModelCount": len(repo_items),
                "indexedPacks": sorted(set(i.get("source", {}).get("pack", "unknown") for i in repo_items)),
                "note": cfg.get("note", ""),
            })
        else:
            src = _safe_api_source(cfg, key)
            ns = cfg.get("namespace")
            src_items = [i for i in items if i.get("sourceRepo") == ns]
            state = spider.license_state.get(key, {})
            src.update({
                "licenseVerified": bool(state.get("ok")),
                "licenseReason": state.get("reason", "not-run"),
                "license": state.get("license") or cfg.get("expectedLicense"),
                "indexedGlbCount": sum(1 for i in src_items if i.get("format") == "glb"),
                "indexedModelCount": len(src_items),
                "indexedPacks": sorted(set(i.get("source", {}).get("pack", "unknown") for i in src_items)),
            })
            sources.append(src)

    catalog = {
        "schemaVersion": 2,
        "generatedBy": "tools/assets/scrapling_3d_spider.py",
        "licenseGate": {
            "allowed": list(ALLOWED_LICENSES),
            "rejected": ["CC-BY-SA", "CC-BY-NC", "CC-BY-ND", "QAL", "AI-generated"],
            "attributionRequired": ["CC-BY-4.0"],
            "attributionFile": args.notice,
        },
        "licensePolicy": "Strict gate: CC0-1.0, Public Domain (NASA/Smithsonian) and CC-BY-4.0 only. CC-BY-SA, CC-BY-NC, QAL and AI-generated catalogs are rejected automatically.",
        "pilotManifest": "artwork/pilot-3d-manifest.json",
        "coreManifest": "artwork/core-50-3d-manifest.json",
        "sources": sources,
        "providerHooks": {k: v for k, v in providers.items() if not v.get("enabled", False)},
        "apiAdaptersEnabled": api_enabled,
        "discoveryFeeds": ["github", "reddit", "x"],
        "totals": {
            "models": len(items),
            "glb": sum(1 for i in items if i.get("format") == "glb"),
            "verifiedSources": sum(1 for s in sources if s["licenseVerified"]),
            "bySource": {s["id"]: s["indexedModelCount"] for s in sources},
        },
        "models": items,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    if args.notice:
        notice_path = Path(args.notice)
        existing = notice_path.read_text(encoding="utf-8") if notice_path.exists() else ""
        notice_path.write_text(render_notice(existing, sources, items), encoding="utf-8")
    print(
        f"scrapling_3d_spider: {len(items)} models ({catalog['totals']['glb']} glb, {rejected} rejected by gate) from "
        f"{catalog['totals']['verifiedSources']} verified source(s) -> {out}; attribution -> {args.notice} "
        f"(crawldir {args.crawldir})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
