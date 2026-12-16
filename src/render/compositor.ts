// Draws one frame of the project. The live preview and the exporter both call
// this, so what you see is what you export; they only differ in where video
// frames come from (playing <video> elements vs frame-accurate WebCodecs
// decoding). Effects use the GPU-backed canvas filter and blend pipeline.

import { transformAt, valueAt } from '../core/anim';
import { activeVisualClips, sourceTimeAt } from '../core/timeline';
import type { Asset, Clip, MediaClip, Project, TextClip, Transform } from '../core/types';
import { chromaKey } from './chroma';

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Returns a drawable for a media clip at a source time, or null if not ready yet. */
export type SourceProvider = (clip: MediaClip, asset: Asset, sourceTime: number) => CanvasImageSource | null;

export interface DrawOptions {
  /** Leave the previous frame on screen if any layer's frame isn't decoded yet (avoids black flashes). */
  holdIfMissing?: boolean;
  /** Draw this clip id with a selection outline (preview only). */
  selectedId?: string | null;
}

export function sourceSize(src: CanvasImageSource): [number, number] {
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return [src.videoWidth, src.videoHeight];
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  if (typeof VideoFrame !== 'undefined' && src instanceof VideoFrame) return [src.displayWidth, src.displayHeight];
  const s = src as { width: number; height: number };
  return [s.width, s.height];
}

/** Size a source is drawn at on a W×H canvas (before rotation). */
export function fittedSize(sw: number, sh: number, W: number, H: number, t: Transform): [number, number] {
  if (!sw || !sh) return [0, 0];
  const s = (t.fit === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh)) * t.scale;
  return [sw * s, sh * s];
}

function filterFor(c: MediaClip, k: number): string {
  const e = c.effects;
  const parts: string[] = [];
  if (e.brightness !== 1) parts.push(`brightness(${e.brightness})`);
  if (e.contrast !== 1) parts.push(`contrast(${e.contrast})`);
  if (e.saturation !== 1) parts.push(`saturate(${e.saturation})`);
  if (e.blur > 0) parts.push(`blur(${(e.blur * k).toFixed(2)}px)`);
  return parts.length ? parts.join(' ') : 'none';
}

export function drawFrame(ctx: Ctx2D, doc: Project, t: number, W: number, H: number, getSource: SourceProvider, opts: DrawOptions = {}): { drawn: boolean; missing: number } {
  const layers = activeVisualClips(doc, t);
  const sources = new Map<string, CanvasImageSource>();
  let missing = 0;
  for (const c of layers) {
    if (c.type !== 'media') continue;
    const asset = doc.assets[c.assetId];
    const src = asset ? getSource(c, asset, sourceTimeAt(c, t)) : null;
    if (src) sources.set(c.id, src);
    else missing++;
  }
  if (missing && opts.holdIfMissing) return { drawn: false, missing };

  const k = Math.min(W, H) / 1080;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.fillStyle = doc.canvas.background;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // A camera clip pans/zooms every layer below it (layers are bottom-first, so: every layer before it).
  const cams = layers.map((c, i) => (c.type === 'camera' ? i : -1)).filter((i) => i >= 0);
  const withCamera = (i: number, draw: () => void) => {
    const above = cams.filter((j) => j > i);
    if (!above.length) return draw();
    ctx.save();
    for (let n = above.length - 1; n >= 0; n--) applyCamera(ctx, transformAt(layers[above[n]], t), W, H, layers[i].parallax ?? 1);
    draw();
    ctx.restore();
  };
  layers.forEach((c, i) => {
    if (c.type === 'media') {
      const src = sources.get(c.id);
      if (src) withCamera(i, () => drawMedia(ctx, c, src, W, H, k, t));
    } else if (c.type === 'text') {
      withCamera(i, () => drawText(ctx, c, t - c.start, W, H, t));
    }
  });
  const si = opts.selectedId ? layers.findIndex((c) => c.id === opts.selectedId) : -1;
  if (si >= 0 && layers[si].type !== 'camera') withCamera(si, () => drawSelection(ctx, layers[si], sources.get(layers[si].id), W, H, t));
  return { drawn: true, missing };
}

