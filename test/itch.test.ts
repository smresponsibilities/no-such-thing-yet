import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

// Build the relative-base itch bundle.
const build = spawnSync(process.execPath, ['tools/build-itch.mjs'], { encoding: 'utf8' });
assert.equal(build.status, 0, 'build-itch failed: ' + build.stdout + build.stderr);
assert.ok(fs.existsSync('dist-itch.zip'), 'dist-itch.zip exists');

// Unzip into a nested temp directory and serve over static HTTP.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-itch-'));
const nested = path.join(tmp, 'sub', 'path');
fs.mkdirSync(nested, { recursive: true });
let unzip = spawnSync('unzip', ['-q', '-o', path.resolve('dist-itch.zip'), '-d', nested], { encoding: 'utf8' });
if (unzip.error && (unzip.error as any).code === 'ENOENT') {
  unzip = spawnSync('tar', ['-xf', path.resolve('dist-itch.zip'), '-C', nested], { encoding: 'utf8' });
}
assert.equal(unzip.status, 0, 'unzip failed: ' + (unzip.stderr || unzip.error?.message));
assert.ok(fs.existsSync(path.join(nested, 'index.html')));
assert.ok(fs.existsSync(path.join(nested, 'dist', 'main.js')));
assert.ok(fs.existsSync(path.join(nested, 'dist', 'core.js')));

const html = fs.readFileSync(path.join(nested, 'index.html'), 'utf8');
assert.ok(!/(?:src|href)="\/no-such-thing-yet\//.test(html), 'no hardcoded /no-such-thing-yet/ asset path in bundle HTML');
assert.ok(!/(?:src|href)="\//.test(html), 'no root-absolute asset paths');
assert.ok(html.includes('touch-action:none'), 'canvas keeps touch-action:none');
assert.ok(html.includes('name="viewport"'), 'viewport meta present');

const server = http.createServer((req: any, res: any) => {
  const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  const file = path.join(tmp, rel);
  if (!file.startsWith(tmp) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
  res.writeHead(200, { 'content-type': type }); res.end(fs.readFileSync(file));
});
await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port;
const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"#]+)"/g)].map(m => m[1].slice(2));
assert.ok(refs.includes('dist/main.js'), 'index.html references ./dist/main.js');
for (const rel of refs) {
  const resp = await fetch(`http://127.0.0.1:${port}/sub/path/${rel}`);
  assert.equal(resp.status, 200, `200 for nested ${rel} (got ${resp.status})`);
  assert.ok((await resp.text()).length > 0, `non-empty ${rel}`);
}
// Simulate the itch.io iframe path: the bundle sits in a sub-directory.
const indexResp = await fetch(`http://127.0.0.1:${port}/sub/path/index.html`);
assert.equal(indexResp.status, 200);
assert.ok((await indexResp.text()).includes('No Such Thing Yet'));
server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('ok itch: dist-itch.zip unzips to nested path, relative refs serve 200 with zero missing assets');
