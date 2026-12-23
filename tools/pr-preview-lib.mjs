#!/usr/bin/env node
// NSTY-501: pure helpers for the stick PR pack-preview bot (Markdown formatter + atlas byte delta).
// Kept dependency-free so unit tests can import them without Playwright or WASM.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const STICKY_MARKER = '<!-- nsty-pack-preview -->';

export function formatBytes(n) {
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs < 1024) return `${sign}${abs} B`;
  return `${sign}${(abs / 1024).toFixed(2)} KB`;
}

/** Atlas byte delta between the base branch and the PR head. */
export function atlasByteDelta(baseBytes, headBytes) {
  const safeBase = Number.isFinite(baseBytes) && baseBytes > 0 ? baseBytes : 0;
  const safeHead = Number.isFinite(headBytes) && headBytes > 0 ? headBytes : 0;
  const deltaBytes = safeHead - safeBase;
  const deltaPercent = safeBase > 0 ? Math.round((deltaBytes / safeBase) * 1000) / 10 : null;
  return {
    baseBytes: safeBase,
    headBytes: safeHead,
    deltaBytes,
    deltaPercent,
    summary: safeBase > 0
      ? `${formatBytes(deltaBytes)} (${deltaPercent > 0 ? '+' : ''}${deltaPercent}%) — ${formatBytes(safeHead).replace('+', '')} vs ${formatBytes(safeBase).replace('+', '')}`
      : `${formatBytes(deltaBytes)} — base atlas not present`,
  };
}

function listAtlasFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listAtlasFiles(full, out);
    else if (e.name === 'atlas.png') out.push(full.split(path.sep).join('/'));
  }
  return out;
}

/** Sum the Earth (+ core) packed atlas PNG bytes currently on disk under dist/packs. */
export function measureAtlasBytesOnDisk(packsDir = 'dist/packs') {
  const files = listAtlasFiles(packsDir);
  const core = path.join(packsDir, 'core.atlas.png');
  if (fs.existsSync(core)) files.push(core.split(path.sep).join('/'));
  let bytes = 0;
  const entries = [];
  for (const f of files) {
    const size = fs.statSync(f).size;
    bytes += size;
    entries.push({ file: f, bytes: size });
  }
  return { bytes, entries };
}

/** Sum atlas PNG bytes in a git ref (e.g. origin/main) from `git ls-tree -r -l`. */
export function measureAtlasBytesFromGit(ref, packsDir = 'dist/packs') {
  const r = spawnSync('git', ['ls-tree', '-r', '-l', ref, '--', packsDir], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  let bytes = 0;
  for (const line of r.stdout.split('\n')) {
    if (!line.trim()) continue;
    // <mode> <type> <sha> <size>\t<path>
    const m = /^\S+\s+\S+\s+\S+\s+(\d+)\t(.+)$/.exec(line);
    if (!m) continue;
    const [, size, file] = m;
    if (/(^|\/)atlas\.png$/.test(file) || /(^|\/)core\.atlas\.png$/.test(file)) bytes += Number(size);
  }
  return bytes;
}

function metricCell(ok, label) {
  return ok ? `✅ ${label}` : `❌ ${label}`;
}

function formatObjectRow(o) {
  const m = o.metrics ?? {};
  const status = o.ok ? '✅ PASS' : '❌ FAIL';
  const com = m.comOk === undefined ? '—' : metricCell(m.comOk, m.comOk ? 'ok' : 'fail');
  const hulls = m.hullsOk === undefined ? '—' : metricCell(m.hullsOk, m.hullsOk ? 'ok' : 'fail');
  const nan = m.nanOk === undefined ? '—' : metricCell(m.nanOk, m.nanOk ? '0' : 'found');
  const vmax = typeof m.maxSpeed === 'number' ? `${m.maxSpeed.toFixed(2)} m/s` : '—';
  const arena = m.arenaOk === undefined ? '—' : metricCell(m.arenaOk, m.arenaOk ? 'pass' : 'fail');
  return `| \`${o.id}\` | ${status} | ${com} | ${hulls} | ${nan} | ${vmax} | ${arena} |`;
}

/**
 * Format the single sticky PR comment. The body always starts with STICKY_MARKER so
 * re-pushes edit the same comment instead of posting a new one.
 */
export function formatStickyComment({
  objects = [],
  totals = null,
  atlas = null,
  artifacts = {},
  baseRef = 'main',
  headSha = '',
  runUrl = '',
  artifactLinks = {},
} = {}) {
  const passed = totals?.passed ?? objects.filter((o) => o.ok).length;
  const failed = totals?.failed ?? objects.filter((o) => !o.ok).length;
  const count = totals?.objects ?? objects.length;
  const lines = [];
  lines.push(STICKY_MARKER);
  lines.push(`## ${failed ? '❌' : '🧪'} Pack Preview — ${count} object${count === 1 ? '' : 's'} · ${passed} passed${failed ? ` · ${failed} failed` : ''}`);
  lines.push('');
  if (!objects.length) {
    lines.push('_No pack objects were touched by this PR._');
  } else {
    lines.push('| Object | Status | COM | Hulls | NaN | Max speed | 180-tick arena |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const o of objects) lines.push(formatObjectRow(o));
  }
  const failures = objects.filter((o) => !o.ok);
  if (failures.length) {
    lines.push('');
    lines.push('### Failures');
    for (const o of failures) {
      const codes = (o.errors ?? []).map((e) => `\`${e.code}\``).join(', ') || 'unknown failure';
      lines.push(`- \`${o.id}\`: ${codes}`);
      for (const e of o.errors ?? []) lines.push(`  - ${e.where ? `\`${e.where}\`: ` : ''}${e.message}`);
    }
  }
  lines.push('');
  if (atlas) {
    const delta = atlas.summary ?? atlasByteDelta(atlas.baseBytes, atlas.headBytes).summary;
    lines.push(`**Atlas size vs \`${baseRef}\`:** ${delta}`);
  }
  const links = [];
  if (artifactLinks.gif) links.push(`[animated preview (${artifacts.gifFrames ?? '?'} frames, ${formatBytes(artifacts.gifBytes ?? 0).replace('+', '')})](${artifactLinks.gif})`);
  if (artifactLinks.sheet) links.push(`[contact sheet](${artifactLinks.sheet})`);
  if (artifactLinks.summary) links.push(`[summary JSON](${artifactLinks.summary})`);
  if (!links.length && runUrl) links.push(`[run artifacts](${runUrl}#artifacts)`);
  if (links.length) lines.push(`**Preview artifacts:** ${links.join(' · ')}`);
  lines.push('');
  const sha = headSha ? `\`${headSha.slice(0, 7)}\`` : 'this PR';
  lines.push(`_Updated automatically for ${sha}. Re-pushes edit this comment; fork PRs skip posting and upload artifacts only._`);
  return lines.join('\n') + '\n';
}

/** Find the existing sticky comment in a GitHub issue-comments list (null if none). */
export function findStickyComment(comments) {
  if (!Array.isArray(comments)) return null;
  return comments.find((c) => typeof c?.body === 'string' && c.body.trimStart().startsWith(STICKY_MARKER)) ?? null;
}
