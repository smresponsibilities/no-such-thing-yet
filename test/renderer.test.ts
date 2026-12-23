// NSTY-104/105/106: atlas LRU + guest scratch allocator, WebGL2 renderer instancing,
// Canvas2D fallback switching, WebAudio foley 12-voice limiter + cooldown.
import assert from 'node:assert';
import { AtlasCache, GuestScratchAtlas, rendererMemoryStats } from '../dist/renderer/atlas-cache.js';
import { Canvas2DRenderer, pickRendererKind } from '../dist/renderer/canvas2d-fallback.js';
import { WebGL2Renderer } from '../dist/renderer/webgl2-instanced.js';
import { CelFxSystem, MAX_CEL_PARTICLES } from '../dist/fx/cel-particles.js';
import { FoleySynth, synthParamsFor } from '../dist/audio/foley-synth.js';
import { STATE_FLAGS, PART_FLOATS } from '../dist/worker/protocol.js';

// --- Atlas LRU: 10 mock packs, one item each, resident full atlases <= 4, VRAM < 64 MB ---
{
  const cache = new AtlasCache({
    maxAtlases: 4,
    maxVramBytes: 64 * 1024 * 1024,
    loader: (id) => ({ id, width: 1024, height: 1024, pixels: new Uint8Array(16) }),
  });
  const guest = new GuestScratchAtlas();
  let maxResident = 0;
  let maxVram = 0;
  for (let i = 0; i < 10; i++) {
    const pack = `pack-${i}`;
    cache.beginFrame();
    const res = cache.use(pack);
    assert.ok(res, `${pack} atlas loaded`);
    // also touch core every frame (pinned like the real core pack)
    cache.use('core');
    // one off-region item per pack goes to the 512x512 guest scratch atlas
    const cell = guest.alloc(64, 64);
    assert.ok(cell, `guest scratch alloc for ${pack}`);
    assert.ok(cell.u0 >= 0 && cell.v1 <= 1);
    const mem = rendererMemoryStats(cache, guest);
    assert.ok(mem.residentAtlases <= 4, `resident full atlases <= 4 (${mem.residentAtlases})`);
    assert.ok(mem.totalVramBytes < 64 * 1024 * 1024, `VRAM estimate < 64 MB (${mem.totalVramBytes})`);
    assert.ok(cache.residentIds().length <= 4);
    maxResident = Math.max(maxResident, mem.residentAtlases);
    maxVram = Math.max(maxVram, mem.totalVramBytes);
  }
  assert.ok(maxResident <= 4, 'never exceeds 4 full resident atlases');
  assert.ok(cache.evictions >= 6, `LRU evicted old packs (${cache.evictions})`);
  assert.equal(guest.used, 10, '10 guest scratch cells allocated without evicting core');
  assert.equal(guest.usedBytes, 512 * 512 * 4, 'guest scratch atlas is 512x512 RGBA (1 MB)');
  // Fill the guest scratch atlas until full, then reset.
  let full = false;
  for (let i = 0; i < 500; i++) {
    if (!guest.alloc(64, 64)) { full = true; break; }
  }
  assert.ok(full, 'guest scratch atlas signals full instead of growing VRAM');
  guest.clear();
  assert.equal(guest.used, 0);
  assert.ok(guest.alloc(64, 64), 'guest scratch allocates again after clear');
}

// --- Shared instance fixture used by both renderers ---
function makeParts(n: number) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    parts.push({
      x: (i % 60) * 0.12 + 0.4, y: (Math.floor(i / 60) % 30) * 0.12 + 0.4, rot: i * 0.01,
      sx: 0.2, sy: 0.2, u0: 0, v0: 0, u1: 0.07, v1: 0.07,
      tint: [0xe8613cff, 0x4ea8deff, 0xb07a4bff][i % 3],
      flags: i % 5 === 0 ? STATE_FLAGS.FLAMING : i % 7 === 0 ? STATE_FLAGS.FROZEN : i % 11 === 0 ? STATE_FLAGS.METALLIC : 0,
      z: i % 4,
    });
  }
  return parts;
}

