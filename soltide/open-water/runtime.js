function openWaterModules() {
/*
MIT License

Copyright (c) 2026 Leonxlnx

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The audio recordings in assets/audio are not covered by this license; see
assets/audio/CREDITS.md for their authors and Creative Commons licenses.
*/
const modules = {};
modules["gl"] = (() => {
// Minimal WebGL2 toolkit: programs with reflected uniforms, textures, framebuffers, fullscreen passes.

function createGL(canvas, { antialias = false, preserve = false } = {}) {
  const gl = canvas.getContext('webgl2', {
    antialias,
    alpha: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: preserve,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 is not available');
  const ext = {
    cbf: gl.getExtension('EXT_color_buffer_float'),
    fl: gl.getExtension('OES_texture_float_linear'),
    aniso: gl.getExtension('EXT_texture_filter_anisotropic'),
  };
  if (!ext.cbf) throw new Error('EXT_color_buffer_float is required');
  gl.ext = ext;
  gl.maxAniso = ext.aniso ? gl.getParameter(ext.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
  return gl;
}

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

function compile(gl, type, src, label) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    const lines = src.split('\n').map((l, i) => `${String(i + 1).padStart(4)} ${l}`);
    const m = /0:(\d+)/.exec(log);
    const at = m ? Number(m[1]) : 0;
    const ctx = lines.slice(Math.max(0, at - 6), at + 3).join('\n');
    throw new Error(`[${label}] shader compile error\n${log}\n${ctx}`);
  }
  return sh;
}

const FULLSCREEN_VS = `
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

class Program {
  constructor(gl, vs, fs, { label = 'program', defines = {} } = {}) {
    this.gl = gl;
    const defs = Object.entries(defines).map(([k, v]) => `#define ${k} ${v}\n`).join('');
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, HEADER + defs + vs, label + '.vs'));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, HEADER + defs + fs, label + '.fs'));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`[${label}] link error\n${gl.getProgramInfoLog(p)}`);
    }
    this.program = p;
    this.uniforms = {};
    this.samplers = {};
    let unit = 0;
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, '');
      const loc = gl.getUniformLocation(p, info.name);
      const u = { loc, type: info.type, size: info.size };
      if (isSampler(gl, info.type)) {
        u.unit = unit;
        unit += info.size;
        this.samplers[name] = u;
      }
      this.uniforms[name] = u;
    }
    gl.useProgram(p);
    for (const s of Object.values(this.samplers)) {
      if (s.size > 1) gl.uniform1iv(s.loc, Array.from({ length: s.size }, (_, j) => s.unit + j));
      else gl.uniform1i(s.loc, s.unit);
    }
  }

  use(values = {}) {
    const gl = this.gl;
    gl.useProgram(this.program);
    for (const k in values) this.set(k, values[k]);
    return this;
  }

  set(name, v) {
    const u = this.uniforms[name];
    if (!u || v === undefined) return;
    const gl = this.gl;
    switch (u.type) {
      case gl.FLOAT: (Array.isArray(v) || ArrayBuffer.isView(v)) ? gl.uniform1fv(u.loc, Array.from(v).slice(0, u.size)) : gl.uniform1f(u.loc, v); break;
      case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
      case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
      case gl.INT: case gl.BOOL: u.size > 1 ? gl.uniform1iv(u.loc, v) : gl.uniform1i(u.loc, v); break;
      case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
      case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
      case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
      default:
        if (isSampler(gl, u.type)) {
          const list = (Array.isArray(v) ? v : [v]).slice(0, u.size);
          list.forEach((t, j) => {
            gl.activeTexture(gl.TEXTURE0 + u.unit + j);
            gl.bindTexture(samplerTarget(gl, u.type), t && t.tex ? t.tex : t);
          });
        }
    }
  }
}

function isSampler(gl, t) {
  return t === gl.SAMPLER_2D || t === gl.SAMPLER_3D || t === gl.SAMPLER_2D_ARRAY || t === gl.SAMPLER_CUBE ||
    t === gl.INT_SAMPLER_2D || t === gl.UNSIGNED_INT_SAMPLER_2D;
}
function samplerTarget(gl, t) {
  if (t === gl.SAMPLER_3D) return gl.TEXTURE_3D;
  if (t === gl.SAMPLER_2D_ARRAY) return gl.TEXTURE_2D_ARRAY;
  if (t === gl.SAMPLER_CUBE) return gl.TEXTURE_CUBE_MAP;
  return gl.TEXTURE_2D;
}

const FORMATS = {
  rgba32f: ['RGBA32F', 'RGBA', 'FLOAT'],
  rgba16f: ['RGBA16F', 'RGBA', 'HALF_FLOAT'],
  rg16f: ['RG16F', 'RG', 'HALF_FLOAT'],
  rg32f: ['RG32F', 'RG', 'FLOAT'],
  r16f: ['R16F', 'RED', 'HALF_FLOAT'],
  r32f: ['R32F', 'RED', 'FLOAT'],
  r8: ['R8', 'RED', 'UNSIGNED_BYTE'],
  rgba8: ['RGBA8', 'RGBA', 'UNSIGNED_BYTE'],
  r11g11b10f: ['R11F_G11F_B10F', 'RGB', 'HALF_FLOAT'],
};

class Texture {
  constructor(gl, { w, h, d = 0, format = 'rgba16f', filter = 'linear', wrap = 'clamp', mips = false, aniso = 0, data = null }) {
    this.gl = gl;
    this.w = w; this.h = h; this.d = d;
    this.target = d ? gl.TEXTURE_3D : gl.TEXTURE_2D;
    this.mips = mips;
    const [ifmt, fmt, type] = FORMATS[format];
    this.ifmt = gl[ifmt]; this.fmt = gl[fmt]; this.type = gl[type];
    this.tex = gl.createTexture();
    gl.bindTexture(this.target, this.tex);
    const levels = mips ? Math.floor(Math.log2(Math.max(w, h, d || 1))) + 1 : 1;
    if (d) gl.texStorage3D(this.target, levels, this.ifmt, w, h, d);
    else gl.texStorage2D(this.target, levels, this.ifmt, w, h);
    if (data) this.upload(data);
    const lin = filter === 'linear';
    gl.texParameteri(this.target, gl.TEXTURE_MIN_FILTER, mips ? (lin ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST) : (lin ? gl.LINEAR : gl.NEAREST));
    gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, lin ? gl.LINEAR : gl.NEAREST);
    const wr = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(this.target, gl.TEXTURE_WRAP_S, wr);
    gl.texParameteri(this.target, gl.TEXTURE_WRAP_T, wr);
    if (d) gl.texParameteri(this.target, gl.TEXTURE_WRAP_R, wr);
    if (aniso && gl.ext.aniso) gl.texParameterf(this.target, gl.ext.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(aniso, gl.maxAniso));
  }
  upload(data) {
    const gl = this.gl;
    gl.bindTexture(this.target, this.tex);
    const type = data instanceof Float32Array ? gl.FLOAT : this.type;
    if (this.d) gl.texSubImage3D(this.target, 0, 0, 0, 0, this.w, this.h, this.d, this.fmt, type, data);
    else gl.texSubImage2D(this.target, 0, 0, 0, this.w, this.h, this.fmt, type, data);
  }
  dispose() { this.gl.deleteTexture(this.tex); }
  genMips() {
    const gl = this.gl;
    gl.bindTexture(this.target, this.tex);
    gl.generateMipmap(this.target);
  }
}

class Target {
  // Framebuffer over one or more color textures (MRT). Optional depth renderbuffer.
  constructor(gl, textures, { depth = false, layer = -1 } = {}) {
    this.gl = gl;
    this.textures = textures;
    this.w = textures[0].w; this.h = textures[0].h;
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    textures.forEach((t, i) => {
      if (t.d) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t.tex, 0, layer);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0);
    });
    if (depth) {
      this.depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.w, this.h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete: 0x' + st.toString(16));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  bind() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.w, this.h);
  }
  dispose(withTextures = false) {
    const gl = this.gl;
    gl.deleteFramebuffer(this.fbo);
    if (this.depth) gl.deleteRenderbuffer(this.depth);
    if (withTextures) this.textures.forEach((t) => t.dispose());
  }
}

// Multisampled HDR color + depth that resolves into a texture. Drivers differ in which float
// formats they can multisample, so `formats` is a preference list: the first combination of
// format and sample count that gives a complete framebuffer wins (this.format reports it; the
// resolve target must use the same format).
class MSTarget {
  constructor(gl, w, h, samples, formats = ['rgba16f']) {
    this.gl = gl;
    this.w = w; this.h = h;
    const list = Array.isArray(formats) ? formats : [formats];
    for (const format of list) {
      const [ifmt] = FORMATS[format];
      const supported = Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl[ifmt], gl.SAMPLES) || []);
      const counts = [...new Set([...supported.filter((s) => s <= samples).sort((a, b) => b - a), 0])];
      for (const n of counts) {
        if (this.tryCreate(gl[ifmt], n)) { this.format = format; this.samples = n; return; }
      }
    }
    throw new Error('no renderable HDR framebuffer format (' + list.join(', ') + ')');
  }
  tryCreate(ifmt, samples) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, ifmt, this.w, this.h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, this.w, this.h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      gl.deleteFramebuffer(fbo); gl.deleteRenderbuffer(color); gl.deleteRenderbuffer(depth);
      return false;
    }
    this.fbo = fbo; this.color = color; this.depth = depth;
    return true;
  }
  bind() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.w, this.h);
  }
  dispose() {
    const gl = this.gl;
    gl.deleteFramebuffer(this.fbo);
    gl.deleteRenderbuffer(this.color);
    gl.deleteRenderbuffer(this.depth);
  }
  resolve(target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.fbo);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, target.w, target.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }
}

let emptyVao = null;
function bindEmpty(gl) {
  if (!emptyVao) emptyVao = gl.createVertexArray();
  gl.bindVertexArray(emptyVao);
}
function fullscreen(gl, program, uniforms, target) {
  if (!emptyVao) emptyVao = gl.createVertexArray();
  if (target) target.bind();
  else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); }
  program.use(uniforms);
  gl.bindVertexArray(emptyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function makeMesh(gl, attribs, indices) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  let loc = 0;
  for (const [data, size] of attribs) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    loc++;
  }
  let count = 0;
  let itype = gl.UNSIGNED_INT;
  if (indices) {
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    count = indices.length;
    itype = indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
  }
  gl.bindVertexArray(null);
  return { vao, count, itype };
}

