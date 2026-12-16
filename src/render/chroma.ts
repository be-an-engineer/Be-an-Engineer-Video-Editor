// Chroma key on the GPU (WebGL2). Shared by preview and export through the
// compositor, so the key you see is the key you export.
//
// Pass 1 (matte): greenness rho = (g − max(r,b)) / max(g, 64/255), measured on a
// 3×3-smoothed copy of the frame. The screen reads ~0.45 (0.6 in shadow), skin
// and clothes read < 0.1, so alpha ramps from 1 at (threshold − softness) to 0
// at threshold. The floor of 64 matters for HDR phone footage: the browser's
// SDR conversion crushes black cloth to about (0, 8, 3), a green cast of a few
// levels on a near-zero pixel, which a lower floor reads as "20-30 % green" and
// turns sleeve edges ragged and half transparent. A screen pixel, even in
// shadow, is at least about (13, 60, 22). The smoothing keeps single noisy
// pixels from punching holes. "Fringe" also removes saturated yellow-green (hue 40–175°),
// which is what hair and wig strands mixed with the screen look like (r > g, so
// rho alone misses them). Outside the crop rectangle alpha is 0.
// Pass 2 (refine): pixels deep inside the silhouette become solid, the edge is
// softened over 3×3, green is pulled out (hard on the edge band, light inside),
// and edge pixels that still carry screen green take the colour of the solid
// subject next to them.

import type { ChromaKey } from '../core/types';