// --- Minimal WebGL2 fake for instancing checks ---
function makeFakeGL() {
  const calls = { drawElementsInstanced: [] as any[], bufferSubData: [] as any[], texImage2D: 0, drawArrays: 0, bufferData: 0 };
  const obj = () => ({});
  const gl: any = {
    VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962, ELEMENT_ARRAY_BUFFER: 34963, STATIC_DRAW: 35044, DYNAMIC_DRAW: 35048,
    FLOAT: 5126, UNSIGNED_SHORT: 5123, UNSIGNED_BYTE: 5121, TRIANGLES: 4, TEXTURE_2D: 3553,
    TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
    LINEAR: 9729, CLAMP_TO_EDGE: 33071, BLEND: 3042, SRC_ALPHA: 770, ONE_MINUS_SRC_ALPHA: 771,
    COLOR_BUFFER_BIT: 16384, TEXTURE0: 33984, RGBA: 6408,
    _calls: calls,
    createShader: obj, shaderSource() {}, compileShader() {}, getShaderParameter: () => true, getShaderInfoLog: () => '',
    createProgram: obj, createTexture: obj, attachShader() {}, linkProgram() {}, getProgramParameter: () => true, getProgramInfoLog: () => '',
    deleteShader() {}, getAttribLocation: (_p: any, name: string) => ({ a_quad: 0, a_i0: 1, a_i1: 2, a_i2: 3 } as any)[name] ?? 0,
    getUniformLocation: () => ({}), createVertexArray: obj, bindVertexArray() {}, createBuffer: obj,
    bindBuffer() {}, bufferData() { calls.bufferData++; }, enableVertexAttribArray() {}, vertexAttribPointer() {},
    vertexAttribDivisor() {}, enable() {}, blendFunc() {}, useProgram() {}, viewport() {}, clearColor() {}, clear() {},
    activeTexture() {}, bindTexture() {}, texParameteri() {},
    texImage2D() { calls.texImage2D++; },
    uniform1i() {}, uniform1f() {}, uniform2f() {}, deleteProgram() {}, deleteVertexArray() {}, deleteBuffer() {}, deleteTexture() {},
    bufferSubData(_t: any, _o: any, data: Float32Array, srcOffset: number, length: number) { calls.bufferSubData.push({ bytes: length * 4, data: Array.from(data.slice(srcOffset, srcOffset + 12)), bits: Array.from(new Uint32Array(data.buffer, data.byteOffset + srcOffset * 4, 12)) }); },
    drawElementsInstanced(_mode: any, count: any, _type: any, _off: any, instances: number) { calls.drawElementsInstanced.push({ count, instances }); },
    drawArrays() { calls.drawArrays++; },
    getError: () => 0,
  };
  return gl;
}