/** Camera looking at (x, y) (offset from centre, fraction of canvas) with zoom = scale. */
function applyCamera(ctx: Ctx2D, cam: Transform, W: number, H: number, depth = 1) {
  // depth < 1: a far layer follows the camera's moves and zoom only partly (parallax).
  const z = 1 + (cam.scale - 1) * depth;
  ctx.translate(W / 2, H / 2);
  if (cam.rotation) ctx.rotate((-cam.rotation * Math.PI) / 180);
  ctx.scale(z, z);
  ctx.translate(-W / 2 - cam.x * W * depth, -H / 2 - cam.y * H * depth);
}

function drawMedia(ctx: Ctx2D, c: MediaClip, src: CanvasImageSource, W: number, H: number, k: number, t: number) {
  const tr = transformAt(c, t);
  const [sw, sh] = sourceSize(src);
  const [dw, dh] = fittedSize(sw, sh, W, H, tr);
  if (!dw || !dh) return;
  let img: CanvasImageSource = src;
  if (c.effects.key) img = chromaKey(src, sw, sh, c.effects.key, false, { id: c.id, time: t }) ?? src;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, tr.opacity));
  ctx.globalCompositeOperation = c.effects.blend;
  ctx.filter = filterFor(c, k);
  ctx.translate(W / 2 + tr.x * W, H / 2 + tr.y * H);
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  if (tr.flipX) ctx.scale(-1, 1);
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

interface Token {
  text: string;
  start: number;
  end: number;
  width: number;
  lineBreak?: boolean;
}


const easeOutBack = (p: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};

export function fontString(c: TextClip, W: number, H: number, scale = c.transform.scale): { font: string; size: number } {
  const k = Math.min(W, H) / 1080;
  const size = c.style.size * k * scale;
  return { size, font: `${c.style.weight} ${size}px "${c.style.font}", Inter, system-ui, sans-serif` };
}

/** Lay text out into lines of tokens, wrapping at maxWidth. */
/** What a text clip shows at clip-local time: its text, or the counting number. */
export function textAt(c: TextClip, local: number): string {
  if (!c.counter?.keys.length) return c.text;
  return `${c.counter.prefix ?? ''}${Math.round(valueAt(c.counter.keys, local)).toLocaleString('en-US')}${c.counter.suffix ?? ''}`;
}

function layout(ctx: Ctx2D, c: TextClip, maxW: number, local = 0): { lines: Token[][]; widths: number[]; space: number } {
  const up = (s: string) => (c.style.uppercase ? s.toUpperCase() : s);
  let tokens: Token[];
  if (c.words?.length && !c.counter) {
    tokens = [];
    for (const w of c.words) {
      if (w.br && tokens.length) tokens.push({ text: '', start: 0, end: 0, width: 0, lineBreak: true });
      tokens.push({ text: up(w.text), start: w.start, end: w.end, width: 0 });
    }
  } else {
    tokens = [];
    textAt(c, local).split('\n').forEach((line, li) => {
      if (li > 0) tokens.push({ text: '', start: 0, end: 0, width: 0, lineBreak: true });
      for (const word of line.split(/\s+/).filter(Boolean)) tokens.push({ text: up(word), start: -1, end: -1, width: 0 });
    });
  }
  for (const tk of tokens) tk.width = ctx.measureText(tk.text).width;
  const space = ctx.measureText(' ').width;
  const lines: Token[][] = [[]];
  const widths = [0];
  for (const tk of tokens) {
    const li = lines.length - 1;
    if (tk.lineBreak) {
      lines.push([]);
      widths.push(0);
      continue;
    }
    const add = (lines[li].length ? space : 0) + tk.width;
    if (lines[li].length && widths[li] + add > maxW) {
      lines.push([tk]);
      widths.push(tk.width);
    } else {
      lines[li].push(tk);
      widths[li] += add;
    }
  }
  return { lines, widths, space };
}

export function textBox(ctx: Ctx2D, c: TextClip, W: number, H: number, scale = c.transform.scale): { w: number; h: number } {
  const { font, size } = fontString(c, W, H, scale);
  ctx.save();
  ctx.font = font;
  const { widths } = layout(ctx, c, c.style.maxWidth * W);
  ctx.restore();
  return { w: Math.max(...widths, size), h: widths.length * size * 1.18 };
}

