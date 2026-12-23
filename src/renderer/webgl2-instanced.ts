// NSTY-105: lightweight WebGL2 instanced renderer. Zero framework dependencies.
// Uploads the flat 12-float instance buffer via gl.bufferSubData and draws each
// active atlas in ONE gl.drawElementsInstanced() call. Fragment shader drives
// adjective/state effects from stateFlags_bitmask (flaming rim-glow, frozen
// crystal tint, wet darkening, electrified arc pulse, metallic specular, ghostly alpha).
import { PART_FLOATS, PART_BYTES, PartInstance, STATE_FLAGS } from '../worker/protocol.js';

const VERT_SRC = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_quad;
layout(location=1) in vec4 a_i0; // x, y, rot, sx
layout(location=2) in vec4 a_i1; // sy, u0, v0, u1
layout(location=3) in vec4 a_i2; // v1, tintBits, flagsBits, zLayer
out vec2 v_uv;
out vec4 v_tint;
flat out uint v_flags;
void main() {
  float c = cos(a_i0.z), s = sin(a_i0.z);
  vec2 local = a_quad * vec2(a_i0.w, a_i1.x);
  vec2 world = a_i0.xy + vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  // World is 8m x 4.5m, y down. Map to clip space.
  vec2 clip = vec2(world.x / 4.0 - 1.0, 1.0 - world.y / 2.25);
  gl_Position = vec4(clip, 0.0, 1.0);
  float u0 = a_i1.y, v0 = a_i1.z, u1 = a_i1.w, v1 = a_i2.x;
  v_uv = vec2(mix(u0, u1, a_quad.x + 0.5), mix(v0, v1, a_quad.y + 0.5));
  uint tint = floatBitsToUint(a_i2.y);
  v_tint = vec4(float((tint >> 24u) & 255u), float((tint >> 16u) & 255u), float((tint >> 8u) & 255u), float(tint & 255u)) / 255.0;
  v_flags = floatBitsToUint(a_i2.z);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_atlas;
uniform float u_time;
uniform float u_pxScale;
uniform vec2 u_atlasSize;
in vec2 v_uv;
in vec4 v_tint;
flat in uint v_flags;
out vec4 outColor;
void main() {
  vec4 tex = texture(u_atlas, v_uv);
  // Atlas tiles are already colored; apply the object color token as a gentle tint so silhouettes stay readable.
  vec3 col = tex.rgb * mix(vec3(1.0), v_tint.rgb, 0.35);
  float alpha = tex.a * v_tint.a;
  vec2 p = v_uv * u_atlasSize;
  // Signed distance-ish rim from texture alpha edge.
  float rim = smoothstep(0.55, 1.0, 1.0 - tex.a);
  bool flaming = (v_flags & 1u) != 0u;
  bool frozen = (v_flags & 2u) != 0u;
  bool wet = (v_flags & 4u) != 0u;
  bool electrified = (v_flags & 8u) != 0u;
  bool metallic = (v_flags & 16u) != 0u;
  bool ghostly = (v_flags & 32u) != 0u;
  if (flaming) {
    float pulse = 0.65 + 0.35 * sin(u_time * 9.0 + p.x * 0.15 + p.y * 0.1);
    col += vec3(1.0, 0.55, 0.12) * rim * pulse;
    col = mix(col, vec3(1.0, 0.86, 0.35), rim * 0.35);
  }
  if (frozen) {
    col = mix(col, vec3(0.72, 0.9, 1.0), 0.35);
    col += vec3(0.5, 0.8, 1.0) * rim * 0.5;
  }
  if (wet) col *= 0.72;
  if (electrified) {
    float arc = step(0.82, fract(sin(dot(p + u_time * 60.0, vec2(12.9898, 78.233))) * 43758.5453));
    col += vec3(0.35, 0.75, 1.0) * arc * (0.4 + 0.6 * rim);
  }
  if (metallic) {
    float spec = smoothstep(0.75, 1.0, 1.0 - v_uv.y * u_atlasSize.y * 0.02 - v_uv.x * 0.2);
    col += vec3(0.9, 0.95, 1.0) * spec * 0.35;
  }
  if (ghostly) alpha *= 0.55;
  outColor = vec4(col, alpha);
}`;

export interface GLStats {
  drawCalls: number;
  instances: number;
  bufferUploads: number;
  atlasUploads: number;
  contextLost: boolean;
}

export interface WebGL2RendererOptions {
  onContextLost?: () => void;
  maxInstances?: number;
}

/** Minimal WebGL2 subset used by this renderer (allows a lightweight test fake). */
export type GL = WebGL2RenderingContext;

export class WebGL2Renderer {
  readonly gl: GL;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private indexVbo: WebGLBuffer | null = null;
  private instanceVbo: WebGLBuffer | null = null;
  private atlasTex: WebGLTexture | null = null;
  private aQuad = 0;
  private aI0 = 1;
  private aI1 = 2;
  private aI2 = 3;
  private uAtlas: WebGLUniformLocation | null = null;
  private uTime: WebGLUniformLocation | null = null;
  private uPxScale: WebGLUniformLocation | null = null;
  private uAtlasSize: WebGLUniformLocation | null = null;
  private capacityInstances: number;
  private instanceData: Float32Array;
  atlasW = 1024;
  atlasH = 1024;
  drawCalls = 0;
  instances = 0;
  bufferUploads = 0;
  atlasUploads = 0;
  contextLost = false;
  private lostHandler: (() => void) | null = null;

  constructor(private canvas: { width: number; height: number; addEventListener?: (t: string, f: any) => void; removeEventListener?: (t: string, f: any) => void }, gl: GL | null, opts: WebGL2RendererOptions = {}) {
    const ctx = gl ?? (canvas as any).getContext('webgl2', { antialias: true, alpha: true });
    if (!ctx) throw new Error('WebGL2 unavailable');
    this.gl = ctx as GL;
    this.capacityInstances = opts.maxInstances ?? 4096;
    this.instanceData = new Float32Array(this.capacityInstances * PART_FLOATS);
    this.lostHandler = opts.onContextLost ?? null;
    if (canvas.addEventListener) {
      canvas.addEventListener('webglcontextlost', (ev: Event) => {
        ev.preventDefault?.();
        this.contextLost = true;
        this.lostHandler?.();
      });
    }
    this.init();
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error('shader compile failed: ' + gl.getShaderInfoLog(sh));
    }
    return sh;
  }

  private init(): void {
    const gl = this.gl;
    const vs = this.compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('program link failed: ' + gl.getProgramInfoLog(prog));
    }
    this.program = prog;
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.aQuad = gl.getAttribLocation(prog, 'a_quad');
    this.aI0 = gl.getAttribLocation(prog, 'a_i0');
    this.aI1 = gl.getAttribLocation(prog, 'a_i1');
    this.aI2 = gl.getAttribLocation(prog, 'a_i2');
    if (this.aQuad < 0) { this.aQuad = 0; this.aI0 = 1; this.aI1 = 2; this.aI2 = 3; }
    this.uAtlas = gl.getUniformLocation(prog, 'u_atlas');
    this.uTime = gl.getUniformLocation(prog, 'u_time');
    this.uPxScale = gl.getUniformLocation(prog, 'u_pxScale');
    this.uAtlasSize = gl.getUniformLocation(prog, 'u_atlasSize');

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    this.vao = vao;
    // Unit quad centered at origin.
    const quad = new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]);
    const qb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    this.quadVbo = qb;
    gl.enableVertexAttribArray(this.aQuad);
    gl.vertexAttribPointer(this.aQuad, 2, gl.FLOAT, false, 0, 0);
    const idx = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 2, 1, 3]), gl.STATIC_DRAW);
    this.indexVbo = idx;
    // Instance buffer: 3 vec4 attributes, stride 48 bytes.
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, ib);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    this.instanceVbo = ib;
    const stride = PART_BYTES;
    gl.enableVertexAttribArray(this.aI0);
    gl.vertexAttribPointer(this.aI0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(this.aI0, 1);
    gl.enableVertexAttribArray(this.aI1);
    gl.vertexAttribPointer(this.aI1, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(this.aI1, 1);
    gl.enableVertexAttribArray(this.aI2);
    gl.vertexAttribPointer(this.aI2, 4, gl.FLOAT, false, stride, 32);
    gl.vertexAttribDivisor(this.aI2, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.atlasTex = tex;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Upload the packed atlas (HTMLImageElement / ImageBitmap / canvas) once. */
  uploadAtlas(image: TexImageSource, width = 1024, height = 1024): void {
    const gl = this.gl;
    this.atlasW = width;
    this.atlasH = height;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    this.atlasUploads++;
  }

  /** Render one batch (one atlas) in a single instanced draw call. */
  renderBatch(instances: Float32Array | PartInstance[], partCount: number, timeSec = 0): number {
    const gl = this.gl;
    if (this.contextLost || partCount <= 0) return 0;
    let src: Float32Array;
    if (instances instanceof Float32Array) {
      src = instances;
    } else {
      if (partCount > this.instanceData.length / PART_FLOATS) {
        this.capacityInstances = partCount;
        this.instanceData = new Float32Array(this.capacityInstances * PART_FLOATS);
      }
      const bits = new Uint32Array(this.instanceData.buffer);
      for (let i = 0; i < partCount; i++) {
        const p = instances[i];
        const o = i * PART_FLOATS;
        this.instanceData[o] = p.x; this.instanceData[o + 1] = p.y; this.instanceData[o + 2] = p.rot;
        this.instanceData[o + 3] = p.sx; this.instanceData[o + 4] = p.sy;
        this.instanceData[o + 5] = p.u0; this.instanceData[o + 6] = p.v0; this.instanceData[o + 7] = p.u1; this.instanceData[o + 8] = p.v1;
        bits[o + 9] = p.tint >>> 0;
        bits[o + 10] = p.flags >>> 0;
        this.instanceData[o + 11] = p.z;
      }
      src = this.instanceData;
    }
    const floatsNeeded = partCount * PART_FLOATS;
    if (floatsNeeded * 4 > this.instanceData.byteLength) {
      this.capacityInstances = partCount;
      this.instanceData = new Float32Array(this.capacityInstances * PART_FLOATS);
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, src, 0, floatsNeeded);
    this.bufferUploads++;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.749, 0.89, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(this.uAtlas, 0);
    gl.uniform1f(this.uTime, timeSec);
    gl.uniform1f(this.uPxScale, 1.0);
    gl.uniform2f(this.uAtlasSize, this.atlasW, this.atlasH);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, partCount);
    gl.bindVertexArray(null);
    this.drawCalls++;
    this.instances += partCount;
    return 1;
  }

  /** Render multiple atlas batches; returns draw calls issued this frame. */
  renderBatches(batches: { instances: Float32Array | PartInstance[]; partCount: number }[], timeSec = 0): number {
    const gl = this.gl;
    this.drawCalls = 0;
    this.instances = 0;
    if (this.contextLost) return 0;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.749, 0.89, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let calls = 0;
    for (const b of batches) calls += this.renderBatch(b.instances, b.partCount, timeSec);
    return calls;
  }

  stats(): GLStats {
    return { drawCalls: this.drawCalls, instances: this.instances, bufferUploads: this.bufferUploads, atlasUploads: this.atlasUploads, contextLost: this.contextLost };
  }

  dispose(): void {
    const gl = this.gl;
    if (this.program) gl.deleteProgram(this.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
    if (this.indexVbo) gl.deleteBuffer(this.indexVbo);
    if (this.instanceVbo) gl.deleteBuffer(this.instanceVbo);
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);
    this.program = null;
    this.vao = null;
  }
}

export { STATE_FLAGS, PART_FLOATS };