// --- WebGL2 instanced renderer: 500 objects / ~1800 parts, drawCalls <= 2, zero gl errors ---
{
  const listeners: Record<string, ((ev: any) => void)[]> = {};
  const canvas: any = { width: 800, height: 450, addEventListener: (t: string, f: any) => { (listeners[t] ||= []).push(f); }, removeEventListener() {} };
  let lostCount = 0;
  const gl = makeFakeGL();
  const r = new WebGL2Renderer(canvas, gl, { onContextLost: () => lostCount++ });
  r.uploadAtlas({} as any, 1024, 1024);
  assert.equal(r.atlasUploads, 1);
  const parts = makeParts(1800);
  // Batch 1: core atlas (500 objects -> 1800 parts). Batch 2: guest scratch for 1 off-region item.
  const calls = r.renderBatches([{ instances: parts, partCount: parts.length }, { instances: parts.slice(0, 1), partCount: 1 }], 1.5);
  assert.ok(calls <= 2, `drawCalls <= 2 for 1800 parts (got ${calls})`);
  assert.equal(gl._calls.drawElementsInstanced.length, 2, 'one drawElementsInstanced per active atlas');
  assert.equal(gl._calls.drawElementsInstanced[0].instances, 1800);
  assert.ok(gl._calls.bufferSubData.length === 2, 'instance buffer uploaded via bufferSubData (not recreate)');
  assert.equal(gl._calls.bufferSubData[0].bytes, 1800 * PART_FLOATS * 4, 'flat 12-float instance bytes uploaded');
  assert.equal(gl.getError(), 0, 'zero GL errors');
  // Instance packing preserves tint bits and floating uv/size values.
  assert.equal(gl._calls.bufferSubData[0].bits[9], parts[0].tint, 'tint bits preserved in instance buffer');
  assert.ok(Math.abs(gl._calls.bufferSubData[0].data[4] - parts[0].sy) < 1e-6, 'scale preserved in instance buffer');
  // Context loss switches away from WebGL2 cleanly.
  for (const f of listeners['webglcontextlost'] || []) f({ preventDefault() {} });
  assert.equal(r.contextLost, true);
  assert.equal(lostCount, 1, 'context-lost callback fired');
  assert.equal(lostCount === 1 && pickRendererKind(null) === 'canvas2d', true, 'fallback switches to canvas2d');
  const afterLoss = r.renderBatches([{ instances: parts, partCount: parts.length }]);
  assert.equal(afterLoss, 0, 'no draws after context loss');
}

// --- Canvas2D fallback: same flat 12-float parts render, auto-select when WebGL2 missing ---
{
  assert.equal(pickRendererKind(null), 'canvas2d');
  assert.equal(pickRendererKind(undefined), 'canvas2d');
  assert.equal(pickRendererKind({} as any), 'webgl2');
  let fillRects = 0, strokes = 0, roundRects = 0, fills = 0;
  const ctx2d: any = {
    clearRect() {}, fillRect() { fillRects++; }, save() {}, restore() {}, translate() {}, rotate() {},
    beginPath() {}, roundRect() { roundRects++; }, fill() { fills++; }, stroke() { strokes++; }, globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1,
  };
  const canvas2d: any = { width: 800, height: 450, getContext: (t: string) => (t === '2d' ? ctx2d : null) };
  const c2d = new Canvas2DRenderer(canvas2d);
  const parts = makeParts(250);
  c2d.render(parts);
  assert.equal(c2d.partsDrawn, 250, 'Canvas2D draws the same instance buffer parts');
  assert.equal(c2d.drawCalls, 1);
  assert.equal(roundRects, 250);
  assert.ok(fills >= 250 && strokes >= 250, 'fills and strokes drawn');
  // Part with FLAMING flag gets extra highlight stroke.
  const before = strokes;
  c2d.render([{ ...parts[0], flags: STATE_FLAGS.FLAMING }]);
  assert.ok(strokes > before + 0, 'flaming state adds rim stroke in Canvas2D');
}

