#!/usr/bin/env python3
"""Strict CC0 3D manifest gate for the pilot pack.

Verifies, for every object in artwork/pilot-3d-manifest.json:
  * license == CC0-1.0 (both object license and source.license)
  * source repository is on the CC0 audit allowlist
  * the license evidence URL exists and declares CC0 for the source pack
  * the .glb URL returns HTTP 200
  * the payload starts with the glTF binary magic bytes "glTF"
  * SHA-256 and byte length match the manifest

Optionally saves verified payloads as <slug>.glb for the Blender renderer.

Usage:
  python tools/assets/validate_3d_manifest.py \
      --manifest artwork/pilot-3d-manifest.json \
      --download-dir .cache/pilot-3d/glb \
      --report artifacts/pilot-3d-validation.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ALLOWED_REPOS = {
    "trebeljahr/quaternius-showcase": "quaternius",
    "KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0": "kaykit",
    "KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0": "kaykit",
}
ALLOWED_CATEGORIES = {
    "quadruped/animal",
    "wheeled/vehicle",
    "rigid_solid",
    "rigid_breakable",
    "nature/planet",
}
GLB_MAGIC = b"glTF"
USER_AGENT = "nsty-asset-factory/1.0 (+CC0 manifest validator)"


def http_get(url: str, timeout: int = 60):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


def fetch_text(url: str, timeout: int = 60) -> str:
    status, body = http_get(url, timeout)
    if status != 200:
        raise ValueError(f"HTTP {status} for {url}")
    return body.decode("utf-8", errors="replace")


def check_license_evidence(source: dict, cache: dict) -> tuple[bool, str]:
    evidence_url = str(source.get("licenseEvidence", ""))
    repo = str(source.get("repo", ""))
    kind = ALLOWED_REPOS.get(repo)
    if not evidence_url.startswith("https://raw.githubusercontent.com/"):
        return False, f"licenseEvidence must be a pinned raw GitHub URL, got {evidence_url!r}"
    if evidence_url not in cache:
        try:
            cache[evidence_url] = fetch_text(evidence_url)
        except Exception as exc:  # noqa: BLE001 - report as validation failure
            cache[evidence_url] = None
            cache[evidence_url + "#error"] = str(exc)
    text = cache[evidence_url]
    if text is None:
        return False, f"could not fetch license evidence {evidence_url}: {cache.get(evidence_url + '#error')}"
    if kind == "quaternius":
        pack = str(source.get("pack", ""))
        rows = re.findall(r"^\|\s*`?([^`|]+)`?\s*\|[^|]*\|\s*([^|]+?)\s*\|", text, flags=re.M)
        licenses = {m.group(1).strip(): m.group(2).strip() for m in (re.match(r"^\|\s*`?([^`|]+)`?\s*\|[^|]*\|\s*([^|]+?)\s*\|", line) for line in text.splitlines()) if m}
        del rows
        if licenses.get(pack) != "CC0-1.0":
            return False, f"LICENSES.md does not list pack {pack!r} as CC0-1.0 (got {licenses.get(pack)!r})"
        return True, f"LICENSES.md lists {pack} as CC0-1.0"
    # KayKit: LICENSE.txt must state Creative Commons Zero / CC0.
    if "Creative Commons Zero" not in text and "CC0-1.0" not in text and "CC0" not in text:
        return False, "LICENSE.txt has no CC0 declaration"
    if "CC0" not in text:
        return False, "LICENSE.txt has no CC0 marker"
    return True, "LICENSE.txt declares Creative Commons Zero (CC0)"


def validate(manifest_path: Path, download_dir: Path | None, report_path: Path | None, timeout: int, expected_count: int) -> dict:
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    objects = doc.get("objects")
    errors: list[str] = []
    results: list[dict] = []
    if doc.get("schemaVersion") != 1:
        errors.append("manifest schemaVersion must be 1")
    if not isinstance(objects, list) or not objects:
        errors.append("manifest.objects must be a non-empty list")
        objects = []
    if expected_count and len(objects) != expected_count:
        errors.append(f"manifest must contain {expected_count} objects, got {len(objects)}")
    if doc.get("count") != len(objects):
        errors.append(f"manifest.count ({doc.get('count')}) must equal objects length ({len(objects)})")
    if doc.get("licensePolicy", "").find("CC0-1.0") < 0:
        errors.append("manifest.licensePolicy must state CC0-1.0")

    seen_ids: set[str] = set()
    evidence_cache: dict[str, str | None] = {}
    if download_dir is not None:
        download_dir.mkdir(parents=True, exist_ok=True)

    for i, obj in enumerate(objects):
        where = f"objects[{i}]"
        slug = str(obj.get("slug", "")).strip()
        oid = str(obj.get("id", ""))
        src = obj.get("source") if isinstance(obj.get("source"), dict) else {}
        local_errors: list[str] = []
        if not re.fullmatch(r"[a-z0-9-]+", slug):
            local_errors.append("slug must match [a-z0-9-]+")
        if not oid.startswith("pilot3d."):
            local_errors.append(f"id must use pilot3d. namespace, got {oid!r}")
        if oid in seen_ids:
            local_errors.append(f"duplicate id {oid!r}")
        seen_ids.add(oid)
        if obj.get("license") != "CC0-1.0":
            local_errors.append(f"object license must be CC0-1.0, got {obj.get('license')!r}")
        if src.get("license") != "CC0-1.0":
            local_errors.append(f"source.license must be CC0-1.0, got {src.get('license')!r}")
        if obj.get("category") not in ALLOWED_CATEGORIES:
            local_errors.append(f"category must be one of {sorted(ALLOWED_CATEGORIES)}, got {obj.get('category')!r}")
        repo = str(src.get("repo", ""))
        if repo not in ALLOWED_REPOS:
            local_errors.append(f"source repo {repo!r} is not on the CC0 audit allowlist")
        url = str(src.get("url", ""))
        if not url.startswith("https://raw.githubusercontent.com/"):
            local_errors.append(f"source.url must be a pinned raw GitHub URL, got {url!r}")
        if str(src.get("commit", "")) and src.get("commit") not in url:
            local_errors.append("source.url is not pinned to source.commit")
        if not str(src.get("licenseEvidence", "")).startswith("https://raw.githubusercontent.com/"):
            local_errors.append("source.licenseEvidence must be a pinned raw GitHub URL")

        evidence_note = ""
        if repo in ALLOWED_REPOS:
            ok_ev, evidence_note = check_license_evidence(src, evidence_cache)
            if not ok_ev:
                local_errors.append(evidence_note)

        status = 0
        got_sha = ""
        got_magic = ""
        got_bytes = 0
        if not local_errors:
            try:
                status, data = http_get(url, timeout)
                got_bytes = len(data)
                got_magic = data[:4].decode("latin-1")
                got_sha = hashlib.sha256(data).hexdigest()
                if status != 200:
                    local_errors.append(f"HTTP {status} (expected 200)")
                if data[:4] != GLB_MAGIC:
                    local_errors.append(f"bad glTF magic: {data[:4]!r}")
                if got_sha != obj.get("sha256"):
                    local_errors.append(f"SHA-256 mismatch: manifest {obj.get('sha256')} != downloaded {got_sha}")
                if "bytes" in obj and got_bytes != obj["bytes"]:
                    local_errors.append(f"byte length mismatch: manifest {obj['bytes']} != downloaded {got_bytes}")
                if obj.get("glbMagic") not in (None, "glTF"):
                    local_errors.append(f"manifest glbMagic must be 'glTF', got {obj.get('glbMagic')!r}")
                if not local_errors and download_dir is not None:
                    target = download_dir / f"{slug}.glb"
                    target.write_bytes(data)
            except urllib.error.HTTPError as exc:
                local_errors.append(f"HTTP {exc.code} for {url}")
            except Exception as exc:  # noqa: BLE001 - report as validation failure
                local_errors.append(f"download failed for {url}: {exc}")
        if local_errors:
            errors.extend(f"{oid or where}: {msg}" for msg in local_errors)
        results.append(
            {
                "id": oid,
                "slug": slug,
                "license": obj.get("license"),
                "sourceRepo": repo,
                "url": url,
                "httpStatus": status,
                "glbMagic": got_magic,
                "bytes": got_bytes,
                "sha256": got_sha,
                "licenseEvidence": evidence_note,
                "ok": not local_errors,
                "errors": local_errors,
            }
        )

    report = {
        "schemaVersion": 1,
        "manifest": str(manifest_path),
        "expectedCount": expected_count,
        "checked": len(results),
        "passed": sum(1 for r in results if r["ok"]),
        "failed": len(results) - sum(1 for r in results if r["ok"]),
        "ok": not errors,
        "errors": errors,
        "objects": results,
    }
    if report_path is not None:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Validate a CC0-1.0 .glb pilot manifest")
    ap.add_argument("--manifest", default="artwork/pilot-3d-manifest.json")
    ap.add_argument("--download-dir", default="", help="Optional directory to save verified <slug>.glb files")
    ap.add_argument("--report", default="", help="Optional JSON report path")
    ap.add_argument("--timeout", type=int, default=60)
    ap.add_argument("--expected-count", type=int, default=10)
    args = ap.parse_args(argv)
    report = validate(
        Path(args.manifest),
        Path(args.download_dir) if args.download_dir else None,
        Path(args.report) if args.report else None,
        args.timeout,
        args.expected_count,
    )
    for obj in report["objects"]:
        if obj["ok"]:
            print(f"ok {obj['id']}: CC0-1.0, glTF magic, SHA-256 {obj['sha256'][:12]}…, HTTP {obj['httpStatus']}, {obj['bytes']} bytes")
        else:
            for err in obj["errors"]:
                print(f"FAIL {err}")
    for err in report["errors"]:
        print(f"FAIL {err}")
    if report["ok"]:
        print(
            f"validate_3d_manifest ok: {report['checked']}/{report['expectedCount']} CC0-1.0 .glb objects "
            "verified (HTTP 200, glTF magic, SHA-256, license evidence)"
        )
        return 0
    print(f"validate_3d_manifest FAILED: {len(report['errors'])} error(s)")
    return 1


if __name__ == "__main__":
    sys.exit(main())