function drawText(ctx: Ctx2D, c: TextClip, local: number, W: number, H: number, t: number) {
  const st = c.style;
  const tr = transformAt(c, t);
  const { font, size } = fontString(c, W, H, tr.scale);
  const k = Math.min(W, H) / 1080;
  ctx.save();
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const { lines, widths, space } = layout(ctx, c, st.maxWidth * W, local);
  const lineH = size * 1.18;
  const totalH = lines.length * lineH;

  let scale = 1;
  if (st.animation === 'pop') scale = 0.8 + 0.2 * easeOutBack(Math.min(1, Math.max(0, local / 0.14)));
  const fade = Math.min(1, Math.max(0, local / 0.06));

  ctx.translate(W / 2 + tr.x * W, H / 2 + tr.y * H);
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.globalAlpha = Math.max(0, Math.min(1, tr.opacity)) * (st.animation === 'none' || st.animation === 'highlight' ? 1 : fade);

  const box = st.box ?? null;
  const padX = size * (box?.padX ?? 0.28);
  const padY = size * (box?.padY ?? 0.08);
  if (st.background && box?.block && lines.length) {
    // One box around the whole text block.
    const bw = Math.max(...widths) + padX * 2;
    const bh = totalH + padY * 2 - size * 0.12;
    const bx = st.align === 'left' ? -st.maxWidth * W / 2 - padX : st.align === 'right' ? st.maxWidth * W / 2 - bw + padX : -bw / 2;
    ctx.fillStyle = st.background;
    ctx.beginPath();
    ctx.roundRect(bx, -totalH / 2 - padY + size * 0.06, bw, bh, box.radius !== undefined ? box.radius * Math.min(bh, lineH + padY * 2) : size * 0.12);
    ctx.fill();
    if (box.stroke && (box.strokeWidth ?? 0) > 0) {
      ctx.lineWidth = box.strokeWidth! * k;
      ctx.strokeStyle = box.stroke;
      ctx.stroke();
    }
  }
  lines.forEach((line, li) => {
    const lw = widths[li];
    const y = -totalH / 2 + lineH * (li + 0.5);
    let x = st.align === 'left' ? -st.maxWidth * W / 2 : st.align === 'right' ? st.maxWidth * W / 2 - lw : -lw / 2;
    if (st.background && line.length && !box?.block) {
      ctx.fillStyle = st.background;
      const bh = lineH + padY * 2 - size * 0.12;
      ctx.beginPath();
      ctx.roundRect(x - padX, y - lineH / 2 - padY + size * 0.06, lw + padX * 2, bh, box?.radius !== undefined ? box.radius * bh : size * 0.12);
      ctx.fill();
      if (box?.stroke && (box.strokeWidth ?? 0) > 0) {
        ctx.lineWidth = box.strokeWidth! * k;
        ctx.strokeStyle = box.stroke;
        ctx.stroke();
      }
    }
    for (const tk of line) {
      const active = tk.start >= 0 && local >= tk.start && local < tk.end;
      const highlight = active && st.animation !== 'none';
      ctx.save();
      if (highlight && st.animation === 'karaoke') {
        // Nudge the spoken word up in size around its own centre.
        ctx.translate(x + tk.width / 2, y);
        ctx.scale(1.08, 1.08);
        ctx.translate(-(x + tk.width / 2), -y);
      }
      if (st.strokeWidth > 0) {
        ctx.lineWidth = st.strokeWidth * k * 2;
        ctx.strokeStyle = st.stroke;
        ctx.strokeText(tk.text, x, y);
      }
      ctx.fillStyle = highlight ? st.highlight : st.color;
      ctx.fillText(tk.text, x, y);
      ctx.restore();
      x += tk.width + space;
    }
  });
  ctx.restore();
}

function drawSelection(ctx: Ctx2D, c: Clip, src: CanvasImageSource | undefined, W: number, H: number, t: number) {
  let w = 0;
  let h = 0;
  const tr = transformAt(c, t);
  if (c.type === 'media' && src) [w, h] = fittedSize(...sourceSize(src), W, H, tr);
  if (c.type === 'text') ({ w, h } = textBox(ctx, c, W, H, tr.scale));
  if (!w || !h) return;
  ctx.save();
  ctx.translate(W / 2 + tr.x * W, H / 2 + tr.y * H);
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.strokeStyle = '#12b5cb';
  ctx.lineWidth = Math.max(1.5, Math.min(W, H) / 400);
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(-w / 2, -h / 2, w, h);
  ctx.restore();
}