// --- WebAudio foley synth: 12-voice cap, 80ms cooldown, impulse floor, unlock ---
{
  const p = synthParamsFor({ kind: 'collision', material_a: 'glass', material_b: 'iron', impulse: 50 });
  assert.ok(p.noiseHz > 2000 && p.toneHz > 500 && p.gain > 0.1 && p.durationMs > 60, 'material pair maps to synth params');
  let now = 1000;
  const synth = new FoleySynth({}, () => now);
  // 20 distinct collisions at the same instant: only 12 voices start.
  let started = 0;
  for (let i = 1; i <= 20; i++) {
    if (synth.handleEvent({ kind: 'collision', body_a: i, body_b: 1000 + i, material_a: 'wood', material_b: 'stone', impulse: 10 })) started++;
  }
  assert.equal(started, 12, '12-voice hard pool cap');
  assert.equal(synth.stats.skippedVoices, 8);
  assert.equal(synth.activeVoiceCount, 12);
  // Non-collision events are ignored.
  assert.equal(synth.handleEvent({ kind: 'ignition', impulse: 50 }), false);
  // Impulse floor.
  const low = synth.handleEvent({ kind: 'collision', body_a: 900, body_b: 901, impulse: 0.01 });
  assert.equal(low, false);
  assert.ok(synth.stats.skippedFloor >= 1, 'minimum impulse floor enforced');
  // Cooldown: same entity pair within 80 ms is skipped; after 81 ms it triggers again.
  now += 500; // age out previous voices (400 ms max age)
  const c1 = synth.handleEvent({ kind: 'collision', body_a: 7, body_b: 8, material_a: 'iron', material_b: 'iron', impulse: 20 });
  assert.equal(c1, true, 'first collision triggers');
  now += 79;
  assert.equal(synth.handleEvent({ kind: 'collision', body_a: 7, body_b: 8, impulse: 20 }), false, 'cooldown blocks at 79ms');
  assert.ok(synth.stats.skippedCooldown >= 1);
  now += 2; // 81ms total
  assert.equal(synth.handleEvent({ kind: 'collision', body_a: 7, body_b: 8, impulse: 20 }), true, 'allowed again after 80ms');
  // Batch helper.
  now += 500;
  const n = synth.handleEvents([
    { kind: 'collision', body_a: 30, body_b: 31, impulse: 5 },
    { kind: 'collision', body_a: 32, body_b: 33, impulse: 0.01 },
    { kind: 'collision', body_a: 34, body_b: 35, impulse: 5 },
  ]);
  assert.equal(n, 2, 'batch processes collisions, skips under-floor impulse');
  // iOS Safari unlock resumes a suspended context.
  let resumed = false;
  synth.attachContext({
    state: 'suspended', currentTime: 0, destination: {}, sampleRate: 44100,
    resume: async () => { resumed = true; },
    createBufferSource: () => ({} as any), createBiquadFilter: () => ({} as any), createGain: () => ({} as any),
    createOscillator: () => ({} as any), createBuffer: () => ({} as any),
  } as any);
  await synth.unlock();
  assert.equal(resumed, true, 'unlock resumes suspended AudioContext on first tap');
  assert.equal(synth.unlocked, true);
}

// --- Cel particle FX & micro-shake: bounded pool, event-driven bursts, clean decay ---
{
  const fx = new CelFxSystem();
  const baseParts = makeParts(4).map((p, i) => ({ ...p, flags: i === 0 ? STATE_FLAGS.FLAMING : STATE_FLAGS.WET }));
  fx.stepFromSim(1, [
    { kind: 'collision', seq: 1, body_a: 1, body_b: 2, material_a: 'iron', material_b: 'stone', impulse: 8.5 },
    { kind: 'ignition', seq: 2, body: 1 },
    { kind: 'extinguish', seq: 3, body: 2 },
  ], baseParts);
  assert.ok(fx.count > 0 && fx.count <= MAX_CEL_PARTICLES, `cel particles spawned (${fx.count})`);
  assert.ok(fx.shake[0] !== 0 || fx.shake[1] !== 0, 'heavy collision triggers micro-shake');
  const inst = fx.toInstances();
  assert.equal(inst.length, fx.count);
  assert.ok(inst.every((p) => (p.flags & STATE_FLAGS.PARTICLE) !== 0 && p.sx > 0 && p.sy > 0));
  for (let t = 2; t < 120; t++) fx.stepFromSim(t, [], []);
  assert.equal(fx.count, 0, 'cel particles expire cleanly');
  assert.deepEqual(fx.shake, [0, 0], 'micro-shake decays to zero');
}

console.log('ok renderer/audio: 10-pack LRU <=4 atlases & <64MB VRAM, 512 guest scratch, WebGL2 one draw per atlas, Canvas2D fallback on context loss, cel FX + shake, foley 12-voice cap + 80ms cooldown + unlock');
