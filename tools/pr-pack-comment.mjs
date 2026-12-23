#!/usr/bin/env node
// NSTY-501: post or update the single sticky PR pack-preview comment.
// Fork-safe: skips posting when the PR comes from a fork or no write token exists.
import fs from 'node:fs';
import { formatStickyComment, findStickyComment, STICKY_MARKER } from './pr-preview-lib.mjs';

const token = process.env.GITHUB_TOKEN || '';
const repo = process.env.GITHUB_REPOSITORY || '';
const prNumber = process.env.PR_NUMBER || '';
const isFork = process.env.IS_FORK === 'true';
const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
const runId = process.env.GITHUB_RUN_ID || '';
const summaryPath = process.env.SUMMARY_PATH || 'artifacts/pr-preview-summary.json';

function skip(reason) {
  console.log(`pr-pack-comment: skipped (${reason}) — artifacts uploaded only`);
  process.exit(0);
}
if (isFork) skip('untrusted fork PR');
if (!token) skip('no GITHUB_TOKEN');
if (!repo || !prNumber) skip('missing GITHUB_REPOSITORY or PR_NUMBER');
if (!fs.existsSync(summaryPath)) skip('no summary at ' + summaryPath);

const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
const apiBase = `https://api.github.com/repos/${repo}`;
const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'content-type': 'application/json',
  'user-agent': 'nsty-pack-preview-bot',
};

async function api(pathname, init = {}) {
  const res = await fetch(apiBase + pathname, { ...init, headers });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${pathname} -> ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
  return res.status === 204 ? null : res.json();
}

try {
  const runUrl = runId ? `${server}/${repo}/actions/runs/${runId}` : '';
  const artifactLinks = {};
  if (runId) {
    try {
      const arts = await api(`/actions/runs/${runId}/artifacts?per_page=100`);
      for (const a of arts?.artifacts ?? []) {
        const url = `${server}/${repo}/actions/runs/${runId}/artifacts/${a.id}`;
        if (a.name === 'pack-preview-animated') artifactLinks.gif = url;
        if (a.name === 'pack-preview-contact-sheet') {
          artifactLinks.sheet = url;
          artifactLinks.summary = url;
        }
      }
    } catch { /* fall back to the run artifacts page */ }
  }
  const body = formatStickyComment({
    objects: summary.objects,
    totals: summary.totals,
    atlas: summary.atlas,
    artifacts: summary.artifacts,
    baseRef: summary.baseRef ?? process.env.BASE_REF ?? 'main',
    headSha: summary.headSha ?? process.env.HEAD_SHA ?? '',
    runUrl,
    artifactLinks,
  });
  if (!body.startsWith(STICKY_MARKER)) throw new Error('formatter dropped sticky marker');

  const comments = await api(`/issues/${prNumber}/comments?per_page=100`);
  const existing = findStickyComment(comments);
  if (existing) {
    await api(`/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
    console.log(`pr-pack-comment: updated sticky comment ${existing.id} on PR #${prNumber}`);
  } else {
    const created = await api(`/issues/${prNumber}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
    console.log(`pr-pack-comment: created sticky comment ${created?.id} on PR #${prNumber}`);
  }
} catch (e) {
  // Never fail the PR check because the comment could not be posted (read-only fork tokens, API hiccups).
  console.warn('pr-pack-comment: comment skipped — ' + (e?.message || e));
  process.exit(0);
}