export const DEFAULT_KEY: ChromaKey = {
  threshold: 0.3, softness: 0.2, fringe: true, spill: 1,
  crop: { top: 0, bottom: 0, left: 0, right: 0 },
};

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D src;
uniform vec2 px;
float rhoOf(vec3 c) { return (c.g - max(c.r, c.b)) / max(c.g, 64.0 / 255.0); }
float fringeOf(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
  if (d < 1e-5) return 0.0;
  float h;
  if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  h *= 60.0;
  float s = d / max(mx, 1e-5);
  return clamp((h - 40.0) / 18.0, 0.0, 1.0) * clamp((175.0 - h) / 15.0, 0.0, 1.0) * clamp((s - 0.30) / 0.15, 0.0, 1.0) * clamp((mx - 0.25) / 0.1, 0.0, 1.0);
}`;

const MATTE = `${COMMON}
uniform float thr, soft, fringe;
uniform vec4 crop; // top bottom left right
uniform vec4 solid[4]; // x y w h, fractions of the source: always subject
uniform int nSolid;
void main() {
  vec3 c = texture(src, uv).rgb;
  vec3 m = c * 4.0;
  m += (texture(src, uv + vec2(px.x, 0.0)).rgb + texture(src, uv - vec2(px.x, 0.0)).rgb + texture(src, uv + vec2(0.0, px.y)).rgb + texture(src, uv - vec2(0.0, px.y)).rgb) * 2.0;
  m += texture(src, uv + px).rgb + texture(src, uv - px).rgb + texture(src, uv + vec2(px.x, -px.y)).rgb + texture(src, uv + vec2(-px.x, px.y)).rgb;
  m /= 16.0;
  float a = clamp((thr - rhoOf(m)) / max(soft, 1e-3), 0.0, 1.0);
  if (fringe > 0.5) a *= 1.0 - fringeOf(m);
  for (int i = 0; i < 4; i++) {
    if (i >= nSolid) break;
    vec4 r = solid[i];
    if (uv.x >= r.x && uv.x <= r.x + r.z && uv.y >= r.y && uv.y <= r.y + r.w) a = 1.0;
  }
  if (uv.y < crop.x || uv.y > 1.0 - crop.y || uv.x < crop.z || uv.x > 1.0 - crop.w) a = 0.0;
  o = vec4(c, a);
}`;

const REFINE = `${COMMON}
uniform float spill, fringe, flip, warm, choke, rim;
void main() {
  // pass 1 rendered into a framebuffer, whose rows run bottom-up: read it back upright
  vec2 q = vec2(flip > 0.5 ? 1.0 - uv.x : uv.x, 1.0 - uv.y);
  vec4 s = texture(src, q);
  // solid interior: all samples on rings of radius 7 and 12 px are subject
  float ring = 1.0, wide = s.a, lum = max(s.r, max(s.g, s.b));
  for (int i = 0; i < 12; i++) {
    float an = float(i) * 0.5235988;
    vec2 d = vec2(cos(an), sin(an));
    ring = min(ring, min(texture(src, q + d * 7.0 * px).a, texture(src, q + d * 12.0 * px).a));
    vec4 n5 = texture(src, q + d * 5.0 * px);
    wide += n5.a + texture(src, q + d * 2.5 * px).a;
    lum += max(n5.r, max(n5.g, n5.b));
  }
  wide /= 25.0;
  lum /= 13.0;
  float a = s.a;
  if (ring > 0.5 && s.a > 0.0) a = 1.0;
  else {
    float sum = 0.0, w = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      float k = (x == 0 && y == 0) ? 4.0 : (x == 0 || y == 0) ? 2.0 : 1.0;
      sum += texture(src, q + vec2(x, y) * px).a * k; w += k;
    }
    // Where the picture is dark (black cloth against the screen's own deep shadow) the two cannot be told apart per pixel:
    // a hard edge there is ragged and flickers, so the matte is averaged over a ~5 px disc into one soft edge.
    float dark = 1.0 - clamp((lum - 0.06) / 0.14, 0.0, 1.0);
    a = mix(sum / w, wide, dark);
  }
  if (choke > 0.0 && ring < 0.99) {
    // key.choke: the edge is pulled in by about half of choke px, as a soft ramp (mean of 8 samples at that distance)
    float m = 0.0;
    for (int i = 0; i < 8; i++) { float an = float(i) * 0.7853982; m += texture(src, q + vec2(cos(an), sin(an)) * choke * px).a; }
    a = min(a, clamp((m / 8.0 - 0.25) / 0.6, 0.0, 1.0));
  }
  vec3 c = s.rgb;
  float edge = (a < 0.999 || ring < 0.99) ? 1.0 : 0.0;
  float lim = max(c.r, c.b);
  float gEdge = min(c.g, lim * 0.98);
  float gIn = min(c.g, lim + 10.0 / 255.0);
  c.g = mix(c.g, mix(gIn, gEdge, edge), spill);
  // A fast hand blurred across the screen is skin mixed with green: yellow-green, too far from any solid pixel for the
  // colour pull below. On half-transparent warm pixels green is held to the mean of red and blue, which is where skin sits.
  // key.warm extends this to solid pixels: a blurred hand that is mostly skin stays in the matte and keeps its green cast.
  if (c.r > c.b) c.g = min(c.g, mix(c.g, (c.r + c.b) * 0.5, spill * max(warm, 1.0 - smoothstep(0.6, 0.95, a))));
  if (rim > 0.0 && ring < 0.99) {
    // key.rim: a dark outline right at the silhouette takes the colour of the solid subject 4-8 px further in
    float near = 1.0;
    for (int i = 0; i < 8; i++) { float an = float(i) * 0.7853982; near = min(near, texture(src, q + vec2(cos(an), sin(an)) * 3.0 * px).a); }
    if (near < 0.99) {
      vec3 acc = vec3(0.0); float n = 0.0;
      for (int r = 1; r <= 2; r++) for (int i = 0; i < 8; i++) {
        float an = float(i) * 0.7853982 + float(r) * 0.39;
        vec4 t = texture(src, q + vec2(cos(an), sin(an)) * float(r) * 4.0 * px);
        if (t.a > 0.99) { acc += t.rgb; n += 1.0; }
      }
      if (n > 0.0) {
        vec3 m = acc / n;
        float dl = dot(m, vec3(0.299, 0.587, 0.114)) - dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(c, m, rim * clamp(dl / 0.12, 0.0, 1.0));
      }
    }
  }
  if (edge > 0.0 && spill > 0.0) {
    // colour of the solid subject around this pixel
    vec3 acc = vec3(0.0); float n = 0.0;
    for (int r = 1; r <= 2; r++) for (int i = 0; i < 8; i++) {
      float an = float(i) * 0.7853982 + float(r) * 0.39;
      vec4 t = texture(src, q + vec2(cos(an), sin(an)) * float(r) * 6.0 * px);
      if (t.a > 0.99 && rhoOf(t.rgb) < 0.04) { acc += t.rgb; n += 1.0; }
    }
    float g = clamp((rhoOf(s.rgb) - 0.04) / 0.12, 0.0, 1.0);
    if (fringe > 0.5) g = max(g, fringeOf(s.rgb));
    if (n > 0.0) c = mix(c, acc / n, g * spill);
  }
  o = vec4(c * a, a); // premultiplied
}`;

// Between pass 1 and pass 2, when the caller says which clip and which moment this is: the matte is blended with the same
// clip's matte from the frame before, where the two hardly differ (up to half and half). Edges that cannot be decided per
// pixel (black cloth against the screen's own shadow) then stop flickering; real motion changes the matte by more than the
// blend allows, so it is not smeared.
const TEMPORAL = `${COMMON}
uniform sampler2D prev;
uniform float usePrev;
void main() {
  vec2 q = vec2(uv.x, 1.0 - uv.y);
  vec4 s = texture(src, q);
  float a = s.a;
  if (usePrev > 0.5) {
    float p = texture(prev, q).a;
    a = mix(a, p, clamp(1.0 - abs(a - p) / 0.25, 0.0, 1.0) * 0.5);
  }
  o = vec4(s.rgb, a);
}`;

/** Which clip and which timeline moment a frame belongs to, so its matte can lean on the previous frame's. */
export interface KeyMoment {
  id: string;
  time: number;
}

interface History {
  cur: WebGLTexture;
  spare: WebGLTexture;
  w: number;
  h: number;
  time: number;
}

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

class Keyer {
  readonly canvas: OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private matte: Prog;
  private refine: Prog;
  private srcTex: WebGLTexture;
  private midTex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private temporal: Prog;
  private fbo2: WebGLFramebuffer;
  private history = new Map<string, History>();
  private staging: OffscreenCanvas;
  private sctx: OffscreenCanvasRenderingContext2D;
  private w = 0;
  private h = 0;

  constructor() {
    this.canvas = new OffscreenCanvas(2, 2);
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('WebGL2 is not available, so the chroma key cannot run.');
    this.gl = gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.matte = this.program(MATTE, ['src', 'px', 'thr', 'soft', 'fringe', 'crop', 'solid', 'nSolid']);
    this.refine = this.program(REFINE, ['src', 'px', 'spill', 'fringe', 'flip', 'warm', 'choke', 'rim']);
    this.srcTex = this.texture();
    this.midTex = this.texture();
    this.fbo = gl.createFramebuffer()!;
    this.temporal = this.program(TEMPORAL, ['src', 'prev', 'usePrev']);
    this.fbo2 = gl.createFramebuffer()!;
    this.staging = new OffscreenCanvas(2, 2);
    this.sctx = this.staging.getContext('2d')!;
  }

  private program(fs: string, names: string[]): Prog {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Chroma key shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Chroma key program: ${gl.getProgramInfoLog(p)}`);
    const u: Prog['u'] = {};
    for (const n of names) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.staging.width = w;
    this.staging.height = h;
    gl.bindTexture(gl.TEXTURE_2D, this.midTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.midTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The matte of this clip at this moment, steadied against the frame before. Returns the texture pass 2 should read. */
  private steady(w: number, h: number, at: KeyMoment): WebGLTexture {
    const gl = this.gl;
    let hst = this.history.get(at.id);
    if (!hst || hst.w !== w || hst.h !== h) {
      if (hst) {
        gl.deleteTexture(hst.cur);
        gl.deleteTexture(hst.spare);
      }
      const make = () => {
        const t = this.texture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        return t;
      };
      hst = { cur: make(), spare: make(), w, h, time: NaN };
      this.history.set(at.id, hst);
      if (this.history.size > 12) {
        // forget the clip that was keyed longest ago
        const [oldId, old] = [...this.history.entries()].filter(([id]) => id !== at.id).sort((a, b) => a[1].time - b[1].time)[0];
        gl.deleteTexture(old.cur);
        gl.deleteTexture(old.spare);
        this.history.delete(oldId);
      }
    }
    // Only lean on the previous matte when it really is the frame just before (not after a seek or a jump back).
    const usePrev = Number.isFinite(hst.time) && at.time > hst.time && at.time - hst.time < 0.12;
    if (at.time === hst.time) return hst.cur; // the same frame drawn again
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo2);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, hst.spare, 0);
    gl.useProgram(this.temporal.p);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, hst.cur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.midTex);
    gl.uniform1i(this.temporal.u.src, 0);
    gl.uniform1i(this.temporal.u.prev, 1);
    gl.uniform1f(this.temporal.u.usePrev, usePrev ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    [hst.cur, hst.spare] = [hst.spare, hst.cur];
    hst.time = at.time;
    return hst.cur;
  }

  /** Returns the keyed (and optionally mirrored) frame, premultiplied, same size as the source. */
  apply(src: CanvasImageSource, w: number, h: number, k: ChromaKey, flip: boolean, at?: KeyMoment): OffscreenCanvas {
    const gl = this.gl;
    this.resize(w, h);
    // Go through a 2D canvas so HDR / HLG sources get the same SDR conversion as un-keyed layers.
    this.sctx.clearRect(0, 0, w, h);
    this.sctx.drawImage(src, 0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.staging);
    gl.viewport(0, 0, w, h);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // pass 1 → midTex
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.useProgram(this.matte.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.matte.u.src, 0);
    gl.uniform2f(this.matte.u.px, 1 / w, 1 / h);
    gl.uniform1f(this.matte.u.thr, k.threshold);
    gl.uniform1f(this.matte.u.soft, k.softness);
    gl.uniform1f(this.matte.u.fringe, k.fringe ? 1 : 0);
    const c = k.crop ?? DEFAULT_KEY.crop;
    gl.uniform4f(this.matte.u.crop, c.top, c.bottom, c.left, c.right);
    const sol = (k.solid ?? []).slice(0, 4);
    const sv = new Float32Array(16);
    sol.forEach((r, i) => sv.set([r.x, r.y, r.w, r.h], i * 4));
    gl.uniform4fv(this.matte.u.solid, sv);
    gl.uniform1i(this.matte.u.nSolid, sol.length);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const matteTex = at ? this.steady(w, h, at) : this.midTex;
    // pass 2 → canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.refine.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, matteTex);
    gl.uniform1i(this.refine.u.src, 0);
    gl.uniform2f(this.refine.u.px, 1 / w, 1 / h);
    gl.uniform1f(this.refine.u.spill, k.spill);
    gl.uniform1f(this.refine.u.fringe, k.fringe ? 1 : 0);
    gl.uniform1f(this.refine.u.flip, flip ? 1 : 0);
    gl.uniform1f(this.refine.u.warm, k.warm ?? 0);
    gl.uniform1f(this.refine.u.choke, k.choke ?? 0);
    gl.uniform1f(this.refine.u.rim, k.rim ?? 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

let keyer: Keyer | null = null;
let failed = false;

/** Keyed copy of `src`, or null if WebGL2 isn't available (the layer is then drawn un-keyed). */
export function chromaKey(src: CanvasImageSource, w: number, h: number, k: ChromaKey, flip: boolean, at?: KeyMoment): OffscreenCanvas | null {
  if (failed) return null;
  try {
    keyer ??= new Keyer();
    return keyer.apply(src, w, h, k, flip, at);
  } catch (e) {
    failed = true;
    console.error(e);
    return null;
  }
}
