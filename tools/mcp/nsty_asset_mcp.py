#!/usr/bin/env python3
"""Lightweight local MCP server (stdio JSON-RPC 2.0) for agent-native asset creation.

Exposes 4 tools so any coding agent (Claude Code, Codex, Cursor, OpenClaw, ...) can add
license-verified objects or country packs in one prompt:

  * search_3d_catalog        - search artwork/3d-catalog.json + Core 50 + India manifests
  * preview_noun_resolution  - resolve a concrete noun through the lazy WordNet layer
  * validate_pack_manifest   - strict license gate + Schema v1 checks for an object JSON
  * compile_pack             - compile a rendered 3D pack dir into dist/packs/<id>

Run:  python tools/mcp/nsty_asset_mcp.py            (MCP stdio transport)
Test: python tools/mcp/nsty_asset_mcp.py --selftest
No third-party dependencies. Work is always confined to the repository root.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "assets"))
from license_gate import ALLOWED_LICENSES, classify_license_text, detect_rejected, slugify  # noqa: E402

SERVER_INFO = {"name": "nsty-asset-mcp", "version": "1.0.0"}
PROTOCOL_VERSION = "2024-11-05"

TOOLS = [
    {
        "name": "search_3d_catalog",
        "description": "Search the unified license-verified 3D catalog (Quaternius, KayKit, Kenney, NASA, Poly Haven, Smithsonian) and the Core 50 + India kitbash manifests. Returns matching ids, licenses, attributions, archetypes and source paths.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Name/id/archetype keywords (e.g. 'lantern', 'charpai', 'quadruped')"},
                "license": {"type": "string", "enum": list(ALLOWED_LICENSES), "description": "Optional exact license filter"},
                "archetype": {"type": "string", "description": "Optional archetype filter (e.g. container, wheeled, foliage)"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10},
            },
            "required": ["query"],
        },
    },
    {
        "name": "preview_noun_resolution",
        "description": "Resolve concrete English nouns through the lazy WordNet inheritance layer (10,240 compiled nouns + deterministic keyword fallback). Returns baseId, paletteTint, scale, extraTags, materialOverride and whether the word came from the lexicon.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "nouns": {"oneOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}], "description": "One noun or a list of nouns"},
            },
            "required": ["nouns"],
        },
    },
    {
        "name": "validate_pack_manifest",
        "description": "Validate a pack/object JSON file against the strict license gate (CC0-1.0 / Public Domain / CC-BY-4.0; rejects SA/NC/QAL/AI) and Schema v1 required fields. CC-BY-4.0 requires attribution.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Repo-relative path to an objects.json array, a single object, or a pack manifest"},
            },
            "required": ["path"],
        },
    },
    {
        "name": "compile_pack",
        "description": "Compile a rendered 3D pack directory (<pack>/manifest.json, objects.json, renders/*.png + *.rig.json) into dist/packs/<name>/ with atlas.png, atlas.json, atlas.bin and pack.json using tools/assets/build_pilot_pack.mjs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "packDir": {"type": "string", "description": "Repo-relative input pack dir (e.g. artifacts/core-3d-pack/core-3d)"},
                "outDir": {"type": "string", "description": "Repo-relative output dir (default dist/packs/<basename>)"},
                "reportPath": {"type": "string", "description": "Repo-relative report JSON path (optional)"},
            },
            "required": ["packDir"],
        },
    },
]


def _inside_repo(rel: str) -> Path:
    if not rel or Path(rel).is_absolute():
        raise ValueError("path must be repo-relative")
    p = (ROOT / rel).resolve()
    if ROOT != p and ROOT not in p.parents:
        raise ValueError("path escapes repository root")
    return p


def _load_json(rel: str):
    p = _inside_repo(rel)
    return json.loads(p.read_text(encoding="utf-8"))


def _catalog_models() -> list[dict]:
    models: list[dict] = []
    catalog = ROOT / "artwork/3d-catalog.json"
    if catalog.exists():
        doc = json.loads(catalog.read_text(encoding="utf-8"))
        for m in doc.get("models", []):
            models.append({
                "id": m.get("id"), "name": m.get("name"), "license": m.get("license"),
                "licenseVerified": m.get("licenseVerified"), "attribution": m.get("attribution"),
                "archetype": m.get("archetype"), "category": m.get("category"),
                "sourceRepo": m.get("sourceRepo") or (m.get("source") or {}).get("repo"),
                "path": (m.get("source") or {}).get("path"), "kind": "catalog",
            })
    for rel, kind in (("artwork/core-50-3d-manifest.json", "core-50"), ("artwork/india-kitbash-3d-manifest.json", "india-kitbash"), ("artwork/pilot-3d-manifest.json", "pilot-3d")):
        p = ROOT / rel
        if not p.exists():
            continue
        doc = json.loads(p.read_text(encoding="utf-8"))
        for m in doc.get("objects", []):
            models.append({
                "id": m.get("id"), "coreId": m.get("coreId"), "name": m.get("name"), "license": m.get("license"),
                "licenseVerified": m.get("licenseVerified"), "attribution": m.get("attribution"),
                "archetype": m.get("archetype"), "category": m.get("category"),
                "sourceRepo": m.get("sourceRepo") or (m.get("source") or {}).get("repo"),
                "path": (m.get("source") or {}).get("path") or (f"recipe:{m.get('recipe')}" if m.get("recipe") else None),
                "recipe": m.get("recipe"), "kind": kind,
            })
    return models


def tool_search(args: dict) -> dict:
    query = str(args.get("query", "")).strip().lower()
    lic = args.get("license")
    arch = str(args.get("archetype", "")).strip().lower()
    limit = max(1, min(50, int(args.get("limit", 10))))
    terms = [t for t in query.replace("-", " ").split() if t]
    hits = []
    for m in _catalog_models():
        blob = " ".join(str(m.get(k) or "") for k in ("id", "coreId", "name", "archetype", "category", "sourceRepo", "path", "recipe", "kind")).lower()
        if terms and not all(t in blob for t in terms):
            continue
        if lic and m.get("license") != lic:
            continue
        if arch and str(m.get("archetype") or "").lower() != arch:
            continue
        if m.get("licenseVerified") is not True:
            continue
        hits.append(m)
    hits.sort(key=lambda m: (m.get("id") or ""))
    return {"query": query, "total": len(hits), "results": hits[:limit]}


def tool_preview(args: dict) -> dict:
    nouns = args.get("nouns", [])
    if isinstance(nouns, str):
        nouns = [nouns]
    if not isinstance(nouns, list) or not nouns:
        raise ValueError("nouns must be a non-empty string or list")
    script = ROOT / "tools" / "lexicon" / "resolve.mjs"
    proc = subprocess.run(["node", str(script), *[str(n) for n in nouns][:50]], cwd=ROOT, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "resolve.mjs failed")
    resolved = json.loads(proc.stdout)
    return {"count": len(resolved), "resolved": resolved}


def _validate_object(obj: dict, where: str, errors: list[str]) -> None:
    if not isinstance(obj, dict):
        errors.append(f"{where}: object must be a dict")
        return
    oid = obj.get("id")
    if not isinstance(oid, str) or "." not in oid:
        errors.append(f"{where}: id must be namespaced '<namespace>.<name>'")
    lic = obj.get("license")
    if lic not in ALLOWED_LICENSES:
        errors.append(f"{where}: license {lic!r} is not allowed (allowed: {', '.join(ALLOWED_LICENSES)})")
    for key, val in obj.items():
        if isinstance(val, str):
            tag = detect_rejected(f"{key}:{val}")
            if tag:
                errors.append(f"{where}: rejected marker {tag} in field {key}")
    if lic == "CC-BY-4.0" and not obj.get("attribution"):
        errors.append(f"{where}: CC-BY-4.0 requires an attribution string")
    if lic in ALLOWED_LICENSES and obj.get("licenseVerified") is False:
        errors.append(f"{where}: licenseVerified is false")
    if "parts" in obj and (not isinstance(obj["parts"], list) or not obj["parts"]):
        errors.append(f"{where}: parts must be a non-empty list")
    if "traits" in obj and not isinstance(obj["traits"], list):
        errors.append(f"{where}: traits must be a list")


def tool_validate(args: dict) -> dict:
    rel = str(args.get("path", ""))
    doc = _load_json(rel)
    errors: list[str] = []
    license_summary: dict = {}
    attribution_errors: list[str] = []

    def scan_license_texts(value) -> None:
        if isinstance(value, str):
            res = classify_license_text(value)
            if res["ok"]:
                license_summary[res["license"]] = license_summary.get(res["license"], 0) + 1
        elif isinstance(value, dict):
            for v in value.values():
                scan_license_texts(v)
        elif isinstance(value, list):
            for v in value:
                scan_license_texts(v)

    if isinstance(doc, list):
        if not doc:
            errors.append(f"{rel}: empty objects array")
        for i, obj in enumerate(doc):
            _validate_object(obj, f"{rel}[{i}]", errors)
    elif isinstance(doc, dict) and isinstance(doc.get("objects"), list):
        for i, obj in enumerate(doc["objects"]):
            _validate_object(obj, f"{rel}.objects[{i}]", errors)
        for s in doc.get("sources", []):
            if isinstance(s, dict) and s.get("license") not in ALLOWED_LICENSES:
                errors.append(f"{rel}: source {s.get('id')!r} license {s.get('license')!r} not allowed")
    else:
        _validate_object(doc, rel, errors)
        license_summary[doc.get("license")] = 1
    if doc.get("attributionRequired") if isinstance(doc, dict) else False:
        if not doc.get("attributions"):
            attribution_errors.append(f"{rel}: attributionRequired=true but attributions[] is empty")
    return {"path": rel, "ok": not errors and not attribution_errors, "errors": errors + attribution_errors, "licensesSeen": license_summary, "allowed": list(ALLOWED_LICENSES)}


def tool_compile(args: dict) -> dict:
    pack_dir = str(args.get("packDir", ""))
    pdir = _inside_repo(pack_dir)
    if not (pdir / "manifest.json").exists() or not (pdir / "objects.json").exists():
        raise ValueError(f"{pack_dir}: needs manifest.json and objects.json")
    name = pdir.name
    out_dir = str(args.get("outDir") or f"dist/packs/{name}")
    _inside_repo(out_dir)
    report = str(args.get("reportPath") or f"artifacts/{name}-report.json")
    _inside_repo(report)
    script = ROOT / "tools" / "assets" / "build_pilot_pack.mjs"
    proc = subprocess.run(
        ["node", str(script), "--pack", str(pdir.relative_to(ROOT)), "--out", out_dir, "--report", report],
        cwd=ROOT, capture_output=True, text=True, timeout=300,
    )
    return {"ok": proc.returncode == 0, "packDir": pack_dir, "outDir": out_dir, "reportPath": report, "stdout": proc.stdout.strip()[-2000:], "stderr": proc.stderr.strip()[-2000:]}


HANDLERS = {
    "search_3d_catalog": tool_search,
    "preview_noun_resolution": tool_preview,
    "validate_pack_manifest": tool_validate,
    "compile_pack": tool_compile,
}


def handle_rpc(msg: dict) -> dict | None:
    method = msg.get("method")
    mid = msg.get("id")
    if method == "notifications/initialized" or method == "notifications/cancelled":
        return None
    if method == "initialize":
        result = {"protocolVersion": PROTOCOL_VERSION, "capabilities": {"tools": {}}, "serverInfo": SERVER_INFO}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        params = msg.get("params") or {}
        name = params.get("name")
        fn = HANDLERS.get(name)
        if fn is None:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": f"unknown tool {name!r}"}}
        try:
            payload = fn(params.get("arguments") or {})
            result = {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}], "isError": False}
        except Exception as exc:  # noqa: BLE001 - report tool failure to the agent
            result = {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(exc)})}], "isError": True}
    else:
        if mid is None:
            return None
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def serve() -> int:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = handle_rpc(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


def selftest() -> int:
    init = handle_rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert init and init["result"]["serverInfo"]["name"] == "nsty-asset-mcp"
    listed = handle_rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = [t["name"] for t in listed["result"]["tools"]]
    assert names == ["search_3d_catalog", "preview_noun_resolution", "validate_pack_manifest", "compile_pack"], names
    r = tool_search({"query": "lantern", "limit": 5})
    assert r["total"] >= 1 and all(x["licenseVerified"] for x in r["results"]), r
    r = tool_preview({"nouns": ["panther", "barstool", "sapling", "boulder", "goblet", "scooter", "lantern"]})
    assert len(r["resolved"]) == 7 and all(x["baseId"] for x in r["resolved"])
    v = tool_validate({"path": "artwork/core-50-3d-manifest.json"})
    assert v["ok"], v["errors"][:3]
    bad = {"id": "x.bad", "license": "CC-BY-NC-4.0", "parts": [{"part": "x.y"}], "traits": []}
    errs: list[str] = []
    _validate_object(bad, "inline", errs)
    assert errs, "bad license must fail"
    print(f"MCP self-test ok: 4 tools, search hit {r['resolved'][0]['word']}->{r['resolved'][0]['baseId']}, validate ok, license gate rejects NC")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="No Such Thing Yet asset MCP server")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    sys.exit(selftest() if args.selftest else serve())