return { createGL, FULLSCREEN_VS, Program, Texture, Target, MSTarget, bindEmpty, fullscreen, makeMesh, HEADER };
})();
modules["math"] = (() => {
// Small column-major matrix / vector helpers (Float32Array based).

const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f;
  m[10] = (far + near) / (near - far); m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

// View matrix from camera position + orthonormal basis (right, up, back).
function viewFromBasis(pos, r, u, b) {
  const m = new Float32Array(16);
  m[0] = r[0]; m[4] = r[1]; m[8] = r[2];
  m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
  m[2] = b[0]; m[6] = b[1]; m[10] = b[2];
  m[12] = -v3.dot(r, pos); m[13] = -v3.dot(u, pos); m[14] = -v3.dot(b, pos);
  m[15] = 1;
  return m;
}

function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

function invert(m) {
  const inv = new Float32Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  det = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

// Deterministic PRNG (mulberry32) and gaussian.
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.gauss = () => {
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return next;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

return { v3, perspective, viewFromBasis, mul, invert, rng, clamp, lerp, smoothstep };
})();
modules["weather"] = (() => {
// Weather state: presets, smooth transitions and derived physical parameters.
const { lerp, clamp, smoothstep } = modules["math"];

const PRESETS = {
  calm: {
    wind: 3.2, windDir: 20, fetch: 150, waveScale: 1, choppy: 0.75,
    swellHs: 0.7, swellT: 10, swellDir: 40, swellSpread: 24,
    clouds: 0.18, cloudDark: 0, cloudBase: 1400, rain: 0, lightning: 0, haze: 1.0, mist: 0,
  },
  breeze: {
    wind: 8.5, windDir: 20, fetch: 900, waveScale: 1, choppy: 0.9,
    swellHs: 1.1, swellT: 11, swellDir: 45, swellSpread: 20,
    clouds: 0.38, cloudDark: 0.05, cloudBase: 1200, rain: 0, lightning: 0, haze: 1.3, mist: 0,
  },
  rain: {
    wind: 11, windDir: 25, fetch: 900, waveScale: 1, choppy: 0.95,
    swellHs: 1.3, swellT: 11, swellDir: 50, swellSpread: 18,
    // (showers, ~5 mm/h at the camera: a steady downpour hides every cloud and reads as a grey screen)
    clouds: 0.92, cloudDark: 0.55, cloudBase: 800, rain: 0.1, lightning: 0.0, haze: 1.6, mist: 0.05,
  },
  storm: {
    wind: 21, windDir: 30, fetch: 1500, waveScale: 1, choppy: 1.25,
    swellHs: 2.6, swellT: 13, swellDir: 55, swellSpread: 12,
    // (a gale with showers under a dark, mottled deck; the rain slider still goes up to a cloudburst)
    clouds: 0.95, cloudDark: 0.85, cloudBase: 650, rain: 0.08, lightning: 0.7, haze: 1.6, mist: 0.05,
  },
};

// squall front (off unless a timeline or preset turns it on): direction, distance, storm-side weather
const FRONT = { front: 0, frontDist: 20000, frontAz: 0, frontWidth: 3500, sClouds: 0.97, sDark: 0.88, sBase: 650, sRain: 1, sMist: 0.3 };
for (const p of Object.values(PRESETS)) for (const k in FRONT) if (!(k in p)) p[k] = FRONT[k];
const KEYS = Object.keys(PRESETS.calm);

// piecewise-linear lookup
function table(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return lerp(ys[i - 1], ys[i], (x - xs[i - 1]) / (xs[i] - xs[i - 1]));
  return ys[ys.length - 1];
}

class Weather {
  constructor(preset = 'breeze') {
    this.target = { ...PRESETS[preset] };
    this.state = { ...PRESETS[preset] };
    this.preset = preset;
    this.time = { sunElev: 11, sunAz: 200 };
    this.timeTarget = { ...this.time };
    this.transition = 10; // seconds to settle (time constant ~ transition / 4)
  }
  setPreset(name) {
    this.preset = name;
    Object.assign(this.target, PRESETS[name]);
  }
  set(key, value) {
    if (key in this.timeTarget) this.timeTarget[key] = value;
    else this.target[key] = value;
  }
  snap() {
    Object.assign(this.state, this.target);
    Object.assign(this.time, this.timeTarget);
  }
  update(dt) {
    const a = 1 - Math.exp((-dt * 4) / this.transition);
    for (const k of KEYS) this.state[k] = lerp(this.state[k], this.target[k], a);
    const b = 1 - Math.exp(-dt * 2.5);
    for (const k in this.time) this.time[k] = lerp(this.time[k], this.timeTarget[k], b);
  }

  sunDir() {
    const e = (this.time.sunElev * Math.PI) / 180, az = (this.time.sunAz * Math.PI) / 180;
    return [Math.cos(e) * Math.cos(az), Math.sin(e), Math.cos(e) * Math.sin(az)];
  }

  // full moon opposite the sun, risen ~30 degrees
  moonDir() {
    const e = (Math.min(-this.time.sunElev, 40) * 0.6 + 14) * Math.PI / 180, az = ((this.time.sunAz + 180) * Math.PI) / 180;
    return [Math.cos(e) * Math.cos(az), Math.sin(e), Math.cos(e) * Math.sin(az)];
  }

  spectrum() {
    const s = this.state;
    const r = (x) => Math.round(x * 1000) / 1000;
    return {
      wind: r(Math.max(s.wind, 0.5)),
      fetch: r(s.fetch * 1000),
      dir: r((s.windDir * Math.PI) / 180),
      scale: r(s.waveScale * s.waveScale),
      swellHs: r(s.swellHs * s.waveScale),
      swellT: r(s.swellT),
      swellDir: r((s.swellDir * Math.PI) / 180),
      swellSpread: r(s.swellSpread),
      spreadBlend: r(smoothstep(14, 26, s.wind) * 0.3),
    };
  }

  // choppiness for a wind sea: young, steep seas in strong wind
  choppyFor(U) { return table(U, [3, 8.5, 15, 21, 25], [0.75, 1.0, 1.32, 1.45, 1.5]); }

  foam() {
    const U = this.state.wind;
    // z: breaking threshold in standard deviations of the Jacobian. Calibrated so visible coverage
    // follows Monahan & O'Muircheartaigh (1980), stage A + B, within ~10% from 8 to 28 m/s.
    const z = table(U, [3, 5, 8.5, 11, 15, 21, 28], [3.2, 2.62, 2.16, 1.97, 1.69, 1.22, 0.52]);
    const gain = 1.2;
    // residual foam lingers longer in strong wind (e-folding ~7 s at 14 m/s, ~20 s in a gale):
    // drifting at ~0.035 U it draws streaks 10-15 m long
    const decay = table(U, [5, 8.5, 14, 18, 24], [0.3, 0.1, 0.075, 0.058, 0.05]);
    return [z, gain, decay];
  }
}

return { PRESETS, Weather };
})();
modules["sky/atmosphere"] = (() => {
// Physically based atmosphere after Hillaire 2020 ("A Scalable and Production Ready Sky and
// Atmosphere Rendering Technique"): transmittance LUT, multiple-scattering LUT, sky-view LUT,
// plus a 2D aerial-perspective LUT specialised for sea-level surface points.
// Units: kilometres. Radiance is relative to a solar illuminance of 1.
const { Program, Texture, Target, fullscreen, FULLSCREEN_VS } = modules["gl"];
const params_mie = Number(new URLSearchParams(globalThis.location?.search || '').get('mie')) || 0;

const ATMO_GLSL = `
const float PI = 3.14159265359;
const float Rg = 6360.0;
const float Rt = 6460.0;
uniform vec3 uRayleigh;   // scattering at sea level (1/km)
uniform vec2 uMie;        // scattering, extinction at sea level (1/km)
uniform float uMieH;      // scale height of aerosols (km)
uniform vec3 uOzone;      // absorption (1/km)
uniform float uMieG;

struct Medium { vec3 scatR; float scatM; vec3 ext; };
Medium medium(float h) {
  h = max(h, 0.0);
  float dR = exp(-h / 8.0);
  float dM = exp(-h / uMieH);
  float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  Medium m;
  m.scatR = uRayleigh * dR;
  m.scatM = uMie.x * dM;
  m.ext = m.scatR + vec3(uMie.y * dM) + uOzone * dO;
  return m;
}

// distance to sphere of radius R from ro (origin-centred), -1 if none
float raySphere(vec3 ro, vec3 rd, float R) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - R * R;
  float d = b * b - c;
  if (d < 0.0) return -1.0;
  d = sqrt(d);
  float t0 = -b - d, t1 = -b + d;
  if (t0 > 0.0) return t0;
  if (t1 > 0.0) return t1;
  return -1.0;
}

float rayleighPhase(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float hgPhase(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5)); }
float miePhase(float c, float g) {
  // maritime aerosol: a sharp forward lobe (a compact aureole) and a little backscatter
  return 0.45 * hgPhase(c, 0.95) + 0.47 * hgPhase(c, 0.65) + 0.08 * hgPhase(c, -0.3);
}

vec2 transmittanceUv(float r, float mu) {
  float H = sqrt(Rt * Rt - Rg * Rg);
  float rho = sqrt(max(0.0, r * r - Rg * Rg));
  float disc = r * r * (mu * mu - 1.0) + Rt * Rt;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dmin = Rt - r, dmax = rho + H;
  return vec2((d - dmin) / (dmax - dmin), rho / H);
}
`;

const TRANSMITTANCE_FS = ATMO_GLSL + `
in vec2 vUv;
out vec4 o;
void main() {
  float H = sqrt(Rt * Rt - Rg * Rg);
  float rho = H * vUv.y;
  float r = sqrt(rho * rho + Rg * Rg);
  float dmin = Rt - r, dmax = rho + H;
  float d = dmin + vUv.x * (dmax - dmin);
  float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 ro = vec3(0.0, r, 0.0);
  vec3 rd = vec3(sqrt(1.0 - mu * mu), mu, 0.0);
  float tmax = raySphere(ro, rd, Rt);
  const int STEPS = 48;
  vec3 tau = vec3(0.0);
  float dt = tmax / float(STEPS);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * (float(i) + 0.5) * dt;
    tau += medium(length(p) - Rg).ext * dt;
  }
  o = vec4(exp(-tau), 1.0);
}`;

const SKY_COMMON = ATMO_GLSL + `
uniform sampler2D uTransmittance;
vec3 sunTransmittance(vec3 p, vec3 sun) {
  float r = length(p);
  float mu = dot(p / r, sun);
  // below the horizon of the planet: no direct sun
  float sinH = Rg / r;
  float cosH = -sqrt(max(0.0, 1.0 - sinH * sinH));
  float fade = smoothstep(cosH - 0.01, cosH + 0.01, mu);
  return texture(uTransmittance, transmittanceUv(r, mu)).rgb * fade;
}
`;

const MULTISCATTER_FS = SKY_COMMON + `
in vec2 vUv;
out vec4 o;
uniform float uGroundAlbedo;
void main() {
  float muS = vUv.x * 2.0 - 1.0;
  float h = mix(0.0, Rt - Rg, vUv.y);
  vec3 ro = vec3(0.0, Rg + h + 0.01, 0.0);
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - muS * muS)), muS, 0.0);
  const int SQ = 8;
  vec3 L2 = vec3(0.0), fms = vec3(0.0);
  for (int i = 0; i < SQ; i++) for (int j = 0; j < SQ; j++) {
    float th = PI * (float(i) + 0.5) / float(SQ);
    float ph = acos(1.0 - 2.0 * (float(j) + 0.5) / float(SQ));
    vec3 rd = vec3(cos(th) * sin(ph), cos(ph), sin(th) * sin(ph));
    float tG = raySphere(ro, rd, Rg);
    float tT = raySphere(ro, rd, Rt);
    float tmax = tG > 0.0 ? tG : tT;
    const int STEPS = 20;
    float dt = tmax / float(STEPS);
    vec3 T = vec3(1.0), L = vec3(0.0), F = vec3(0.0);
    for (int s = 0; s < STEPS; s++) {
      vec3 p = ro + rd * (float(s) + 0.5) * dt;
      Medium m = medium(length(p) - Rg);
      vec3 sT = sunTransmittance(p, sun);
      vec3 scat = m.scatR + m.scatM;
      vec3 S = scat * sT / (4.0 * PI);
      vec3 ext = max(m.ext, vec3(1e-7));
      vec3 sd = exp(-ext * dt);
      L += T * (S - S * sd) / ext;
      F += T * (scat - scat * sd) / ext;
      T *= sd;
    }
    if (tG > 0.0) {
      vec3 p = ro + rd * tG;
      vec3 n = normalize(p);
      L += T * sunTransmittance(p, sun) * max(dot(n, sun), 0.0) * uGroundAlbedo / PI;
    }
    L2 += L; fms += F;
  }
  L2 /= float(SQ * SQ);
  fms /= float(SQ * SQ);
  o = vec4(L2 / (1.0 - fms), 1.0);
}`;

const SCATTER_FN = `
uniform sampler2D uMultiScatter;
vec3 msLookup(float h, float muS) {
  return texture(uMultiScatter, vec2(muS * 0.5 + 0.5, clamp(h / (Rt - Rg), 0.0, 1.0))).rgb;
}
// integrate in-scattered radiance along ro + rd * [0, tmax]; returns radiance and transmittance
void integrate(vec3 ro, vec3 rd, float tmax, vec3 sun, int steps, out vec3 L, out vec3 T) {
  float c = dot(rd, sun);
  float pR = rayleighPhase(c), pM = miePhase(c, uMieG);
  L = vec3(0.0); T = vec3(1.0);
  float prev = 0.0;
  for (int s = 0; s < 64; s++) {
    if (s >= steps) break;
    // quadratic step distribution: dense near the camera
    float f = (float(s) + 0.5) / float(steps);
    float t = tmax * f * f;
    float tn = tmax * pow((float(s) + 1.0) / float(steps), 2.0);
    float dt = tn - prev;
    prev = tn;
    vec3 p = ro + rd * t;
    float h = length(p) - Rg;
    Medium m = medium(h);
    vec3 sT = sunTransmittance(p, sun);
    vec3 ms = msLookup(h, dot(normalize(p), sun));
    vec3 S = (m.scatR * pR + m.scatM * pM) * sT + (m.scatR + m.scatM) * ms;
    vec3 ext = max(m.ext, vec3(1e-7));
    vec3 sd = exp(-ext * dt);
    L += T * (S - S * sd) / ext;
    T *= sd;
  }
}
`;

const SKYVIEW_FS = SKY_COMMON + SCATTER_FN + `
in vec2 vUv;
out vec4 o;
uniform vec3 uSun;
uniform float uCamH; // km
// direction encoding shared with lookup: x = azimuth relative to sun (0..pi), y = elevation (non-linear)
void main() {
  float az = vUv.x * PI;
  float v = vUv.y * 2.0 - 1.0;
  float el = sign(v) * v * v * PI * 0.5;
  vec3 sunH = normalize(vec3(uSun.x, 0.0, uSun.z) + vec3(1e-6, 0.0, 0.0));
  vec3 sunR = normalize(cross(vec3(0.0, 1.0, 0.0), sunH));
  vec3 hdir = sunH * cos(az) + sunR * sin(az);
  vec3 rd = hdir * cos(el) + vec3(0.0, sin(el), 0.0);
  vec3 ro = vec3(0.0, Rg + max(uCamH, 0.001), 0.0);
  float tG = raySphere(ro, rd, Rg);
  float tT = raySphere(ro, rd, Rt);
  float tmax = tG > 0.0 ? tG : tT;
  vec3 L, T;
  integrate(ro, rd, tmax, uSun, 40, L, T);
  o = vec4(L, 1.0);
}`;

// Aerial perspective for sea-level points: x = azimuth relative to sun (0..pi), y = sqrt(distance / max)
const AERIAL_FS = SKY_COMMON + SCATTER_FN + `
in vec2 vUv;
layout(location = 0) out vec4 oL;
uniform vec3 uSun;
uniform float uCamH;
uniform float uMaxDist;
void main() {
  float az = vUv.x * PI;
  float d = uMaxDist * vUv.y * vUv.y;
  vec3 sunH = normalize(vec3(uSun.x, 0.0, uSun.z) + vec3(1e-6, 0.0, 0.0));
  vec3 sunR = normalize(cross(vec3(0.0, 1.0, 0.0), sunH));
  vec3 hdir = sunH * cos(az) + sunR * sin(az);
  vec3 ro = vec3(0.0, Rg + max(uCamH, 0.001), 0.0);
  float ang = d / Rg;
  vec3 target = (vec3(0.0, cos(ang), 0.0) + hdir * sin(ang)) * Rg;
  vec3 seg = target - ro;
  float len = length(seg);
  vec3 L, T;
  if (len < 1e-5) { L = vec3(0.0); T = vec3(1.0); }
  else integrate(ro, seg / len, len, uSun, 24, L, T);
  // alpha: optical depth in green; the other channels follow from the medium's spectral ratio
  oL = vec4(L, -log(max(T.g, 1e-4)));
}`;

class Atmosphere {
  constructor(gl) {
    this.gl = gl;
    this.transmittance = new Texture(gl, { w: 256, h: 64, format: 'rgba16f' });
    this.multiScatter = new Texture(gl, { w: 32, h: 32, format: 'rgba16f' });
    this.skyView = new Texture(gl, { w: 256, h: 128, format: 'rgba16f' });
    this.aerialL = new Texture(gl, { w: 64, h: 64, format: 'rgba16f' });
    this.tTrans = new Target(gl, [this.transmittance]);
    this.tMS = new Target(gl, [this.multiScatter]);
    this.tSky = new Target(gl, [this.skyView]);
    this.tAerial = new Target(gl, [this.aerialL]);
    this.pTrans = new Program(gl, FULLSCREEN_VS, TRANSMITTANCE_FS, { label: 'atmo.trans' });
    this.pMS = new Program(gl, FULLSCREEN_VS, MULTISCATTER_FS, { label: 'atmo.ms' });
    this.pSky = new Program(gl, FULLSCREEN_VS, SKYVIEW_FS, { label: 'atmo.sky' });
    this.pAerial = new Program(gl, FULLSCREEN_VS, AERIAL_FS, { label: 'atmo.aerial' });
    this.maxDist = 60; // km
    this.key = '';
  }

  mediumUniforms(haze) {
    // haze: multiplier of sea-level aerosol density (marine boundary layer)
    // maritime aerosol: ~0.025/km at haze 1 (visibility ~100 km, AOD ~0.03); 'haze' scales it
    const mieScat = (params_mie || 0.025) * haze;
    const mieExt = mieScat / 0.9; // sea-salt aerosols are bright: single scattering albedo ~0.9
    const R = [5.802e-3, 13.558e-3, 33.1e-3];
    this.extRatio = R.map((r) => (r + mieExt) / (R[1] + mieExt));
    return {
      uRayleigh: R,
      uMie: [mieScat, mieExt],
      uMieH: 1.2,
      uOzone: [0.65e-3, 1.881e-3, 0.085e-3],
      uMieG: 0.85,
    };
  }

  update(sunDir, camHeightM, haze) {
    const gl = this.gl;
    const med = this.mediumUniforms(haze);
    const key = haze.toFixed(4);
    if (key !== this.key) {
      this.key = key;
      fullscreen(gl, this.pTrans, med, this.tTrans);
      fullscreen(gl, this.pMS, { ...med, uTransmittance: this.transmittance, uGroundAlbedo: 0.06 }, this.tMS);
    }
    const common = { ...med, uTransmittance: this.transmittance, uMultiScatter: this.multiScatter, uSun: sunDir, uCamH: camHeightM / 1000 };
    fullscreen(gl, this.pSky, common, this.tSky);
    fullscreen(gl, this.pAerial, { ...common, uMaxDist: this.maxDist }, this.tAerial);
    this.uniforms = med;
  }
}

// GLSL helpers for consumers of the LUTs (water, sky, clouds).
const SKY_LOOKUP_GLSL = `
uniform sampler2D uSkyView;
uniform sampler2D uAerialL;
uniform sampler2D uTransmittance;
uniform vec3 uSunDir;
uniform float uAerialMax;
uniform vec3 uExtRatio;   // extinction of the sea-level medium relative to its green channel
uniform float uHazeSun;   // fraction of direct sun reaching the haze below the clouds
uniform sampler2D uIrradiance;
uniform float uCamHkm;
uniform float uLightScale; // radiometric scale of the light source (kept at 1: fp16 buffers)
uniform float uLightMag;   // apparent magnitude of the light source: sun -26.74, full moon -12.7
vec3 skyIrradiance() { return texelFetch(uIrradiance, ivec2(0), 0).rgb; }
// irradiance of the sky and clouds alone (the light that enters the rain and mist below the deck)
vec3 deckIrradiance() { return texelFetch(uIrradiance, ivec2(1, 0), 0).rgb; }
vec2 sunBasisAz(vec3 d) {
  vec3 sunH = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(1e-6, 0.0, 0.0));
  vec3 sunR = normalize(cross(vec3(0.0, 1.0, 0.0), sunH));
  vec2 h = vec2(dot(d, sunH), dot(d, sunR));
  return h;
}
vec3 skyRadiance(vec3 d) {
  vec2 h = sunBasisAz(d);
  float az = abs(atan(h.y, h.x)) / 3.14159265;
  float el = asin(clamp(d.y, -1.0, 1.0)) / (3.14159265 * 0.5);
  float v = sign(el) * sqrt(abs(el));
  return texture(uSkyView, vec2(az, v * 0.5 + 0.5)).rgb * uLightScale;
}
void aerial(vec3 d, float distKm, out vec3 L, out vec3 T) {
  vec2 h = sunBasisAz(d);
  float az = abs(atan(h.y, h.x)) / 3.14159265;
  vec2 uv = vec2(az, sqrt(clamp(distKm / uAerialMax, 0.0, 1.0)));
  vec4 al = texture(uAerialL, uv);
  L = al.rgb * uLightScale;
  T = exp(-al.a * uExtRatio);
  // under a cloud deck the haze is lit by diffuse light from the cloud base, not the sun. Per channel:
  // in an isotropic diffuse field the haze takes the field's own colour (no warm band at the horizon)
  vec3 ext = 1.0 - T;
  L = L * uHazeSun + ext * deckIrradiance() * (0.9 / (2.0 * 3.14159)) * (1.0 - uHazeSun);
}
vec3 transmittanceAt(float hKm, float mu) {
  const float Rg_ = 6360.0, Rt_ = 6460.0;
  float r = Rg_ + max(hKm, 0.0005);
  float H = sqrt(Rt_ * Rt_ - Rg_ * Rg_);
  float rho = sqrt(max(0.0, r * r - Rg_ * Rg_));
  float disc = r * r * (mu * mu - 1.0) + Rt_ * Rt_;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dmin = Rt_ - r, dmax = rho + H;
  float sinH = Rg_ / r;
  float cosH = -sqrt(max(0.0, 1.0 - sinH * sinH));
  float fade = smoothstep(cosH - 0.004, cosH + 0.004, mu);
  return texture(uTransmittance, vec2((d - dmin) / (dmax - dmin), rho / H)).rgb * fade;
}
// illuminance of the light source (sun, or moon at night) at height hKm for direction cosine mu
vec3 sunTransmittanceAt(float hKm, float mu) { return transmittanceAt(hKm, mu) * uLightScale; }
vec3 sunIlluminance() { return sunTransmittanceAt(uCamHkm, uSunDir.y); }

// Night sky. Stars are points with physical flux (magnitude m -> 10^(-0.4 (m + 26.74)) of the
// sun), N(<m) ~ 10^(0.5 m) down to m = 6.5, spread over one pixel by a gaussian PSF, extinguished
// by the atmosphere and scintillating near the horizon. Against a daylight sky they vanish on
// their own; the Milky Way only shows on moonless nights, as in reality.
float starHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 starField(vec3 d, float pixelAngle, float time) {
  if (d.y < -0.01) return vec3(0.0);
  const float K = 150.0;
  vec3 p = d * K;
  vec3 base = floor(p - 0.5);
  vec3 acc = vec3(0.0);
  float sigma = pixelAngle * 0.75;
  for (int i = 0; i < 8; i++) {
    vec3 cell = base + vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1));
    float h = starHash(cell);
    if (h > 0.14) continue;
    vec3 sp = normalize(cell + 0.15 + 0.7 * vec3(starHash(cell + 11.1), starHash(cell + 23.7), starHash(cell + 37.3)));
    // keep only stars whose projection stays in their own cell (the search covers +-1/2 cell)
    if (any(notEqual(floor(sp * K), cell))) continue;
    vec3 x = cross(sp, d);
    float ang2 = dot(x, x);
    if (ang2 > 36.0 * sigma * sigma) continue;
    float u = starHash(cell + 5.3);
    float m = 6.5 + 2.0 * log(max(u, 1e-5)) / log(10.0);
    float flux = pow(10.0, -0.4 * (m - uLightMag));
    float psf = exp(-0.5 * ang2 / (sigma * sigma)) / (6.2832 * sigma * sigma);
    float tcol = starHash(cell + 71.9);
    vec3 col = mix(vec3(1.0, 0.78, 0.55), vec3(0.78, 0.86, 1.0), smoothstep(0.1, 0.9, tcol));
    float twinkle = 1.0 + 0.55 * (starHash(cell + floor(time * 18.0)) - 0.5) * exp(-max(d.y, 0.0) * 12.0);
    acc += col * flux * psf * twinkle;
  }
  // Milky Way: a band of unresolved stars with dark dust lanes
  vec3 g = normalize(vec3(0.42, 0.55, -0.72));
  float b = dot(d, g);
  float band = exp(-b * b / 0.035);
  float n = starHash(floor(d * 60.0)) * 0.35 + 0.65;
  float dust = smoothstep(0.0, 0.08, abs(b + 0.03 * sin(d.x * 9.0 + d.z * 5.0)));
  acc += vec3(0.85, 0.88, 1.0) * band * n * mix(0.35, 1.0, dust) * 2.5e-10 * pow(10.0, 0.4 * (uLightMag + 26.74));
  return acc * transmittanceAt(0.0, max(d.y, 0.0));
}
// Rain / mist below the cloud deck: extinction uFogDensity (1/m) up to uFogTop (m).
// Lit by the diffuse sky/cloud light plus a forward-scattering sun lobe (droplets, g ~ 0.7).
uniform float uFogDensity;
uniform float uFogTop;
uniform vec3 uFogStorm;   // storm-side extinction (1/m), storm-side brightness factor, optical depth of the veil around the camera
uniform vec3 uFlashFog;   // lightning light scattered by rain and mist
uniform vec3 uFlashDir;   // direction to the current lightning strike
vec3 fogRadiance(vec3 dir, float sunFrac) {
  float c = dot(dir, uSunDir);
  float g = 0.7;
  float ph = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
  // thick haze in a hemisphere-lit field: in-scatter -> albedo * E / (2 pi) (sky above, dark sea below).
  // A layer of rain several optical depths thick scatters many times and barely absorbs: its light
  // field approaches the mean radiance E / pi (rain greys the view, it does not black out the day)
  float tauV = max(uFogDensity * uFogTop, uFogStorm.z);
  float a = 0.46 + 0.45 * (1.0 - exp(-tauV));
  // lightning light scattered by rain and mist is concentrated towards the strike
  float fl = 0.2 + 2.2 * pow(max(dot(dir, uFlashDir), 0.0), 8.0);
  return deckIrradiance() * (a / 3.14159) + sunIlluminance() * sunFrac * ph * 0.92 + uFlashFog * fl;
}
float fogPathLength(vec3 dir, float dist) {
  // the veil only exists below the cloud base
  float toTop = dir.y > 0.0 ? uFogTop / max(dir.y, 0.015) : 1e9;
  return min(dist, toTop);
}
// Crepuscular rays: single scattering by the marine haze below the cloud base, with sun visibility
// taken from the cloud-shadow map (a point at height y sees the sun if the sea-level point it maps
// to along the sun direction does). Returns added radiance along the first dist metres.
uniform sampler2D uShaftShadow;
uniform vec4 uShaftRect;     // shadow map origin xz, 1/size
uniform vec4 uShaft;         // x: haze scattering (1/m), y: layer top (m), z: strength, w: jitter
vec3 shafts(vec3 ro, vec3 dir, float dist);
// Add crepuscular rays to a colour: lit gaps add sunlight; shadowed haze darkens what is there
// (hue-preserving: the removed in-scatter is the LUT's, whatever its colour), never below 20%.
vec3 withShafts(vec3 col, vec3 ro, vec3 dir, float dist) {
  vec3 sh = shafts(ro, dir, dist);
  float ds = dot(sh, vec3(0.2126, 0.7152, 0.0722));
  if (ds >= 0.0) return col + sh;
  float y = max(dot(col, vec3(0.2126, 0.7152, 0.0722)), 1e-7);
  return col * max(1.0 + ds / y, 0.2);
}
vec3 shafts(vec3 ro, vec3 dir, float dist) {
  if (uShaft.z <= 0.0 || uSunDir.y < 0.02) return vec3(0.0);
  float top = uShaft.y;
  float tMax = dist;
  if (dir.y > 0.0) tMax = min(tMax, (top - ro.y) / max(dir.y, 1e-3));
  tMax = min(tMax, 12000.0);
  if (tMax <= 0.0) return vec3(0.0);
  const int N = 28;
  float vis = 0.0;
  float wsum = 0.0;
  for (int i = 0; i < N; i++) {
    // denser samples near the camera (quadratic), jittered per pixel
    float f = (float(i) + fract(uShaft.w + fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453))) / float(N);
    float t = tMax * f * f;
    vec3 p = ro + dir * t;
    vec2 xz0 = p.xz - uSunDir.xz * (max(p.y, 0.0) / uSunDir.y);
    vec2 suv = (xz0 - uShaftRect.xy) * uShaftRect.zw;
    // beyond the shadow map: the mean visibility (no clamped-edge streaks)
    float inR = smoothstep(0.0, 0.04, min(min(suv.x, suv.y), min(1.0 - suv.x, 1.0 - suv.y)));
    float v = mix(uHazeSun, texture(uShaftShadow, suv).r, inR);
    float w = 2.0 * f;          // dt for the quadratic distribution
    vis += v * w;
    wsum += w;
  }
  vis /= max(wsum, 1e-4);
  float c = dot(dir, uSunDir);
  float g = 0.76;
  float ph = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
  // only the deviation from the mean visibility adds contrast; the mean is already in the LUTs
  float trans = exp(-uShaft.x * tMax);
  return sunIlluminance() * uShaft.x * ph * (1.0 - trans) / max(uShaft.x, 1e-9) * (vis - uHazeSun) * uShaft.z;
}

// Squall front: rain curtains beyond the line dot(xz, n) = offset, ramping over +-width.
uniform vec4 uFogFront;   // xy normal (towards the storm), z offset (m), w width (0 = off)
float frontCurve(float along) { return 1400.0 * sin(along / 7000.0) + 650.0 * sin(along / 2900.0 + 1.3); }
uniform vec2 uFogCam;     // camera xz
// antiderivative of the linear ramp clamp((u + w) / 2w, 0, 1)
float rampInt(float u, float w) { return u < -w ? 0.0 : (u > w ? u : (u + w) * (u + w) / (4.0 * w)); }
float fogHash(float x) { return fract(sin(x * 91.17) * 43758.5453); }
float fogNoise(float x) { float i = floor(x), f = fract(x); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(fogHash(i), fogHash(i + 1.0), f); }
uniform vec2 uSprayHaze;  // x: extinction at the sea surface (1/m), y: camera height (m)
// Rain falls in cells a few km across, not as one uniform sheet: x is the rain part of uFogDensity
// (the shower at the camera), yz the cells drift with the wind (m)
uniform vec3 uRainCell;
float fogNoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n = i.x + i.y * 57.0;
  return mix(mix(fogHash(n), fogHash(n + 1.0), f.x), mix(fogHash(n + 57.0), fogHash(n + 58.0), f.x), f.y);
}
float rainCell(vec2 xz) {
  vec2 q = xz - uRainCell.yz;
  float n = fogNoise2(q / 6000.0) * 0.65 + fogNoise2(q / 2300.0 + 7.3) * 0.35;
  return 0.08 + 1.6 * smoothstep(0.4, 0.78, n);
}
vec3 applyFog(vec3 col, vec3 dir, float dist) {
  float L = fogPathLength(dir, dist);
  float tau = uFogDensity * L;
  if (uRainCell.x > 0.0) {
    // the rain optical depth along the ray through the cells, scaled so that the camera stands in
    // its own shower (density uRainCell.x): gaps open between the cells, curtains hang in others
    float L2 = min(L, 25000.0);
    float c0 = max(rainCell(uFogCam), 0.35);
    float acc = 0.0;
    for (int i = 0; i < 8; i++) {
      float f = (float(i) + 0.5) / 8.0;
      acc += min(rainCell(uFogCam + dir.xz * (L2 * f * f)) / c0, 3.0) * f * 0.25;
    }
    tau += uRainCell.x * (L2 * acc - L);
  }
  float stormFrac = 0.0;
  float tcurtain = 0.0;
  if (uFogFront.w > 0.0) {
    vec2 n = uFogFront.xy;
    float w = uFogFront.w;
    float s0 = dot(uFogCam, n) - uFogFront.z;
    float a = dot(dir.xz, n);
    // meandering front: shift the line by its curve where this ray crosses it
    float tc0 = abs(a) > 1e-5 ? -s0 / a : 0.0;
    s0 -= frontCurve(dot(uFogCam + dir.xz * max(tc0, 0.0), vec2(-n.y, n.x)));
    float m = abs(a) < 1e-5 ? clamp((s0 + w) / (2.0 * w), 0.0, 1.0) * L : (rampInt(s0 + a * L, w) - rampInt(s0, w)) / a;
    // rain shafts: curtain density varies along the front where the ray crosses it
    float tc = abs(a) > 1e-5 ? -s0 / a : 0.0;
    // (inside the storm: the shafts around the camera)
    vec2 xc = uFogCam + dir.xz * (tc > 0.0 ? tc : min(L, 2500.0));
    float along = dot(xc, vec2(-n.y, n.x));
    // peaked shafts (no plateaus: a plateau reads as a slab with straight sides)
    float sh0 = fogNoise(along / 2200.0) * 0.6 + fogNoise(along / 1370.0 + 3.1) * 0.4;
    float shafts = 0.15 + 3.0 * pow(sh0, 2.0) * (0.6 + 0.4 * mix(fogNoise(along / 430.0 + 7.0), 0.5, smoothstep(6000.0, 15000.0, max(tc, 0.0))));
    // under the downpour the veil closes round the viewer, densest low down; the base shows above
    shafts = max(shafts, smoothstep(-w, w, s0) * (0.35 + 0.6 * fogNoise(along / 700.0 + 2.0)) * (1.0 - 0.35 * smoothstep(0.2, 0.6, dir.y)));
    // curtains fade out into the cloud base instead of ending at a ruler-straight line
    float hcr = max(dir.y * max(tc, 0.0), 0.0);
    float st = max(uFogStorm.x * shafts - uFogDensity, 0.0) * max(m, 0.0) * (1.0 - smoothstep(0.8 * uFogTop, uFogTop, hcr));
    st = min(st, mix(3.0 * shafts + 0.6, 1e4, smoothstep(-w, w, s0)));
    tau += st;
    stormFrac = st / max(tau, 1e-6);
    // fine vertical streaks of falling rain, slanted by the wind, where the ray meets the curtain
    float hc = max(dir.y * max(tc, 0.0), 0.0);
    // fine streaks only up close; far curtains read as soft shafts (the fine detail is sub-pixel there)
    float near = 1.0 - smoothstep(1500.0, 5000.0, max(tc, 0.0));
    // domain-warped, multi-octave: no evenly spaced stripes
    float a2 = along / 1700.0 + 0.6 * fogNoise(along / 600.0);
    float streak = (fogNoise(a2 * 1.9 + hc / 1400.0) * 0.5 + mix(0.5, fogNoise(a2 * 4.1 + hc / 900.0 + 3.3), 1.0 - smoothstep(4000.0, 10000.0, max(tc, 0.0))) * 0.3 + mix(0.5, fogNoise(a2 * 8.7 + 5.1), 1.0 - smoothstep(4000.0, 10000.0, max(tc, 0.0))) * 0.2) * 0.6 + near * (fogNoise(along / 260.0 + hc / 500.0 + 3.0) * 0.28 + fogNoise(along / 85.0 + hc / 180.0 + 9.0) * 0.12) + (1.0 - near) * 0.2;
    // (far curtains: the streaks merge; only the broad shafts remain)
    stormFrac *= mix(0.92 + 0.16 * streak, 0.72 + 0.5 * streak, near);
    tcurtain = max(tc, 0.0);
  }
  // wind-borne spray hugging the sea (scale height H ~ 20 m): integral of exp(-h/H) along the ray
  if (uSprayHaze.x > 0.0) {
    const float Hs = 25.0;
    float Ls = min(dist, tcurtain > 0.0 ? tcurtain : 12000.0);
    float d = dir.y;
    float h0 = uSprayHaze.y;
    float I = abs(d) < 1e-4 ? exp(-h0 / Hs) * Ls : Hs / d * (exp(-h0 / Hs) - exp(-max(h0 + d * Ls, 0.0) / Hs));
    tau += uSprayHaze.x * max(I, 0.0);
  }
  float T = exp(-tau);
  // the storm's rain curtains stand in the storm's shadow: no direct sun, darker diffuse light
  float sf = clamp(stormFrac, 0.0, 1.0);
  // (moonlight is too faint to light distant curtains from behind)
  float behind = uFogFront.w > 0.0 && uLightMag < -20.0 ? smoothstep(0.05, 0.5, -dot(normalize(uSunDir.xz + 1e-5), uFogFront.xy)) : 0.0;
  // (sunlit rain is a neutral grey-white: large drops scatter all wavelengths alike)
  vec3 lit = vec3(dot(fogRadiance(dir, 0.6), vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 0.98, 1.03) * 0.55;
  vec3 shade = vec3(dot(fogRadiance(dir, 0.0), vec3(0.2126, 0.7152, 0.0722))) * vec3(0.92, 0.98, 1.06) * uFogStorm.y * mix(0.8, 1.15, smoothstep(-0.02, 0.35, dir.y));
  vec3 curtain = mix(shade, lit, behind);
  // the haze between the viewer and the curtain
  if (sf > 0.0 && tcurtain > 0.0) {
    vec3 aLc, aTc;
    aerial(dir, min(tcurtain, L) * 1e-3, aLc, aTc);
    // (by moonlight the haze in front of a distant curtain stands in the storm's shadow)
    if (uLightMag > -20.0) aLc *= 0.6;
    curtain = curtain * aTc + aLc;
  }
  return mix(mix(fogRadiance(dir, uHazeSun), curtain, sf), col, T);
}
`;

return { ATMO_GLSL, Atmosphere, SKY_LOOKUP_GLSL };
})();
modules["sky/sky"] = (() => {
// Sky background (atmosphere LUT + sun disk + clouds composite) and the reflection
// environment map (equirectangular, mip chain used as a roughness pre-filter).
const { Program, Texture, Target, fullscreen, bindEmpty, FULLSCREEN_VS } = modules["gl"];
const { SKY_LOOKUP_GLSL } = modules["sky/atmosphere"];

const SKY_FS = SKY_LOOKUP_GLSL + `
in vec2 vUv;
out vec4 o;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform sampler2D uClouds;   // rgb: in-scattered radiance, a: transmittance
uniform sampler2D uCloudDepth; // mean distance of the cloud light (km)
uniform float uCloudsOn;
uniform float uSunVis;
uniform float uIsMoon;
uniform float uPixelAngle;
uniform float uTime;
const float SUN_COS = 0.99998917; // cos(0.2666 deg)
float mhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mhash(i), mhash(i + vec2(1, 0)), f.x), mix(mhash(i + vec2(0, 1)), mhash(i + vec2(1, 1)), f.x), f.y); }
vec4 cloudBicubic(vec2 uv, vec2 size) {
  vec2 sp = uv * size - 0.5;
  vec2 tp = floor(sp) + 0.5;
  vec2 f = sp - floor(sp);
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (tp - 1.0) / size, t3 = (tp + 2.0) / size, t12 = (tp + w2 / w12) / size;
  vec4 r = texture(uClouds, vec2(t12.x, t0.y)) * w12.x * w0.y
    + texture(uClouds, vec2(t0.x, t12.y)) * w0.x * w12.y + texture(uClouds, t12) * w12.x * w12.y + texture(uClouds, vec2(t3.x, t12.y)) * w3.x * w12.y
    + texture(uClouds, vec2(t12.x, t3.y)) * w12.x * w3.y;
  r /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  ivec2 ip = ivec2(floor(sp));
  ivec2 mx = ivec2(size) - 1;
  vec4 a = texelFetch(uClouds, clamp(ip, ivec2(0), mx), 0), b = texelFetch(uClouds, clamp(ip + ivec2(1, 0), ivec2(0), mx), 0);
  vec4 c = texelFetch(uClouds, clamp(ip + ivec2(0, 1), ivec2(0), mx), 0), d = texelFetch(uClouds, clamp(ip + ivec2(1, 1), ivec2(0), mx), 0);
  return clamp(r, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}
void main() {
  vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 w = uInvViewProj * ndc;
  vec3 d = normalize(w.xyz / w.w - uCamPos);
  vec3 col = skyRadiance(d);
  col += starField(d, uPixelAngle, uTime);
  float c = dot(d, uSunDir);
  float wEdge = 0.00465 * uPixelAngle;
  if (c > SUN_COS - wEdge) {
    // sun disk with limb darkening (Neckel & Labs approximation)
    float mu = sqrt(max(0.0, 1.0 - (1.0 - c) / (1.0 - SUN_COS)));
    // limb darkening I(mu) = mu^a, normalised so the disk carries the full illuminance
    vec3 limb = pow(vec3(mu), vec3(0.397, 0.503, 0.652)) * (1.0 + 0.5 * vec3(0.397, 0.503, 0.652));
    if (uIsMoon > 0.5) {
      // the moon: no limb darkening, darker maria (albedo ~0.07 vs ~0.12 highlands)
      vec3 t1 = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0)));
      vec2 q = vec2(dot(d - uSunDir, t1), dot(d - uSunDir, cross(t1, uSunDir))) / 0.00465;
      float maria = mnoise(q * 2.2 + 3.1) * 0.6 + mnoise(q * 5.0) * 0.3 + mnoise(q * 11.0) * 0.1;
      limb = vec3(mix(1.15, 0.62, smoothstep(0.45, 0.62, maria)));
    }
    float edge = smoothstep(SUN_COS - wEdge, SUN_COS + wEdge, c);
    col += sunIlluminance() * uSunVis / 6.8e-5 * limb * edge * 1.0;
  }
  if (uCloudsOn > 0.5) {
    // tent-filtered upsample of the low-resolution cloud buffer: removes residual ray-jitter speckle
    // (edge-aware: taps across a cloud edge, i.e. a different transmittance, get little weight)
    vec2 cts = vec2(textureSize(uClouds, 0));
    vec2 ct = (cts.x < float(textureSize(uSkyView, 0).x) * 4.0 && cts.x * 1.5 < 1.0 / max(fwidth(vUv.x), 1e-6) ? 0.6 : 0.0) / cts;
    // a low-resolution buffer is upsampled with Catmull-Rom (sharp: a tent or bilinear filter smears
    // the billows into mush), clamped to the four nearest texels so edges cannot ring
    vec4 cl = ct.x > 0.0 ? cloudBicubic(vUv, cts) : texture(uClouds, vUv);
    vec3 sunPart = col - skyRadiance(d);
    vec3 skyCol = skyRadiance(d) + sunPart * cl.a * cl.a;
    // rain and mist lie in front of the clouds only up to the clouds' distance (single scattering:
    // fog(x, s) = x T(s) + Lf (1 - T(s)), so cloud light and sky light are fogged separately)
    float cmd = max(texture(uCloudDepth, vUv).r * 1000.0, 1.0);
    vec3 Lm = applyFog(vec3(0.0), d, cmd);
    col = cl.a * applyFog(skyCol, d, 1e9) + applyFog(cl.rgb, d, cmd) - cl.a * Lm;
  } else {
    col = applyFog(col, d, 1e9);
  }
  col = withShafts(col, uCamPos, d, 1e9);
  o = vec4(col, 1.0);
}`;

const ENV_FS = SKY_LOOKUP_GLSL + `
in vec2 vUv;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oDeck;   // the same without rain and mist: the light entering them
uniform sampler2D uCloudsEnv;  // rgb in-scatter, a transmittance in env parameterisation
uniform float uCloudsOn;
uniform float uSunVis;
uniform vec3 uEnvRrs;          // the sea's water-leaving reflectance (1/sr)
const float PI_ = 3.14159265359;
void main() {
  float phi = (vUv.x - 0.5) * 2.0 * PI_;
  // below the horizon: the mirrored direction (see the end)
  float dy0 = cos(vUv.y * PI_);
  float vUp = min(vUv.y, 1.0 - vUv.y);
  float theta = vUp * PI_;
  vec3 d = vec3(cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));
  d = normalize(d + vec3(0.0, 0.002, 0.0));
  vec3 col = skyRadiance(d);
  // a soft sun (pre-blurred); the sharp glint is handled analytically by the BRDF
  if (uCloudsOn > 0.5) {
    vec4 cl = texture(uCloudsEnv, vec2(vUv.x, min(vUp, 0.5 - 0.6 / float(textureSize(uCloudsEnv, 0).y))));
    col = col * cl.a + cl.rgb;
  }
  vec3 deck = col;
  col = applyFog(col, d, 1e9);
  // A ray reflected below the horizon meets the next wave nearby and sees that wave: the sky mirrored
  // by its Fresnel reflectance and its water. The water shader folds such rays upwards itself; this
  // half only feeds the mip chain, whose wide blur on a rough sea must not average in the haze glare
  // that hugs the horizon.
  if (dy0 < 0.0) {
    float Fs = 0.02 + 0.98 * pow(1.0 - min(-dy0 + 0.12, 1.0), 5.0);
    vec3 Ed = sunIlluminance() * uSunVis * max(uSunDir.y, 0.0) + skyIrradiance();
    vec3 sea = Fs * col + (1.0 - Fs) * uEnvRrs * Ed;
    col = sea;
    deck = sea;
  }
  oDeck = vec4(deck, 1.0);
  o = vec4(col, 1.0);
}`;

const IRR_FS = `
out vec4 o;
uniform sampler2D uEnv;
uniform sampler2D uEnvDeck;
const float PI_ = 3.14159265359;
vec2 equirectUv(vec3 d) { return vec2(atan(d.z, d.x) / (2.0 * PI_) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI_); }
void main() {
  // cosine-weighted hemisphere integral of the environment (sky + clouds); texel 1: without rain/mist
  bool deck = gl_FragCoord.x > 1.0;
  vec3 E = vec3(0.0);
  for (int i = 0; i < 16; i++) for (int j = 0; j < 6; j++) {
    float phi = (float(i) + 0.5) / 16.0 * 2.0 * PI_;
    float ct = (float(j) + 0.5) / 6.0; // uniform in cos(theta)
    float st = sqrt(1.0 - ct * ct);
    vec3 d = vec3(cos(phi) * st, ct, sin(phi) * st);
    E += (deck ? textureLod(uEnvDeck, equirectUv(d), 4.0).rgb : textureLod(uEnv, equirectUv(d), 4.0).rgb) * ct;
  }
  // E = integral L cos dOmega = 2 pi * mean(L cos) for samples uniform in cos(theta)
  o = vec4(E / float(16 * 6) * 2.0 * PI_, 1.0);
}`;

class Sky {
  constructor(gl) {
    this.gl = gl;
    this.pSky = new Program(gl, FULLSCREEN_VS, SKY_FS, { label: 'sky' });
    this.pEnv = new Program(gl, FULLSCREEN_VS, ENV_FS, { label: 'env' });
    this.env = new Texture(gl, { w: 512, h: 256, format: 'rgba16f', mips: true, wrap: 'clamp', aniso: 16 });
    this.envDeck = new Texture(gl, { w: 512, h: 256, format: 'rgba16f', mips: true, wrap: 'clamp' });
    this.envTarget = new Target(gl, [this.env, this.envDeck]);
    // wrap in azimuth (seam at 180 deg), clamp in elevation
    gl.bindTexture(gl.TEXTURE_2D, this.env.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    this.pIrr = new Program(gl, FULLSCREEN_VS, IRR_FS, { label: 'irradiance' });
    this.irradiance = new Texture(gl, { w: 2, h: 1, format: 'rgba16f', filter: 'nearest' });
    this.irrTarget = new Target(gl, [this.irradiance]);
  }
  renderEnv(uniforms) {
    fullscreen(this.gl, this.pEnv, uniforms, this.envTarget);
    this.env.genMips();
    this.envDeck.genMips();
    fullscreen(this.gl, this.pIrr, { uEnv: this.env, uEnvDeck: this.envDeck }, this.irrTarget);
  }
  drawBackground(uniforms) {
    const gl = this.gl;
    this.pSky.use(uniforms);
    bindEmpty(gl);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

return { Sky };
})();
modules["fx/ripples"] = (() => {
// Raindrop impact ring waves on the sea surface (procedural, analytic slopes).
// Capillary ring packets expand at ~0.23 m/s (minimum phase speed of capillary-gravity waves)
// and die out within a second. Far away the rings are sub-pixel: their energy becomes roughness.
const RAIN_SURFACE_GLSL = `
vec3 rhash3(vec2 p) {
  vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
  return fract(sin(q) * 43758.5453);
}
vec2 rippleLayer(vec2 xz, float t, float cell, float life, float rain, float seed) {
  vec2 p = xz / cell + seed;
  vec2 base = floor(p) - 1.0;
  vec2 slope = vec2(0.0);
  for (int j = 0; j <= 2; j++) for (int i = 0; i <= 2; i++) {
    vec2 cid = base + vec2(float(i), float(j));
    vec3 h = rhash3(cid + seed * 7.13);
    float period = life * (1.0 + h.z);
    float tt = t / period + h.x * 13.7;
    float cycle = floor(tt);
    float tl = fract(tt) * period;                // seconds since impact
    vec3 h2 = rhash3(cid + cycle * 0.618 + seed);
    if (h2.z > rain) continue;                    // inactive this cycle
    vec2 c = (cid + 0.2 + 0.6 * h2.xy - seed) * cell;
    vec2 d = xz - c;
    float r = length(d);
    float R = 0.012 + 0.24 * tl;
    float w = 0.012 + 0.03 * tl;
    float x = (r - R) / w;
    if (abs(x) > 3.0) continue;
    float lambda = 0.016 + 0.01 * tl;
    float env = exp(-x * x) * exp(-tl * 2.5) * mix(0.3, 1.0, h2.x * h2.x);
    env *= (1.0 - smoothstep(0.9 * cell, 1.2 * cell, r)) * (1.0 - smoothstep(0.7 * period, period, tl));
    float ds = env * cos(6.2831 * (r - R) / lambda) * (0.22 + 0.16 * h.y);
    slope += ds * d / max(r, 1e-4);
  }
  return slope;
}
// Impact craters: a dimple ~1 cm wide at every drop impact, relaxing within ~60 ms. One jittered
// impact per cell and cycle (radius << cell: no neighbour search).
vec2 craterLayer(vec2 xz, float t, float cell, float life, float rain, float seed) {
  vec2 p = xz / cell + seed;
  vec2 id = floor(p);
  vec3 h = rhash3(id + seed * 3.1);
  float period = life * (1.0 + h.z);
  float tt = t / period + h.x * 11.3;
  float tl = fract(tt) * period;
  vec3 h2 = rhash3(id + floor(tt) * 0.731 + seed);
  if (h2.z > rain) return vec2(0.0);
  vec2 d = (p - id - (0.15 + 0.7 * h2.xy)) * cell;
  float sig = 0.004 + 0.006 * h.y * h.y;
  float A = 1.1 * exp(-tl / 0.06);
  return A * 2.0 * d / sig * exp(-dot(d, d) / (sig * sig));
}
// pix: pixel footprint (m). Rings (1.6-2.6 cm wavelength) and craters (~1 cm) are drawn only while
// they are resolved; beyond that their energy is roughness (and the stipple in the water shader).
vec3 rainRipples(vec2 xz, float t, float rain, float dist, float pix) {
  if (rain < 0.002) return vec3(0.0);
  float near = 1.0 - smoothstep(0.005, 0.011, pix);
  vec2 s = vec2(0.0);
  if (near > 0.0) {
    float density = clamp(rain * 1.4, 0.0, 1.0);
    s += rippleLayer(xz, t, 0.21, 0.55, density, 0.0);
    s += rippleLayer(xz, t + 0.31, 0.17, 0.5, density * 0.9, 3.7);
    s += rippleLayer(xz, t + 0.73, 0.27, 0.65, density * 0.8, 9.1);
    s += rippleLayer(xz, t + 0.17, 0.1, 0.45, density * 0.85, 13.3);
    s += rippleLayer(xz, t + 0.49, 0.12, 0.5, density * 0.85, 17.9);
    s *= near;
    // ~2600 impacts per m2 and second at the heaviest rate; resolved only within a few metres
    float cr = 1.0 - smoothstep(0.003, 0.006, pix);
    if (cr > 0.0) {
      // two layers on rotated, differently sized grids: no visible lattice
      const mat2 R1 = mat2(0.934, 0.358, -0.358, 0.934), R2 = mat2(0.799, -0.602, 0.602, 0.799);
      s += (R1 * craterLayer(transpose(R1) * xz, t, 0.043, 0.25, density * 0.8, 1.3)
          + R2 * craterLayer(transpose(R2) * xz, t + 0.11, 0.061, 0.3, density * 0.8, 5.9)) * cr;
    }
  }
  // sub-pixel ring energy -> isotropic roughness (per-axis slope variance)
  float rough = rain * 0.006 * (1.0 - near * 0.6);
  return vec3(s, rough);
}
`;

return { RAIN_SURFACE_GLSL };
})();
modules["ocean/foam"] = (() => {
// Procedural, tileable foam structure (no image assets).
// R: marbling threshold (ridged multi-scale noise): residual foam survives longest along the
//    veins, so decaying whitecaps turn into the lacy, marbled networks seen on real seas.
// G: fine bubble texture.  B: wind streak field (stretched along +x = downwind).
const { Program, Texture, Target, fullscreen, FULLSCREEN_VS } = modules["gl"];

const GEN_FS = `
in vec2 vUv;
out vec4 o;
float hash1(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
// periodic gradient noise in [-1, 1]
float gnoise(vec2 x, vec2 P) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash2(mod(i, P)) * 2.0 - 1.0, f);
  float b = dot(hash2(mod(i + vec2(1, 0), P)) * 2.0 - 1.0, f - vec2(1, 0));
  float c = dot(hash2(mod(i + vec2(0, 1), P)) * 2.0 - 1.0, f - vec2(0, 1));
  float d = dot(hash2(mod(i + vec2(1, 1), P)) * 2.0 - 1.0, f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.6;
}
float fbm(vec2 x, vec2 P, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 7; i++) { if (i >= oct) break; s += a * gnoise(x, P); n += a; x *= 2.0; P *= 2.0; a *= 0.5; }
  return s / n;
}
float ridged(vec2 x, vec2 P, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 6; i++) { if (i >= oct) break; s += a * abs(gnoise(x, P)); n += a; x *= 2.0; P *= 2.0; a *= 0.55; }
  return s / n;
}
vec2 voronoi(vec2 x, float P) {
  vec2 n = floor(x), f = fract(x);
  float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + hash2(mod(n + g, P)) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(vec2(d1, d2));
}
void main() {
  vec2 uv = vUv;
  // domain-warped ridged noise: veins (low values) where foam lingers
  vec2 w = vec2(fbm(uv * 3.0, vec2(3.0), 4), fbm(uv * 3.0 + 7.7, vec2(3.0), 4));
  vec2 q = uv + w * 0.08;
  float vein = ridged(q * 5.0, vec2(5.0), 5);              // 0 on veins
  float blob = fbm(q * 4.0 + 1.3, vec2(4.0), 5) * 0.5 + 0.5;
  float T = clamp(vein * 1.35 * 0.6 + blob * 0.55 - 0.08, 0.0, 1.0);
  // bubbles: small cells with bright rims
  vec2 v = voronoi(uv * 90.0, 90.0);
  float bub = 0.55 + 0.45 * smoothstep(0.0, 0.35, v.y - v.x);
  bub *= 0.85 + 0.15 * (fbm(uv * 40.0, vec2(40.0), 3) * 0.5 + 0.5);
  // streaks: anisotropic noise, 1:8 along x
  vec2 s = vec2(uv.x * 2.0, uv.y * 16.0);
  float streak = fbm(s, vec2(2.0, 16.0), 5) * 0.5 + 0.5;
  float sr = ridged(vec2(uv.x * 3.0, uv.y * 24.0) + w * 0.5, vec2(3.0, 24.0), 4);
  float S = clamp(0.55 * streak + 0.6 * sr, 0.0, 1.0);
  // A: connected lace network for the residual foam of gale-force seas: the borders of bubble
  // rafts form a cellular lattice, i.e. the edges (F2 - F1 = 0) of a domain-warped Voronoi diagram
  vec2 q2 = uv + w * 0.05;
  vec2 c1 = voronoi(q2 * 7.0, 7.0);
  vec2 c2 = voronoi(q2 * 17.0 + 3.1, 17.0);
  float net = min((c1.y - c1.x) * 1.7, (c2.y - c2.x) * 2.4 + 0.14);
  o = vec4(T, bub, S, clamp(net, 0.0, 1.0));
}`;

class FoamTexture {
  constructor(gl, size = 1024) {
    this.tex = new Texture(gl, { w: size, h: size, format: 'rgba8', wrap: 'repeat', mips: true, aniso: 8 });
    const prog = new Program(gl, FULLSCREEN_VS, GEN_FS, { label: 'foamgen' });
    fullscreen(gl, prog, {}, new Target(gl, [this.tex]));
    this.tex.genMips();
  }
}

// Returns vec2(coverage, thickness). f = accumulated whitecap foam density, lace = residual
// stage-B foam network (gale force) drawn as thin lines along the wind.
const FOAM_GLSL = `
uniform sampler2D uFoamTex;
uniform vec2 uWindDir;
uniform float uFoamStretch;   // 0: isotropic patches, 1: fully streaky (gale)
vec2 foamBump = vec2(0.0);
float foamCovA = 0.0;   // stage-A (actively breaking) coverage of the last call, for calibration
vec2 foamCoverage(vec2 xz, float f, float lace, float act, float dist) {
  vec2 w = uWindDir;
  vec2 p = vec2(dot(xz, w), dot(xz, vec2(-w.y, w.x)));
  // derivatives first: they must be evaluated in uniform control flow
  vec2 dpx = dFdx(p), dpy = dFdy(p);
  vec4 a = texture(uFoamTex, p / 5.5);
  vec4 b = texture(uFoamTex, p / 1.9 + vec2(0.37, 0.71));
  vec4 s = texture(uFoamTex, vec2(p.x / 45.0, p.y / 15.0) + vec2(0.13, 0.5));
  // large-scale structure stretches along the wind as it strengthens (wind rows of foam)
  vec4 big = texture(uFoamTex, vec2(p.x / (37.0 * (1.0 + 5.0 * uFoamStretch)), p.y / 37.0) + vec2(0.61, 0.27));
  // a crest breaks in segments of a few metres, not along its whole length
  float seg = texture(uFoamTex, vec2(p.x / 6.0, p.y / 8.0) + vec2(0.43, 0.19)).r;
  // wind rows: bands ~60 m long and a few metres wide along the wind (Langmuir convergence lines)
  float wr = texture(uFoamTex, vec2(p.x / 140.0, p.y / 24.0 + (big.g - 0.5) * 0.15) + vec2(0.71, 0.37)).b;
  // multi-scale threshold: the large component makes patch outlines ragged at metre scale
  // filament-scale threshold: foam structure lives at 0.3-2 m; the 37 m field only modulates
  float fineT = smoothstep(0.1, 0.5, max(length(dpx), length(dpy)));
  float T = big.r * 0.18 + a.r * 0.42 + mix(b.r, 0.5, fineT) * 0.4;
  T = mix(T, mix(T, s.b * 0.8 + big.g * 0.25, 0.45), uFoamStretch);
  vec2 dT = vec2(dFdx(T), dFdy(T));
  float fwT = abs(dT.x) + abs(dT.y);
  // footprint of a pixel in metres (geometric mean of the axes: what anisotropic filtering resolves)
  float fpm = sqrt(length(dpx) * length(dpy));
  float fpmMax = max(length(dpx), length(dpy));
  float fineA = smoothstep(0.1, 0.5, fpmMax);
  vec2 pl = vec2(p.x / (1.0 + 6.0 * uFoamStretch), p.y) + (vec2(a.r, b.r) - 0.5) * mix(0.6, 0.25, uFoamStretch);
  float va = texture(uFoamTex, pl / 4.2 + vec2(0.21, 0.83)).a;
  float vb = texture(uFoamTex, pl / 1.5 + vec2(0.57, 0.11)).a;
  float vein = va * 0.6 + vb * 0.4 * (1.0 - smoothstep(0.08, 0.3, fpmMax)) + 0.2 * smoothstep(0.08, 0.3, fpmMax);
  float fwV = fwidth(vein);
  if (f < 0.003 && lace < 0.003 && act < 0.003) return vec2(0.0);
  // densities in [0, 1): residual (stage B, seconds to tens of seconds) and active breaking (stage A)
  float F = 1.0 - exp(-f * 1.3);
  float A = min((1.0 - exp(-act * 2.0)) * mix(0.5, 1.0, smoothstep(0.25, 0.6, seg)) * 1.2, 1.0);
  // coverage = P(pattern < density): foam fills the low values of a pattern field first.
  //  Pa, active froth: metre-scale churn plus the raft network, so the rim of a breaking crest
  //      frays into filaments and specks, and only the core is solid (with holes)
  //  Pr, residual foam: the raft network dominates, so decaying foam opens up into lace and marbling
  // (cap cores are solid; only the rims fray along the raft network)
  float Pa = clamp(T * 0.8 + vein * 0.35 * (1.0 - smoothstep(0.5, 0.9, A)) - 0.12, 0.0, 1.0);
  float Pr = clamp(vein * 0.85 + T * 0.3 - 0.1, 0.0, 1.0);
  float far = smoothstep(0.4, 1.6, fpm);
  // crisp froth edges near, softening only as the structure becomes sub-pixel
  float edge = 0.035 + fwT * 0.6 + fwV * 0.4 + far * 0.2 + 0.12 * fineA;
  // residual foam gathers into wind rows (streaks along the wind) as the gale strengthens
  // (ragged edges: the metre-scale structure frays the rows)
  float wrr = wr + (a.r - 0.5) * 0.22 + (b.r - 0.5) * 0.12;
  float Fs = F * mix(1.0, 0.25 + 1.6 * pow(smoothstep(0.2, 0.7, wrr), 2.0), uFoamStretch);
  // a bubble raft never fills its cells: the centres stay open, so old foam stays a network
  // (very dense old foam, as in a gale, does fill most of its cells)
  float mA = A * 1.08 - Pa, mR = Fs * mix(0.62, 0.9, smoothstep(0.5, 0.95, F)) - Pr;
  float covA = smoothstep(-edge, edge, mA) * smoothstep(0.08, 0.22, A);
  // residual foam is a thinner bubble raft: translucent, the water shows through
  // ... and thins as it ages: old foam is a translucent film that takes the water's tint
  // (below a minimum density old foam is an invisible film: no isolated specks on pattern minima)
  float eR = max(edge, max(0.12, 1.5 * fwV));
  float covR = smoothstep(-eR, eR, mR) * mix(0.45, 0.92, smoothstep(0.15, 0.7, F));
  covR *= smoothstep(0.12, 0.3, Fs);
  // where the raft network is unresolved, its mean coverage
  covR = mix(covR, clamp(Fs * 0.25, 0.0, 1.0) * 0.85 * smoothstep(0.12, 0.3, Fs), smoothstep(0.1, 0.25, 0.85 * fwV + 0.3 * fwT));
  // far away the structure is sub-pixel: the expected coverage (energy conserving)
  covA = mix(covA, clamp(A * 0.95 * (0.7 + 0.6 * seg), 0.0, 1.0), far);
  covR = mix(covR, clamp(Fs * 0.4, 0.0, 1.0) * 0.85 * smoothstep(0.12, 0.3, Fs), far);
  float cov = max(covA, covR);
  foamCovA = covA;
  // residual lace: thin vein lines, stretched along the wind, thicker as the gale strengthens
  float lc = 0.0;
  if (lace > 0.003) {
    // lace persists where whitecaps broke recently (old foam f) and in wind-row patches (big.b)
    // lace persists only where foam actually was (old foam f), patchy at the wind-row scale
    float rafts = smoothstep(0.01, 0.15, f) * smoothstep(0.15, 0.6, big.b) * smoothstep(0.35, 0.65, wrr);
    float wid = (0.05 + lace * 0.18) * (0.6 + rafts);
    // a translucent bubble film, not opaque paint; once the lines are thinner than ~2.5 px they
    // fade to their mean coverage instead of breaking into hairline confetti
    float lcMean = lace * 0.08 * rafts;
    lc = (1.0 - smoothstep(wid * 0.4, wid * 1.6, vein)) * smoothstep(0.0, 0.08, lace) * rafts * 0.28;
    lc = mix(lcMean, lc, smoothstep(1.5, 3.0, wid / max(fwV, 1e-4)) * (1.0 - far));
  }
  float bub = mix(a.g * 0.45 + b.g * 0.35 + big.r * 0.2, 0.8, far);
  // optical thickness: dense where the foam far exceeds its threshold, thin near its edges
  float thick = mix(max(smoothstep(0.0, 0.3, mA), smoothstep(0.0, 0.3, mR) * 0.6), max(mix(0.35, 0.85, smoothstep(0.1, 0.6, A)) * mix(0.6, 1.0, seg), clamp(Fs * 0.45 * 1.3, 0.0, 1.0)), far) * bub;
  // churned texture inside dense whitecaps: brightness varies with bubble size, coverage stays solid
  thick *= mix(0.6 + 0.4 * smoothstep(0.2, 0.8, b.g * 0.6 + a.g * 0.4), 1.0, far);
  // relief of the bubble mass: world-space slope of the structure field (treated as ~15 cm of height),
  // recovered from screen derivatives, for side-lit shading of the foam
  mat2 Mj = mat2(dpx.x, dpy.x, dpx.y, dpy.y);
  float det = determinant(Mj);
  vec2 grad = abs(det) > 1e-12 ? inverse(Mj) * dT : vec2(0.0);
  grad = clamp(grad * 0.4, vec2(-1.5), vec2(1.5)) * (1.0 - far);
  foamBump = grad.x * w + grad.y * vec2(-w.y, w.x);
  // caps fade as they age downwind; lace is a thin translucent bubble film
  thick *= mix(0.85, 1.0, A / (A + F + 1e-3));
  // fresh caps have an opaque white core; dense old foam stays a solid raft
  thick = max(thick, covA * smoothstep(0.25, 0.6, A) * mix(0.55, 0.95, a.r * 0.5 + seg * 0.5));
  thick = max(thick, smoothstep(0.4, 0.85, Fs) * smoothstep(0.0, 0.2, mR) * mix(0.3, 0.65, smoothstep(0.05, 0.3, A)));
  thick = max(thick, lc * 0.5);
  return vec2(max(cov, lc), thick);
}
`;

return { FoamTexture, FOAM_GLSL };
})();
modules["ocean/ocean"] = (() => {
// GPU FFT ocean (Tessendorf) with 4 cascades.
// Spectrum: fetch-limited JONSWAP wind sea (Donelan-Banner spreading) + narrow-band swell.
// Each cascade outputs displacement (+ accumulated foam) and slope moments for LEAN-style
// roughness (Bruneton et al. 2010): the slope variance lost by mip filtering becomes BRDF width.
const { Program, Texture, Target, fullscreen, FULLSCREEN_VS } = modules["gl"];
const { rng } = modules["math"];

const N = 256;
const CASCADES = [
  { L: 1800, },
  { L: 117, },
  { L: 21, },
  { L: 3.7, },
];
const G = 9.81;
const SIGMA_RHO = 7.4e-5; // surface tension / density (m^3/s^2): capillary term of the dispersion

const COMMON = `
const float PI = 3.14159265359;
const float G = 9.81;
const float SIGMA_RHO = ${SIGMA_RHO};
float omegaOf(float k) { return sqrt(G * k + SIGMA_RHO * k * k * k); }
float domegadk(float k) { return (G + 3.0 * SIGMA_RHO * k * k) / (2.0 * omegaOf(k)); }
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
`;

const SPECTRUM_FS = COMMON + `
uniform sampler2D uNoise;
uniform float uL;
uniform vec2 uBand;        // kmin, kmax for this cascade
uniform vec4 uWind;        // U10 (m/s), fetch (m), direction (rad), amplitude scale
uniform vec4 uSwell;       // Hs (m), peak period (s), direction (rad), spread exponent s
uniform float uShortCut;   // damping length for very short waves
uniform float uSpreadBlend; // a confused storm sea: broad cos^2s spreading blended in
out vec4 o;

// Elfouhaily, Chapron, Katsaros & Vandemark (1997) unified spectrum: JONSWAP-like long waves
// plus a Phillips/Kitaigorodskii short-wave regime calibrated to Cox-Munk slope statistics.
// Returns the omnidirectional wavenumber spectrum S(k) (m^3); kp is the spectral peak.
float elfouhaily(float k, float U, float fetch, out float kp, out float delta) {
  float ko = G / (U * U);
  float X = ko * fetch;
  float Om = clamp(0.84 * pow(tanh(pow(X / 2.2e4, 0.4)), -0.75), 0.84, 5.0);
  kp = ko * Om * Om;
  float cp = sqrt(G / kp);
  const float km = 370.0, cm = 0.23;
  float c = sqrt(G / k * (1.0 + (k / km) * (k / km)));
  float Lpm = exp(-1.25 * (kp / k) * (kp / k));
  float gamma = Om <= 1.0 ? 1.7 : 1.7 + 6.0 * log(Om) / log(10.0);
  float sigma = 0.08 * (1.0 + 4.0 / (Om * Om * Om));
  float r = sqrt(k / kp) - 1.0;
  float Jp = pow(gamma, exp(-r * r / (2.0 * sigma * sigma)));
  float Fp = Lpm * Jp * exp(-Om / sqrt(10.0) * r);
  float Bl = 0.5 * 0.006 * pow(Om, 0.55) * (cp / c) * Fp;
  float ustar = 0.03795 * U; // sqrt(Cd10N = 0.00144) * U10
  // clamped: no capillary-gravity energy below ~2.2 m/s (the fit goes negative there)
  float alpham = max(ustar <= cm ? 0.01 * (1.0 + log(ustar / cm)) : 0.01 * (1.0 + 3.0 * log(ustar / cm)), 0.0);
  float Fm = Lpm * Jp * exp(-0.25 * (k / km - 1.0) * (k / km - 1.0));
  float Bh = 0.5 * alpham * (cm / c) * Fm;
  delta = tanh(0.1733 + 4.0 * pow(c / cp, 2.5) + 0.13 * ustar / cm * pow(cm / c, 2.5));
  return (Bl + Bh) / (k * k * k);
}

float donelanBanner(float theta, float r) {
  r = clamp(r, 0.56, 10.0);
  float beta;
  if (r < 0.95) beta = 2.61 * pow(r, 1.3);
  else if (r < 1.6) beta = 2.28 * pow(r, -1.3);
  else beta = pow(10.0, -0.4 + 0.8393 * exp(-0.567 * log(r * r)));
  float c = cosh(clamp(beta * theta, -15.0, 15.0));
  return beta / (2.0 * tanh(beta * PI)) / (c * c);
}

// Bretschneider/JONSWAP-shaped swell with prescribed Hs, gamma = 5 (narrow).
float swellSpectrum(float w, float Hs, float Tp) {
  float wp = 2.0 * PI / Tp;
  float gamma = 5.0;
  float sigma = w <= wp ? 0.07 : 0.09;
  float d = (w - wp) / (sigma * wp);
  float r = exp(-0.5 * d * d);
  return (5.0 / 16.0) * Hs * Hs * pow(wp, 4.0) / pow(w, 5.0) * exp(-1.25 * pow(wp / w, 4.0))
       * (1.0 - 0.287 * log(gamma)) * pow(gamma, r);
}
float cos2s(float theta, float s) {
  // normalized cos^{2s}(theta/2): Gamma(s+1)/(2 sqrt(pi) Gamma(s+1/2)) ~ sqrt(s + 0.25 + 1/(32 s)) / (2 sqrt(pi))
  float norm = sqrt(s + 0.25 + 1.0 / (32.0 * s)) / (2.0 * sqrt(PI));
  return norm * pow(abs(cos(0.5 * theta)), 2.0 * s);
}

float wrapAngle(float a) { return mod(a + PI, 2.0 * PI) - PI; }

// 2D wavenumber spectrum Psi(kx, kz) (m^4): integral over the k-plane = elevation variance
float spectrum(vec2 k) {
  float kl = length(k);
  if (kl < uBand.x || kl >= uBand.y || kl < 1e-5) return 0.0;
  float th = atan(k.y, k.x);
  float U = max(uWind.x, 0.5);
  float kp, delta;
  float S = elfouhaily(kl, U, uWind.y, kp, delta) * uWind.w;
  float tw = wrapAngle(th - uWind.z);
  // ECKV spreading (1 + delta cos 2phi)/2pi made downwind-dominant; narrow Donelan-Banner near the peak
  const float eps = 0.06;
  float eckv = (1.0 + delta * cos(2.0 * tw)) / (2.0 * PI) * (abs(tw) < 0.5 * PI ? 1.0 : eps) * 2.0 / (1.0 + eps);
  float db = donelanBanner(tw, sqrt(kl / kp));
  float D = mix(db, eckv, smoothstep(1.4, 3.5, kl / kp));
  D = mix(D, cos2s(tw, 4.0), uSpreadBlend * smoothstep(1.5, 4.0, kl / kp));
  float Psi = S / kl * D;
  if (uSwell.x > 0.0) {
    float w = omegaOf(kl);
    float ts = wrapAngle(th - uSwell.z);
    Psi += swellSpectrum(w, uSwell.x, uSwell.y) * cos2s(ts, uSwell.w) * domegadk(kl) / kl;
  }
  return Psi * exp(-kl * kl * uShortCut * uShortCut);
}

void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  float n = float(textureSize(uNoise, 0).x);
  float dk = 2.0 * PI / uL;
  vec2 k = (vec2(id) - n * 0.5) * dk;
  ivec2 mid = (ivec2(n) - id) % ivec2(n);
  if (id.x == 0 || id.y == 0) { o = vec4(0.0); return; } // unpaired Nyquist modes
  vec2 xi = texelFetch(uNoise, id, 0).xy;
  vec2 xm = texelFetch(uNoise, mid, 0).xy;
  // E|h0|^2 = S(k) dk^2 / 2 so that the real field variance equals the spectrum integral.
  float a0 = sqrt(max(spectrum(k), 0.0) * dk * dk * 0.25);
  float am = sqrt(max(spectrum(-k), 0.0) * dk * dk * 0.25);
  vec2 h0 = xi * a0;
  vec2 hm = xm * am;
  o = vec4(h0, hm.x, -hm.y); // h0(k), conj(h0(-k))
}`;

const EVOLVE_FS = COMMON + `
uniform sampler2D uH0;
uniform float uL;
uniform float uTime;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  float n = float(textureSize(uH0, 0).x);
  vec2 k = (vec2(id) - n * 0.5) * (2.0 * PI / uL);
  float kl = max(length(k), 1e-6);
  vec4 h0 = texelFetch(uH0, id, 0);
  // dispersion quantised to a 1000 s repeat period (Tessendorf) keeps the fp32 phase small
  const float W0 = 2.0 * PI / 1000.0;
  float ph = floor(omegaOf(kl) / W0) * W0 * uTime;
  // exp(-i w t) with field exp(+i k.x): energy at k travels towards +k (downwind)
  vec2 e = vec2(cos(ph), -sin(ph));
  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
  vec2 ih = vec2(-h.y, h.x);
  vec2 Dx = ih * (k.x / kl);
  vec2 Dz = ih * (k.y / kl);
  vec2 Dy = h;
  vec2 Dyx = ih * k.x;
  vec2 Dyz = ih * k.y;
  vec2 Dxx = -h * (k.x * k.x / kl);
  vec2 Dzz = -h * (k.y * k.y / kl);
  vec2 Dxz = -h * (k.x * k.y / kl);
  // pack two real fields into one complex signal: A + iB
  o0 = vec4(Dx.x - Dz.y, Dx.y + Dz.x, Dy.x - Dxz.y, Dy.y + Dxz.x);
  o1 = vec4(Dyx.x - Dyz.y, Dyx.y + Dyz.x, Dxx.x - Dzz.y, Dxx.y + Dzz.x);
}`;

// Radix-2 Stockham autosort pass (inverse transform).
const FFT_FS = COMMON + `
uniform sampler2D uIn0;
uniform sampler2D uIn1;
uniform int uStage;
uniform int uDir;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  int n = textureSize(uIn0, 0).x;
  int i = uDir == 0 ? id.x : id.y;
  int ns = 1 << uStage;
  int r = i & (2 * ns - 1);
  int k = r & (ns - 1);
  int j = (i >> (uStage + 1)) * ns + k;
  ivec2 a = id, b = id;
  if (uDir == 0) { a.x = j; b.x = j + n / 2; } else { a.y = j; b.y = j + n / 2; }
  float ang = PI * float(k) / float(ns);
  vec2 w = vec2(cos(ang), sin(ang));
  vec4 x0 = texelFetch(uIn0, a, 0), x1 = texelFetch(uIn0, b, 0);
  vec4 y0 = texelFetch(uIn1, a, 0), y1 = texelFetch(uIn1, b, 0);
  vec4 t0 = vec4(cmul(x1.xy, w), cmul(x1.zw, w));
  vec4 t1 = vec4(cmul(y1.xy, w), cmul(y1.zw, w));
  bool top = r < ns;
  o0 = top ? x0 + t0 : x0 - t0;
  o1 = top ? y0 + t1 : y0 - t1;
}`;

const ASSEMBLE_FS = `
uniform sampler2D uF0;
uniform sampler2D uF1;
uniform sampler2D uPrev;
uniform sampler2D uPrevA;
// bicubic Catmull-Rom of the foam channel at a texel-space position (periodic)
float foamCR(sampler2D tex, vec2 pos) {
  ivec2 n = textureSize(tex, 0);
  vec2 p = pos - 0.5;
  vec2 i = floor(p), f = p - i;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  float r = 0.0;
  for (int y = -1; y <= 2; y++) {
    float wy = y == -1 ? w0.y : y == 0 ? w1.y : y == 1 ? w2.y : w3.y;
    for (int x = -1; x <= 2; x++) {
      float wx = x == -1 ? w0.x : x == 0 ? w1.x : x == 1 ? w2.x : w3.x;
      ivec2 c = (ivec2(i) + ivec2(x, y) + n) % n;
      r += texelFetch(tex, c, 0).w * wx * wy;
    }
  }
  return r;
}
uniform float uLambda;
uniform float uDt;
uniform vec3 uFoam;  // x: jacobian threshold bias, y: generation gain, z: decay rate (1/s)
uniform vec2 uDrift; // foam advection by the wind drift (texture uv per second)
layout(location = 0) out vec4 oDisp;
layout(location = 1) out vec4 oSlope;
layout(location = 2) out vec4 oActive;
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  float sgn = ((id.x + id.y) & 1) == 1 ? -1.0 : 1.0;
  vec4 a = texelFetch(uF0, id, 0) * sgn;
  vec4 b = texelFetch(uF1, id, 0) * sgn;
  float Dx = a.x, Dz = a.y, Dy = a.z, Dxz = a.w;
  float Dyx = b.x, Dyz = b.y, Dxx = b.z, Dzz = b.w;
  float jx = 1.0 + uLambda * Dxx;
  float jz = 1.0 + uLambda * Dzz;
  float J = jx * jz - uLambda * uLambda * Dxz * Dxz;
  vec2 s = vec2(Dyx / max(jx, 0.25), Dyz / max(jz, 0.25));
  // residual foam drifts downwind with the surface (semi-Lagrangian, bilinear: smears into streaks)
  // Catmull-Rom resampling keeps streaks crisp (bilinear would diffuse them by metres per second)
  float prev = max(foamCR(uPrev, vec2(id) + 0.5 - uDrift * uDt * vec2(textureSize(uPrev, 0))), 0.0);
  float foam = prev * exp(-uFoam.z * uDt);
  foam += max(uFoam.x - J, 0.0) * uFoam.y * uDt;
  foam = min(foam, 3.0);
  // active breaking: the same generation, but it lives only while the crest is spilling (~0.4 s)
  float act = texelFetch(uPrevA, id, 0).r * exp(-2.5 * uDt) + max(uFoam.x - J, 0.0) * uFoam.y * uDt * 2.5;
  oActive = vec4(min(act, 2.0), 0.0, 0.0, 1.0);
  oDisp = vec4(Dx * uLambda, Dy, Dz * uLambda, foam);
  oSlope = vec4(s, s * s);
}`;

class Ocean {
  // res: FFT size per cascade (power of two). Fine cascades can run at 128 on slower GPUs.
  constructor(gl, res = [N, N, N, N]) {
    this.gl = gl;
    this.cascades = CASCADES.map((c, i) => ({ ...c, N: res[i] }));
    const dk = (L) => (2 * Math.PI) / L;
    // band limits: cascade i covers [6*dk_i, 6*dk_{i+1})
    for (let i = 0; i < this.cascades.length; i++) {
      const c = this.cascades[i];
      c.kmin = i === 0 ? dk(c.L) * 0.5 : 6 * dk(c.L);
      c.kmax = i === this.cascades.length - 1 ? 1e9 : 6 * dk(this.cascades[i + 1].L);
      c.texel = c.L / c.N;
    }
    this.progSpectrum = new Program(gl, FULLSCREEN_VS, SPECTRUM_FS, { label: 'spectrum' });
    this.progEvolve = new Program(gl, FULLSCREEN_VS, EVOLVE_FS, { label: 'evolve' });
    this.progFFT = new Program(gl, FULLSCREEN_VS, FFT_FS, { label: 'fft' });
    this.progAssemble = new Program(gl, FULLSCREEN_VS, ASSEMBLE_FS, { label: 'assemble' });

    const f32 = (w) => new Texture(gl, { w, h: w, format: 'rgba32f', filter: 'nearest' });
    // shared FFT ping-pong buffers (two MRT pairs) per resolution
    this.fft = {};
    for (const n of new Set(res)) {
      const A = [f32(n), f32(n)], B = [f32(n), f32(n)];
      this.fft[n] = { A, B, tA: new Target(gl, A), tB: new Target(gl, B) };
    }

    const r = rng(1337);
    this.cascades.forEach((c, i) => {
      const n = c.N;
      const noise = new Float32Array(n * n * 4);
      for (let j = 0; j < noise.length; j++) noise[j] = r.gauss();
      c.noise = new Texture(gl, { w: n, h: n, format: 'rgba32f', filter: 'nearest', data: noise });
      c.h0 = f32(n);
      c.h0Target = new Target(gl, [c.h0]);
      const mk = () => new Texture(gl, { w: n, h: n, format: 'rgba16f', wrap: 'repeat', mips: true, aniso: 16 });
      c.disp = [mk(), mk()];
      c.slope = [mk(), mk()];
      const mkA = () => new Texture(gl, { w: n, h: n, format: 'r16f', wrap: 'repeat', mips: true, aniso: 16 });
      c.active = [mkA(), mkA()];
      c.targets = [new Target(gl, [c.disp[0], c.slope[0], c.active[0]]), new Target(gl, [c.disp[1], c.slope[1], c.active[1]])];
      c.cur = 0;
      // clear foam history
      for (const t of c.targets) { t.bind(); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    });
    this.params = null;
    this.lambda = 1.0;
    this.drift = [0, 0]; // m/s
  }

  // params: { wind, fetch, dir, scale, swellHs, swellT, swellDir, swellSpread, spreadBlend, choppy }
  setSpectrum(p) {
    const gl = this.gl;
    const key = JSON.stringify(p);
    if (key === this.paramsKey) return;
    this.paramsKey = key;
    this.params = { ...p };
    for (const c of this.cascades) {
      fullscreen(gl, this.progSpectrum, {
        uNoise: c.noise,
        uL: c.L,
        uBand: [c.kmin, c.kmax],
        uWind: [p.wind, p.fetch, p.dir, p.scale],
        uSwell: [p.swellHs, p.swellT, p.swellDir, p.swellSpread],
        uShortCut: 0.004, uSpreadBlend: p.spreadBlend ?? 0,
      }, c.h0Target);
    }
    this.stats = computeStats(p, this.cascades);
  }

  update(time, dt, foam) {
    const gl = this.gl;
    const P = this.prof;
    this.cascades.forEach((c, ci) => {
      P && P.section('o.evolve');
      // breaking criterion: J below 1 - z * sigma_J, sigma_J ~ lambda * sqrt(mss of the band)
      const sigmaJ = this.lambda * Math.sqrt(Math.max(this.stats.bandMss[ci], 1e-8));
      const threshold = 1 - foam[0] * sigmaJ;
      const gain = foam[1] / Math.max(sigmaJ, 0.02);
      const F = this.fft[c.N];
      const stages = Math.log2(c.N);
      fullscreen(gl, this.progEvolve, { uH0: c.h0, uL: c.L, uTime: ((time % 1000) + 1000) % 1000 }, F.tA);
      P && P.section('o.fft');
      let src = F.A, dst = F.tB, dstT = F.B;
      for (let dir = 0; dir < 2; dir++) {
        for (let s = 0; s < stages; s++) {
          fullscreen(gl, this.progFFT, { uIn0: src[0], uIn1: src[1], uStage: s, uDir: dir }, dst);
          const t = src; src = dstT; dstT = t;
          dst = dst === F.tB ? F.tA : F.tB;
        }
      }
      // src now holds the spatial-domain result
      P && P.section('o.assemble');
      const next = 1 - c.cur;
      fullscreen(gl, this.progAssemble, {
        uF0: src[0], uF1: src[1], uPrev: c.disp[c.cur], uPrevA: c.active[c.cur],
        uLambda: this.lambda, uDt: dt, uFoam: [threshold, gain, foam[2]],
        uDrift: [this.drift[0] / c.L, this.drift[1] / c.L],
      }, c.targets[next]);
      c.cur = next;
      P && P.section('o.mips');
      c.disp[c.cur].genMips();
      c.slope[c.cur].genMips();
      c.active[c.cur].genMips();
    });
  }

  textures() {
    return {
      disp: this.cascades.map((c) => c.disp[c.cur]),
      slope: this.cascades.map((c) => c.slope[c.cur]),
      active: this.cascades.map((c) => c.active[c.cur]),
      sizes: this.cascades.map((c) => c.L),
      texels: this.cascades.map((c) => c.texel),
    };
  }
}

// CPU statistics of the spectrum: significant wave height and resolved mean-square slope,
// used to derive the unresolved (sub-cascade) slope variance from Cox & Munk.
function elfouhailyCPU(k, U, fetch) {
  const ko = G / (U * U);
  const Om = Math.min(Math.max(0.84 * Math.pow(Math.tanh(Math.pow((ko * fetch) / 2.2e4, 0.4)), -0.75), 0.84), 5);
  const kp = ko * Om * Om, cp = Math.sqrt(G / kp), km = 370, cm = 0.23;
  const c = Math.sqrt((G / k) * (1 + (k / km) ** 2));
  const Lpm = Math.exp(-1.25 * (kp / k) ** 2);
  const gamma = Om <= 1 ? 1.7 : 1.7 + 6 * Math.log10(Om);
  const sigma = 0.08 * (1 + 4 / Om ** 3);
  const r = Math.sqrt(k / kp) - 1;
  const Jp = Math.pow(gamma, Math.exp((-r * r) / (2 * sigma * sigma)));
  const Bl = 0.5 * 0.006 * Math.pow(Om, 0.55) * (cp / c) * Lpm * Jp * Math.exp((-Om / Math.sqrt(10)) * r);
  const ustar = 0.03795 * U;
  const am = Math.max(ustar <= cm ? 0.01 * (1 + Math.log(ustar / cm)) : 0.01 * (1 + 3 * Math.log(ustar / cm)), 0);
  const Bh = 0.5 * am * (cm / c) * Lpm * Jp * Math.exp(-0.25 * (k / km - 1) ** 2);
  return { S: (Bl + Bh) / k ** 3, kp };
}
function swellCPU(w, Hs, Tp) {
  if (Hs <= 0) return 0;
  const wp = (2 * Math.PI) / Tp, gamma = 5;
  const sigma = w <= wp ? 0.07 : 0.09;
  const d = (w - wp) / (sigma * wp);
  return (5 / 16) * Hs * Hs * Math.pow(wp, 4) / Math.pow(w, 5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) *
    (1 - 0.287 * Math.log(gamma)) * Math.pow(gamma, Math.exp(-0.5 * d * d));
}
function computeStats(p, cascades) {
  const U = Math.max(p.wind, 0.3);
  const kminAll = cascades[0].kmin;
  const last = cascades[cascades.length - 1];
  const kmaxAll = (Math.PI * last.N) / last.L;
  let m0 = 0, mss = 0;
  const band = cascades.map(() => 0);
  const steps = 4000;
  const lk0 = Math.log(kminAll), lk1 = Math.log(kmaxAll);
  for (let i = 0; i < steps; i++) {
    const lk = lk0 + ((i + 0.5) / steps) * (lk1 - lk0);
    const k = Math.exp(lk);
    const dkk = k * ((lk1 - lk0) / steps);
    const w = Math.sqrt(G * k + SIGMA_RHO * k * k * k);
    const dwdk = (G + 3 * SIGMA_RHO * k * k) / (2 * w);
    const S = elfouhailyCPU(k, U, p.fetch).S * p.scale + swellCPU(w, p.swellHs, p.swellT) * dwdk;
    const Sk = S * Math.exp(-k * k * 0.004 * 0.004);
    m0 += Sk * dkk;
    mss += k * k * Sk * dkk;
    for (let c = 0; c < cascades.length; c++) if (k >= cascades[c].kmin && k < cascades[c].kmax) band[c] += k * k * Sk * dkk;
  }
  const coxMunk = 0.003 + 0.00512 * U;
  return { hs: 4 * Math.sqrt(m0), resolvedMss: mss, coxMunk, unresolved: Math.max(coxMunk - mss, 0.002), bandMss: band };
}

return { CASCADES, Ocean, SPECTRUM_FS, EVOLVE_FS, FFT_FS, ASSEMBLE_FS };
})();
modules["ocean/probe"] = (() => {
// Samples the ocean surface under the camera (height, mean slope over a boat-sized footprint,
// horizontal orbital displacement) and reads it back without stalling (PBO + fence).
const { Program, Texture, Target, fullscreen, FULLSCREEN_VS } = modules["gl"];

const PROBE_FS = `
uniform sampler2D uDisp[3];
uniform sampler2D uSlope[3];
uniform float uSize[4];
uniform float uTexel[4];
uniform vec2 uXZ;
uniform float uFootprint;   // metres: waves shorter than this barely move the boat
out vec4 o;
vec3 disp(vec2 xz) {
  float l = log2(uFootprint);
  vec3 D = textureLod(uDisp[0], xz / uSize[0], max(l - log2(uTexel[0]), 0.0)).xyz;
  D += textureLod(uDisp[1], xz / uSize[1], max(l - log2(uTexel[1]), 0.0)).xyz;
  D += textureLod(uDisp[2], xz / uSize[2], max(l - log2(uTexel[2]), 0.0)).xyz;
  return D;
}
void main() {
  int i = int(gl_FragCoord.x);
  // invert the horizontal (choppy) displacement: find x0 with x0 + D(x0) = x
  vec2 x0 = uXZ;
  for (int k = 0; k < 4; k++) x0 = uXZ - disp(x0).xz;
  vec3 D = disp(x0);
  if (i == 0) { o = vec4(D, 1.0); return; }
  float l = log2(uFootprint * 1.5);
  vec2 s = textureLod(uSlope[0], x0 / uSize[0], max(l - log2(uTexel[0]), 0.0)).xy;
  s += textureLod(uSlope[1], x0 / uSize[1], max(l - log2(uTexel[1]), 0.0)).xy;
  s += textureLod(uSlope[2], x0 / uSize[2], max(l - log2(uTexel[2]), 0.0)).xy;
  o = vec4(s, 0.0, 1.0);
}`;

class OceanProbe {
  constructor(gl) {
    this.gl = gl;
    this.prog = new Program(gl, FULLSCREEN_VS, PROBE_FS, { label: 'probe' });
    this.tex = new Texture(gl, { w: 2, h: 1, format: 'rgba32f', filter: 'nearest' });
    this.target = new Target(gl, [this.tex]);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 32, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.data = new Float32Array(8);
    this.result = { height: 0, dx: 0, dz: 0, sx: 0, sz: 0 };
    this.fence = null;
  }

  // sync: blocking readback (deterministic offline rendering); otherwise 1-3 frames latency.
  run(ot, xz, footprint, sync = false) {
    const gl = this.gl;
    if (this.fence && !sync) {
      if (gl.clientWaitSync(this.fence, 0, 0) !== gl.TIMEOUT_EXPIRED) {
        gl.deleteSync(this.fence);
        this.fence = null;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.data);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        this.decode();
      }
    }
    if (this.fence && !sync) return this.result;
    fullscreen(gl, this.prog, {
      uDisp: ot.disp.slice(0, 3), uSlope: ot.slope.slice(0, 3), uSize: ot.sizes, uTexel: ot.texels, uXZ: xz, uFootprint: footprint,
    }, this.target);
    if (sync) {
      gl.readPixels(0, 0, 2, 1, gl.RGBA, gl.FLOAT, this.data);
      this.decode();
      return this.result;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.readPixels(0, 0, 2, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return this.result;
  }

  decode() {
    const d = this.data;
    this.result = { dx: d[0], height: d[1], dz: d[2], sx: d[4], sz: d[5] };
  }
}

return { OceanProbe, PROBE_FS };
})();
modules["ocean/water"] = (() => {
// Ocean surface: camera-centred polar grid displaced by the FFT cascades, shaded with
// a slope-variance (LEAN / Bruneton 2010) Beckmann BRDF, physically based water-leaving
// radiance, crest subsurface scattering, foam and aerial perspective.
const { Program, makeMesh } = modules["gl"];
const { SKY_LOOKUP_GLSL } = modules["sky/atmosphere"];
const { FOAM_GLSL } = modules["ocean/foam"];
const { RAIN_SURFACE_GLSL } = modules["fx/ripples"];

const VS = `
layout(location = 0) in vec2 aPolar; // radius (m), angle (rad)
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform sampler2D uDisp[3];
uniform float uSize[4];
uniform float uTexel[4];
uniform float uAngStep;
uniform float uDispScale;
out vec3 vWorld;
out vec2 vXZ;
out float vDisp;
void main() {
  float r = aPolar.x;
  vec2 xz = uCamPos.xz + vec2(cos(aPolar.y), sin(aPolar.y)) * r;
  // vertex spacing at this ring -> mip level per cascade (filters waves the mesh cannot carry)
  float spacing = max(r * uAngStep, 0.02);
  vec3 D = vec3(0.0);
  float lsp = log2(spacing * 1.5);
  D += textureLod(uDisp[0], xz / uSize[0], max(lsp - log2(uTexel[0]), 0.0)).xyz;
  D += textureLod(uDisp[1], xz / uSize[1], max(lsp - log2(uTexel[1]), 0.0)).xyz;
  D += textureLod(uDisp[2], xz / uSize[2], max(lsp - log2(uTexel[2]), 0.0)).xyz;
  D *= uDispScale;
  // fade displacement where the mesh is extremely coarse (far field)
  vec3 P = vec3(xz.x + D.x, D.y, xz.y + D.z);
  // earth curvature
  float dr = length(P.xz - uCamPos.xz);
  P.y -= dr * dr / (2.0 * 6360000.0);
  vWorld = P;
  vXZ = xz;
  vDisp = D.y;
  gl_Position = uViewProj * vec4(P, 1.0);
}`;

const FS = SKY_LOOKUP_GLSL + FOAM_GLSL + RAIN_SURFACE_GLSL + `
in vec3 vWorld;
in vec2 vXZ;
in float vDisp;
out vec4 oColor;
uniform vec3 uCamPos;
uniform sampler2D uDisp[3];
uniform sampler2D uSlope[4];
uniform sampler2D uActive;      // active breaking of the main whitecap cascade (117 m)
uniform sampler2D uActive0;     // active breaking of the dominant waves (1800 m cascade)
uniform float uSize[4];
uniform float uTexel[4];
uniform sampler2D uEnv;          // reflection environment (equirect, mips = roughness)
uniform float uUnresolved;       // unresolved mean square slope (Cox-Munk remainder)
uniform float uMssTotal;         // total mean square slope of the surface (Cox-Munk)
uniform float uLongSlope;        // rms slope of the dominant (1800 m cascade) waves
uniform float uGlintArea;        // area of a glinting capillary facet (m2)
uniform vec4 uBolt;              // ground strike: foot xz, channel top height, channel radiance (0: none)
uniform float uHs;
uniform float uGlintExp;          // glints integrated by the exposure (long at night)
uniform vec3 uRrs;               // water-leaving remote sensing reflectance (1/sr)
uniform vec3 uSSS;               // crest scatter colour * strength
uniform float uFoamAmount;
uniform float uFoamLace;         // residual foam lace everywhere at gale force (stage-B whitecaps)
uniform float uTime;
uniform float uRain;
uniform vec3 uGust;              // x: gustiness 0..1, yz: downwind drift of the gust pattern (m)
float ghash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ghash(i), ghash(i + vec2(1, 0)), f.x), mix(ghash(i + vec2(0, 1)), ghash(i + vec2(1, 1)), f.x), f.y);
}
uniform vec3 uFlash;             // lightning illuminance
uniform int uDebug;
uniform vec3 uDbgMask; // debug: reflection, sun, body multipliers

const float M_PI = 3.14159265359;

vec2 equirectUv(vec3 d) {
  return vec2(atan(d.z, d.x) / (2.0 * M_PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / M_PI);
}
// Sky seen by a rough facet ensemble: reflected rays spread by el (radians) in elevation. Tilting a
// facet sideways turns a reflected ray of elevation e by only ~el tan(e) in azimuth, so at grazing
// angles the blur is a narrow vertical streak, not a disk (a disk would average in sky far to the
// side: the sun's aureole). Hardware anisotropic filtering takes the streak.
vec3 envSample(vec3 d, float el) {
  d.y = max(d.y, 0.0);
  d = normalize(d);
  float az = el * min(d.y / max(sqrt(1.0 - d.y * d.y), 1e-3) + 0.03, 3.0);
  return textureGrad(uEnv, equirectUv(d), vec2(az / (2.0 * M_PI), 0.0), vec2(0.0, el / M_PI)).rgb;
}

// Bruneton et al. 2010 (after Ross et al. 2005), Beckmann with slope variance.
float erfc_(float x) { return 2.0 * exp(-x * x) / (2.319 * x + sqrt(4.0 + 1.52 * x * x)); }
float Lambda(float cosTheta, float sigmaSq) {
  float v = cosTheta / sqrt((1.0 - cosTheta * cosTheta) * (2.0 * sigmaSq));
  return max(0.0, (exp(-v * v) - v * sqrt(M_PI) * erfc_(v)) / (2.0 * v * sqrt(M_PI)));
}
float meanFresnel(float cosThetaV, float sigmaV) {
  return pow(max(1.0 - cosThetaV, 0.0), 5.0 * exp(-2.69 * sigmaV)) / (1.0 + 22.7 * pow(sigmaV, 1.5));
}
float reflectedSun(vec3 L, vec3 V, vec3 N, vec3 Tx, vec3 Ty, vec2 sigmaSq) {
  vec3 H = normalize(L + V);
  float zH = dot(H, N);
  if (zH <= 0.0) return 0.0;
  float zetax = dot(H, Tx) / zH;
  float zetay = dot(H, Ty) / zH;
  float zL = dot(L, N), zV = dot(V, N);
  float p = exp(-0.5 * (zetax * zetax / sigmaSq.x + zetay * zetay / sigmaSq.y)) / (2.0 * M_PI * sqrt(sigmaSq.x * sigmaSq.y));
  vec2 tv = vec2(dot(V, Tx), dot(V, Ty));
  float cosV2 = tv.x * tv.x / max(dot(tv, tv), 1e-12);
  float sigmaV2 = sigmaSq.x * cosV2 + sigmaSq.y * (1.0 - cosV2);
  vec2 tl = vec2(dot(L, Tx), dot(L, Ty));
  float cosL2 = tl.x * tl.x / max(dot(tl, tl), 1e-12);
  float sigmaL2 = sigmaSq.x * cosL2 + sigmaSq.y * (1.0 - cosL2);
  float fresnel = 0.02 + 0.98 * pow(max(1.0 - dot(V, H), 0.0), 5.0);
  zL = clamp(zL, 0.01, 0.9999);
  zV = clamp(zV, 0.01, 0.9999);
  return fresnel * p / ((1.0 + Lambda(zL, sigmaL2) + Lambda(zV, sigmaV2)) * zV * zH * zH * zH * zH * 4.0);
}

// C2-smooth bilinear (Quilez): remap the fractional texel position with a quintic
vec2 smoothUv(vec2 uv, float res) {
  vec2 x = uv * res + 0.5;
  vec2 i = floor(x), f = x - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return (i + f - 0.5) / res;
}

void main() {
  vec3 uSunE = sunIlluminance();
  vec3 uSkyE = skyIrradiance();
  vec3 P = vWorld;
  // area of the pixel footprint on the sea (m2)
  float footA = max(length(cross(dFdx(P), dFdy(P))), 1e-9);
  vec3 toCam = uCamPos - P;
  float dist = length(toCam);
  // footprint-aligned cells of about one pixel (for per-pixel random events: glints, impacts)
  vec2 ex = dFdx(vXZ), ey = dFdy(vXZ), qc = vXZ - uCamPos.xz;
  vec2 gCell = floor(vec2(dot(qc, ex) / max(dot(ex, ex), 1e-12), dot(qc, ey) / max(dot(ey, ey), 1e-12)));
  vec3 V = toCam / dist;

  // slopes and their variance from all cascades (hardware anisotropic + trilinear filtering)
  vec2 s = vec2(0.0);
  vec2 var = vec2(0.0);
// short-wave modulation: gust patches (cat's paws, ~100-300 m, drifting with the wind) and
  // hydrodynamic modulation (short waves steepen on the crests of the long waves)
  vec2 gq = vXZ - uGust.yz;
  float gust = gnoise(gq / 210.0) * 0.6 + gnoise(gq / 70.0 + 7.3) * 0.4;
  float crestM = smoothstep(-0.3 * uHs, 0.3 * uHs, vDisp);
#define SLOPE(c, k) { vec4 m = texture(uSlope[c], vXZ / uSize[c]); s += m.xy * k; var += max(m.zw - m.xy * m.xy, vec2(0.0)) * k * k; }
  SLOPE(0, 1.0)
  // the forward (downwind) faces of the dominant waves: steep short waves and breaking live there
  float face = smoothstep(0.0, 1.0, -dot(s, uWindDir) / max(uLongSlope, 0.01));
  float hm = clamp(0.6 * crestM + 0.4 * face, 0.0, 1.0);
  float sm = clamp((1.0 + uGust.x * (gust - 0.5)) * mix(0.8, 1.25, hm), 0.6, 1.5);
  SLOPE(1, mix(1.0, sm, 0.5))
  // slopes of the waves long enough to make thin, backlit crests
  vec2 sL = s;
  SLOPE(2, sm) SLOPE(3, sm)
  float foamRaw = 0.0;
  float plume = 0.0;
  float activeRaw = 0.0;
  {
    // quintic-smoothed lookups: thresholding a bilinear coarse field gives polygonal outlines
    // (explicit gradients: the remapped coordinates must not drive mip selection)
    vec2 u0 = vXZ / uSize[0], u1 = vXZ / uSize[1];
    vec4 d0 = textureGrad(uDisp[0], smoothUv(u0, uSize[0] / uTexel[0]), dFdx(u0) * 0.5, dFdy(u0) * 0.5);
    vec4 d1 = textureGrad(uDisp[1], smoothUv(u1, uSize[1] / uTexel[1]), dFdx(u1) * 0.5, dFdy(u1) * 0.5);
    vec4 d2 = texture(uDisp[2], vXZ / uSize[2]);
    foamRaw = d0.w * 0.15 + d1.w * 1.0 + d2.w * 0.75;
    // waves break on the crests of the energetic (dominant) waves: whitecaps cluster there
    float crest = smoothstep(-0.2 * uHs, 0.3 * uHs, vDisp);
    foamRaw *= mix(0.4, 1.5, crest);
    // (a soft density ramp: the bubble pattern, not the field's outline, shapes the cap)
    // (the crest moves downwind: a point collects the froth of crests now 1.5-5 m downwind of it)
    vec2 ga = dFdx(u1) * 1.6, gb = dFdy(u1) * 1.6, wo = uWindDir / uSize[1];
    float c0 = textureGrad(uActive, u1, ga, gb).r;
    float aT = max(c0, (c0 + textureGrad(uActive, u1 + wo * 1.5, ga, gb).r * 0.8
              + textureGrad(uActive, u1 + wo * 3.0, ga, gb).r * 0.55 + textureGrad(uActive, u1 + wo * 5.0, ga, gb).r * 0.3) / 1.8);
    activeRaw = aT * 1.2 * mix(0.6, 1.6, clamp(textureGrad(uActive0, u0, dFdx(u0) * 1.2, dFdy(u0) * 1.2).r, 0.0, 1.0));
    activeRaw *= mix(0.6, 1.35, crest) * mix(0.6, 1.4, face);
    // bubble plume: the same foam fields blurred over a few metres (bubbles spread and sink)
    // (it follows recent breaking: mostly the active field, a little of the old foam)
    float pa = textureLod(uActive, u1, 3.5).r;
    plume = clamp(pa * 1.5 * mix(0.5, 1.3, crest), 0.0, 2.0);
  }

  // rain ripples: normal perturbation near the camera, extra roughness further away
  vec3 rr = rainRipples(vXZ, uTime, uRain, dist, sqrt(footA));
  s += rr.xy;
  // unresolved capillary roughness: sparkles near the camera, smooth BRDF lobe far away
  float unres = uUnresolved * 0.5 * sm * sm * (1.0 - 0.4 * uRain);
  vec2 sigmaSq = var + vec2(unres);
  sigmaSq = max(sigmaSq, vec2(2e-5));

  vec3 N = normalize(vec3(-s.x, 1.0, -s.y));
  // specular anti-aliasing (Kaplanyan & Hoffman 2016): normal variation inside the pixel
  // footprint becomes extra slope variance, so sub-pixel ripples don't alias into hairlines
  vec3 dNx = dFdx(N), dNy = dFdy(N);
  float kv = min(0.5 * (dot(dNx, dNx) + dot(dNy, dNy)), 0.08);
  // the footprint cannot hold more slope variance than the whole surface has (Cox-Munk): beyond that
  // the glitter path would stop narrowing toward the horizon. Rain roughness comes on top.
  vec2 sigmaSun = min(sigmaSq + vec2(kv), vec2(0.5 * uMssTotal)) + vec2(rr.z);
  sigmaSq = min(sigmaSq, vec2(0.5 * uMssTotal)) + vec2(rr.z);
  vec3 Ty = normalize(cross(N, vec3(1.0, 0.0, 0.0)));
  vec3 Tx = cross(Ty, N);

  vec3 L = uSunDir;
  float nv = clamp(dot(N, V), 0.0, 1.0);
  // view-direction slope variance for the averaged Fresnel
  vec2 vh = normalize(V.xz + 1e-6);
  float sigmaV = sqrt(dot(vh * vh, sigmaSq));
  float F = 0.02 + 0.98 * meanFresnel(nv, sigmaV);

  // sun visibility through clouds
  vec2 suv = (P.xz - uShaftRect.xy) * uShaftRect.zw;
  float sunVis = mix(uHazeSun, texture(uShaftShadow, suv).r, smoothstep(0.0, 0.04, min(min(suv.x, suv.y), min(1.0 - suv.x, 1.0 - suv.y))));

  // reflection of the sky / clouds, blurred by the unresolved roughness
  vec3 R = reflect(-V, N);
  float dR = length(fwidth(R));
  vec3 Ed = uSunE * sunVis * max(L.y, 0.0) + uSkyE + uFlash * 0.3;
  // on a rough sea the facets we see lean toward us (Smith masking): the reflected rays rise
  R.y += 1.1 * sigmaV * (1.0 - nv);
  // a ray reflected downwards hits the next wave: it sees that wave's water and, reflected once
  // more, the sky about two rms slopes up (not the brightest band at the horizon). The lobe has
  // an angular width ~2 sigma: blend by the fraction below the horizon (no per-pixel dashes).
  float lobe = 2.0 * sqrt(sigmaSq.x + sigmaSq.y) + 0.02;
  float below = smoothstep(-lobe, lobe, -R.y);
  float s2 = sqrt(0.5 * (sigmaSq.x + sigmaSq.y));
  float F2 = 0.02 + 0.98 * pow(1.0 - clamp(abs(R.y) + s2, 0.0, 1.0), 5.0);
  R.y = mix(abs(R.y), max(2.0 * s2 - abs(R.y), 0.01), below);
  R = normalize(R);
  // extended sources (sky, clouds) are blurred by the full capillary roughness, except near the
  // camera where only the sun's tiny disk resolves into sparkles
  float rough = sqrt(max(sigmaSq.x + sigmaSq.y - 2.0 * unres * (1.0 - smoothstep(2.0, 8.0, dist)), 4e-5));
  // mip from the BRDF width and from the spread of reflected directions within the pixel
  float envSpread = min(rough * 1.18, 1.2);
  vec3 sky = envSample(R, envSpread) * mix(1.0, F2, below) + below * (1.0 - F2) * uRrs * Ed;
  vec3 refl = F * sky;
  // rain impact stipple where a single impact (crater + crown, ~2 cm2) is about pixel-sized: a
  // Poisson count of impacts within the ~60 ms they stay visible; craters see the lower sky
  // (darker), crowns catch the light (brighter)
  if (uRain > 0.01) {
    float pix = sqrt(footA);
    float vis = smoothstep(0.003, 0.006, pix) * (1.0 - smoothstep(0.05, 0.15, pix));
    if (vis > 0.0) {
      float lamC = 2600.0 * uRain * footA * 0.15;
      vec2 cell = gCell;
      float u1 = fract(sin(dot(vec3(cell, floor(uTime * 16.0)), vec3(12.9898, 78.233, 45.164))) * 43758.5453);
      float pk = exp(-lamC), cdf = pk, k = 0.0;
      for (int i = 0; i < 16; i++) { if (u1 <= cdf) break; k += 1.0; pk *= lamC / k; cdf += pk; }
      float frac = min(2e-4 / footA, 1.0);
      vec3 Limp = 0.035 * envSample(vec3(0.0, 1.0, 0.0), 0.8) + uRrs * Ed;
      float e = (k - lamC) * frac;
      refl = e > 0.0 ? mix(refl, 0.4 * uSkyE / M_PI, clamp(e * 0.15, 0.0, 0.2) * vis) : mix(refl, Limp, clamp(-e * 0.35, 0.0, 0.5) * vis);
    }
  }

  // sun glitter
  vec3 sun = uSunE * sunVis * reflectedSun(L, V, N, Tx, Ty, sigmaSun);
  // Glints: the expected sun reflection is carried by a few capillary facets (~1 cm2) whose slopes
  // happen to mirror the sun's disk (6.8e-5 sr) into the eye. With N facets in the pixel footprint,
  // lambda = E[L] Omega_sun / (F L_sun) N glint on average: near the camera lambda << 1 (sparse,
  // full-brightness sparkles on dark water), far away it is large (the smooth glitter path).
  {
    vec3 Hs = normalize(L + V);
    float fH = 0.02 + 0.98 * pow(max(1.0 - dot(V, Hs), 0.0), 5.0);
    // (glinting capillary facets of a few cm2)
    float lam = dot(sun, vec3(0.2126, 0.7152, 0.0722)) / max(dot(uSunE * sunVis, vec3(0.2126, 0.7152, 0.0722)), 1e-9)
              * 6.8e-5 / fH * (footA / (uGlintArea * mix(1.5, 1.0, smoothstep(8.0, 80.0, dist)))) * uGlintExp;
    float gx = clamp(0.15 / max(V.y, 0.0375), 1.0, 3.0);
    lam *= gx;
    if (lam > 1e-7 && lam < 400.0) {
      vec2 cell = vec2(floor((gCell.x + floor(fract(sin(gCell.y * 12.97 + 3.7) * 43758.5453) * gx)) / gx), gCell.y);
      float ph = fract(sin(dot(cell, vec2(7.13, 3.71))) * 912.3);
      float u = fract(sin(dot(vec3(cell, floor(uTime * 12.0 + ph)), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      float k = 0.0;
      if (lam < 12.0) {
        // Poisson sample by inversion
        float pk = exp(-lam), cdf = pk;
        for (int i = 0; i < 24; i++) { if (u <= cdf) break; k += 1.0; pk *= lam / k; cdf += pk; }
      } else {
        // shot noise: Gaussian approximation
        float u2 = fract(u * 113.37 + 0.71);
        k = max(lam + sqrt(lam) * sqrt(-2.0 * log(max(u, 1e-6))) * cos(6.2831853 * u2), 0.0);
      }
      float u3 = fract(u * 71.13 + 0.23);
      sun *= k / lam * mix(min(-log(max(u3, 1e-3)), 3.0) / 0.95, 1.0, min(k * 0.25, 1.0));
    }
  }

  // the lightning channel mirrored by the rough sea: a glitter column under the strike
  if (uBolt.w > 0.0) {
    vec2 toB = uBolt.xy - P.xz;
    float dh = max(length(toB), 1.0);
    vec2 rh = R.xz / max(length(R.xz), 1e-4);
    float ang = acos(clamp(dot(rh, toB / dh), -1.0, 1.0));
    // reflected directions spread by twice the facet slope spread
    float lobeW = max(2.0 * sqrt(0.5 * (sigmaSq.x + sigmaSq.y)), 3.0 / dh);
    float elev = R.y / max(length(R.xz), 1e-4);
    float span = smoothstep(-0.005, 0.01, elev) * (1.0 - smoothstep(0.7, 1.0, elev * dh / max(uBolt.z, 1.0)));
    // a channel ~2 m wide seen through a slope lobe of width lobeW: its radiance spreads over the lobe
    float spread = (2.0 / dh) / (lobeW * 2.5066);
    // (only the brightest part of the channel, near the sea, is not hidden by rain and cloud: ~3%)
    sun += F * vec3(0.82, 0.86, 1.0) * uBolt.w * 0.02 * exp(-ang * ang / (2.0 * lobeW * lobeW)) * span * min(spread, 1.0);
  }

  // water-leaving radiance (deep, optically infinite water)
  vec3 body = uRrs * Ed * (1.0 - F) / 0.98;

  // crest subsurface scattering (light transmitted through thin backlit crests)
  float H = max(vDisp + 0.15 * uHs, 0.0) / max(uHs, 0.3);
  // only thin, steep crests near enough to resolve transmit light
  float back = pow(max(dot(L, -V), 0.0), 4.0) * pow(max(0.5 - 0.5 * dot(L, N), 0.0), 3.0)
             * (1.0 - smoothstep(20.0, 200.0, dist)) * smoothstep(0.15, 0.35, length(sL));
  vec3 sss = uSSS * (1.0 - F) * H * back * 3.0 * uSunE * sunVis;

  // submerged bubbles backscatter strongly: the water around and beneath whitecaps turns pale aquamarine
  float pl = (1.0 - exp(-plume * uFoamAmount * 1.8)) * (1.0 - smoothstep(150.0, 900.0, dist) * 0.6);
  body += (1.0 - F) * pl * vec3(0.035, 0.062, 0.053) * Ed / M_PI;
  vec3 col = refl * uDbgMask.x + sun * uDbgMask.y + (body + sss) * uDbgMask.z;
  col += (1.0 - F) * uRain * 0.008 * smoothstep(3.0, 40.0, dist) * (uSkyE + uSunE * sunVis * max(L.y, 0.0)) / M_PI;

  // foam
  vec2 fc = foamCoverage(vXZ, foamRaw * uFoamAmount, uFoamLace * uFoamAmount, activeRaw * uFoamAmount, dist);
  float foam = fc.x;
  if (uDebug == 1) { oColor = vec4(foam, foamRaw, foamCovA, 1.0); return; }
  if (foam > 0.0) {
    // bubble layer: thick fresh foam is a bright diffuse scatterer (albedo ~0.8);
    // thin residual foam is translucent and picks up the water's blue-green
    float thick = fc.y;
    vec3 Nf = normalize(vec3(-s.x + foamBump.x * 1.8, 1.0, -s.y + foamBump.y * 1.8));
    float wrapL = max((dot(Nf, L) + 0.2) / 1.2, 0.0);
    vec3 Ein = uSunE * sunVis * wrapL + uSkyE * (0.45 + 0.55 * Nf.y) + uFlash;
    // bubble foam scatters like a diffuse white layer (albedo ~0.6-0.85); only its thinnest
    // parts let a little of the blue-green water show through
    float albedo = mix(0.5, 0.9, thick);
    vec3 tint = mix(vec3(0.93, 0.97, 0.98), vec3(1.0), thick);
    vec3 foamCol = albedo * tint * Ein / M_PI;
    col = col * (1.0 - foam * mix(0.55, 1.0, thick)) + foam * foamCol;
  }

  // lightning reflection (broad, from cloud base)
  col += F * uFlash * 0.08;

  // aerial perspective
  vec3 dir = -V;
  vec3 aL, aT;
  aerial(dir, dist * 0.001, aL, aT);
  col = col * aT + aL;
  // light shafts through cloud gaps in the haze between the camera and this point
  col = withShafts(col, uCamPos, -V, dist);
  // rain / mist fog
  col = applyFog(col, -V, dist);
  oColor = vec4(col, 1.0);
}`;

class Water {
  constructor(gl, { angular = 512, center = 0.03, far = 40000 } = {}) {
    this.gl = gl;
    this.prog = new Program(gl, VS, FS, { label: 'water' });
    const ang = (2 * Math.PI) / angular;
    const q = 1 + ang;
    const a = center / ang;
    const radii = [0];
    const rings = Math.ceil(Math.log(far / a + 1) / Math.log(q));
    for (let i = 1; i <= rings; i++) {
      const r = a * (Math.pow(q, i) - 1);
      radii.push(r);
      if (r > far) break;
    }
    const nr = radii.length;
    const verts = new Float32Array(nr * (angular + 1) * 2);
    let o = 0;
    for (let i = 0; i < nr; i++)
      for (let j = 0; j <= angular; j++) { verts[o++] = radii[i]; verts[o++] = j * ang; }
    const idx = new Uint32Array((nr - 1) * angular * 6);
    o = 0;
    for (let i = 0; i < nr - 1; i++)
      for (let j = 0; j < angular; j++) {
        const a0 = i * (angular + 1) + j, a1 = a0 + 1, b0 = a0 + angular + 1, b1 = b0 + 1;
        idx[o++] = a0; idx[o++] = b0; idx[o++] = a1;
        idx[o++] = a1; idx[o++] = b0; idx[o++] = b1;
      }
    this.mesh = makeMesh(gl, [[verts, 2]], idx);
    this.angStep = ang;
  }

  draw(uniforms) {
    const gl = this.gl;
    this.prog.use({ ...uniforms, uAngStep: this.angStep });
    gl.bindVertexArray(this.mesh.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, this.mesh.itype, 0);
    gl.bindVertexArray(null);
  }
}

return { Water, VS, FS };
})();
return modules;
}
