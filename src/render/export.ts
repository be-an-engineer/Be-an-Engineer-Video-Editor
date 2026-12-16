// Export: real encoding, not screen capture. Frames are decoded
// frame-accurately with WebCodecs (Mediabunny CanvasSink), composited with
// the same drawFrame the preview uses, and encoded with the hardware
// VideoEncoder. Audio is mixed in 10-second windows with OfflineAudioContext
// so a one-hour edit never needs one giant buffer. Video and audio are fed
// window by window so the muxer can interleave without hoarding packets.

import {
  AudioBufferSink, AudioBufferSource, BufferTarget, CanvasSink, CanvasSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec,
  Input, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_MEDIUM, QUALITY_VERY_HIGH, StreamTarget, WebMOutputFormat,
  type AudioCodec, type StreamTargetChunk, type VideoCodec, type WrappedCanvas,
} from 'mediabunny';
import { audibleClips, clipEnd, projectDuration } from '../core/timeline';
import type { Asset, Id, MediaClip, Project } from '../core/types';
import { createMasterBus } from '../audio/master';
import { imageBitmap, openInput } from '../media/library';
import { clipGain, DUCK_RAMP } from './player';
import { drawFrame, fittedSize } from './compositor';

export type Container = 'mp4' | 'webm';
export type QualityLevel = 'medium' | 'high' | 'very-high';

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  container: Container;
  quality: QualityLevel;
  /** Write straight to disk (no size limit); otherwise the result is returned as a Blob. */
  fileHandle?: FileSystemFileHandle | null;
  onProgress?: (fraction: number, label: string) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob | null;
  bytes: number;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  seconds: number;
}

const SR = 48000;
const WINDOW = 10;

const QUALITY = { medium: QUALITY_MEDIUM, high: QUALITY_HIGH, 'very-high': QUALITY_VERY_HIGH } as const;

/** Fonts must be in memory before the first text frame is painted. */
export async function loadFonts(doc: Project) {
  const want = new Set<string>();
  for (const c of Object.values(doc.clips)) if (c.type === 'text') want.add(`${c.style.weight} 64px "${c.style.font}"`);
  await Promise.all([...want].map((f) => document.fonts.load(f).catch(() => [])));
}

/** Per-clip lockstep frame reader: one pull per output frame. */
class ClipFrames {
  private gen: AsyncGenerator<WrappedCanvas | null, void, unknown>;
  current: WrappedCanvas | null = null;
  constructor(sink: CanvasSink, timestamps: number[]) {
    this.gen = sink.canvasesAtTimestamps(timestamps);
  }
  async next() {
    const r = await this.gen.next();
    if (!r.done && r.value) this.current = r.value;
  }
  async close() {
    await this.gen.return(undefined);
  }
}

export async function exportProject(doc: Project, opts: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  const { width: W, height: H, fps, signal } = opts;
  const duration = projectDuration(doc);
  if (duration <= 0) throw new Error('The timeline is empty.');
  const report = opts.onProgress ?? (() => {});
  await loadFonts(doc);

  const videoCodec = await getFirstEncodableVideoCodec(opts.container === 'mp4' ? ['avc', 'hevc', 'av1'] : ['vp9', 'av1', 'vp8'], { width: W, height: H });
  if (!videoCodec) throw new Error(`This browser can't encode ${W}×${H} video in ${opts.container.toUpperCase()}. Try a smaller size or the other format.`);
  const sounds = audibleClips(doc);
  const audioCodec = sounds.length
    ? await getFirstEncodableAudioCodec(opts.container === 'mp4' ? ['aac', 'opus'] : ['opus', 'vorbis'], { numberOfChannels: 2, sampleRate: SR })
    : null;

  let writable: FileSystemWritableFileStream | null = null;
  const target = opts.fileHandle
    ? new StreamTarget(
        new WritableStream<StreamTargetChunk>({
          async start() {
            writable = await opts.fileHandle!.createWritable();
          },
          async write(chunk) {
            await writable!.write({ type: 'write', position: chunk.position, data: chunk.data });
          },
          async close() {
            await writable!.close();
          },
        }),
        { chunked: true },
      )
    : new BufferTarget();
  const format = opts.container === 'mp4' ? new Mp4OutputFormat({ fastStart: opts.fileHandle ? false : 'in-memory' }) : new WebMOutputFormat();
  const output = new Output({ format, target });

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const videoSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: QUALITY[opts.quality], keyFrameInterval: 2, latencyMode: 'quality' } as ConstructorParameters<typeof CanvasSource>[1]);
  output.addVideoTrack(videoSource, { frameRate: fps });
  const audioSource = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: 192_000 }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  output.setMetadataTags({ title: doc.name, comment: 'Made with Be an Engineer Video Editor' });
  await output.start();

  const inputs = new Map<Id, Input>();
  const inputFor = (id: Id) => {
    let i = inputs.get(id);
    if (!i) inputs.set(id, (i = openInput(id)));
    return i;
  };
  const readers = new Map<Id, ClipFrames>();
  const bitmaps = new Map<Id, ImageBitmap>();
  for (const a of Object.values(doc.assets)) {
    if (a.kind === 'image' && Object.values(doc.clips).some((c) => c.type === 'media' && c.assetId === a.id)) {
      const p = imageBitmap(a.id);
      if (p) bitmaps.set(a.id, await p);
    }
  }

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const visualClips = Object.values(doc.clips).filter(
    (c): c is MediaClip => {
      const track = doc.tracks.find((t) => t.id === c.trackId);
      return c.type === 'media' && !!doc.assets[c.assetId]?.hasVideo && !!track && !track.hidden && track.kind !== 'audio';
    },
  );

  async function openReader(c: MediaClip, asset: Asset): Promise<ClipFrames | null> {
    const track = await inputFor(asset.id).getPrimaryVideoTrack();
    if (!track) return null;
    // Decode straight to the size we'll draw at, capped at the source size.
    const [dw, dh] = fittedSize(asset.width, asset.height, W, H, c.transform);
    // Keyed, animated or camera-zoomed layers decode at full size (they can be drawn larger than their base size).
    const full = !!c.effects.key || !!c.anim || Object.values(doc.clips).some((x) => x.type === 'camera');
    const s = full ? 1 : Math.min(1, dw / Math.max(1, asset.width));
    const sinkOpts = s < 0.999 ? { width: Math.max(2, Math.round(asset.width * s)), height: Math.max(2, Math.round(asset.height * s)), fit: 'fill' as const } : {};
    void dh;
    const sink = new CanvasSink(track, { ...sinkOpts, poolSize: 2 });
    const first = Math.max(0, Math.ceil(c.start * fps - 1e-6));
    const last = Math.min(totalFrames - 1, Math.ceil(clipEnd(c) * fps - 1e-6) - 1);
    const times: number[] = [];
    for (let f = first; f <= last; f++) times.push(asset.timeOffset + c.in + (f / fps - c.start) * c.speed);
    return new ClipFrames(sink, times);
  }

  let audioMixed = 0;
  try {
    let frame = 0;
    for (let w0 = 0; w0 < duration - 1e-6; w0 += WINDOW) {
      const w1 = Math.min(duration, w0 + WINDOW);
      // --- video for this window
      const lastFrame = Math.min(totalFrames, Math.round(w1 * fps));
      for (; frame < lastFrame; frame++) {
        if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
        const t = frame / fps;
        for (const c of visualClips) {
          const active = t >= c.start - 1e-6 && t < clipEnd(c) - 1e-6;
          const r = readers.get(c.id);
          if (active) {
            let reader = r;
            if (!reader) {
              const created = await openReader(c, doc.assets[c.assetId]);
              if (!created) continue;
              readers.set(c.id, (reader = created));
            }
            await reader.next();
          } else if (r && t >= clipEnd(c) - 1e-6) {
            await r.close();
            readers.delete(c.id);
          }
        }
        drawFrame(ctx, doc, t, W, H, (clip, asset) => {
          if (asset.kind === 'image') return bitmaps.get(asset.id) ?? null;
          return readers.get(clip.id)?.current?.canvas ?? null;
        });
        await videoSource.add(t, 1 / fps);
        if (frame % 15 === 0) report((frame / totalFrames) * 0.9, `Frame ${frame + 1} of ${totalFrames}`);
      }
      // --- audio for this window
      if (audioSource) {
        const buf = await mixWindow(doc, sounds, w0, w1, inputFor, signal);
        await audioSource.add(buf);
        audioMixed = w1;
      }
    }
    void audioMixed;
    report(0.95, 'Finishing file');
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const r of readers.values()) await r.close().catch(() => {});
    for (const i of inputs.values()) i.dispose();
    // The bitmaps belong to the media library's cache (the preview uses the same ones): don't close them here.
  }
  report(1, 'Done');
  const buffer = target instanceof BufferTarget ? target.buffer : null;
  const mime = opts.container === 'mp4' ? 'video/mp4' : 'video/webm';
  return {
    blob: buffer ? new Blob([buffer], { type: mime }) : null,
    bytes: buffer?.byteLength ?? (opts.fileHandle ? (await opts.fileHandle.getFile()).size : 0),
    videoCodec,
    audioCodec,
    seconds: (performance.now() - t0) / 1000,
  };
}

/** Mix every audible clip into one stereo buffer covering [w0, w1). */
async function mixWindow(doc: Project, clips: MediaClip[], w0: number, w1: number, inputFor: (id: Id) => Input, signal?: AbortSignal): Promise<AudioBuffer> {
  const len = Math.max(1, Math.round((w1 - w0) * SR));
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: SR });
  const bus = createMasterBus(ctx, doc.master);
  bus.output.connect(ctx.destination);
  for (const c of clips) {
    const s = Math.max(w0, c.start);
    const e = Math.min(w1, clipEnd(c));
    if (e - s <= 1e-4) continue;
    const asset = doc.assets[c.assetId];
    const track = await inputFor(asset.id).getPrimaryAudioTrack();
    if (!track) continue;
    const gain = ctx.createGain();
    scheduleGain(gain.gain, c, w0, w1);
    gain.connect(bus.input);
    const srcStart = c.in + (s - c.start) * c.speed;
    const srcEnd = c.in + (e - c.start) * c.speed;
    const sink = new AudioBufferSink(track);
    for await (const { buffer, timestamp } of sink.buffers(asset.timeOffset + srcStart, asset.timeOffset + srcEnd)) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const bufSrc = timestamp - asset.timeOffset;
      // Where this buffer's first sample lands on the timeline, relative to the window.
      const when = c.start + (bufSrc - c.in) / c.speed - w0;
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = c.speed;
      node.connect(gain);
      const clipStartRel = s - w0;
      const clipEndRel = e - w0;
      if (when >= clipStartRel) node.start(when);
      else node.start(clipStartRel, (clipStartRel - when) * c.speed);
      node.stop(clipEndRel);
    }
  }
  return ctx.startRendering();
}

/** Piecewise-linear gain (volume × fades) sampled at the window edges and fade corners. */
function scheduleGain(p: AudioParam, c: MediaClip, w0: number, w1: number) {
  const pts = new Set<number>([w0, w1, c.start, clipEnd(c)]);
  if (c.fadeIn > 0) pts.add(c.start + c.fadeIn);
  if (c.fadeOut > 0) pts.add(clipEnd(c) - c.fadeOut);
  for (const [a, b] of c.duck?.ranges ?? []) for (const x of [a - DUCK_RAMP, a, b, b + DUCK_RAMP]) pts.add(x);
  const times = [...pts].filter((t) => t >= w0 && t <= w1).sort((a, b) => a - b);
  p.setValueAtTime(clipGain(c, Math.max(w0, c.start)), 0);
  for (const t of times) p.linearRampToValueAtTime(clipGain(c, Math.min(t, clipEnd(c) - 1e-4)), t - w0);
}

/** The whole export mix as one buffer, without rendering any picture (for checking levels before an export). */
export async function mixProject(doc: Project, signal?: AbortSignal): Promise<AudioBuffer> {
  const duration = projectDuration(doc);
  const sounds = audibleClips(doc);
  const inputs = new Map<Id, Input>();
  const inputFor = (id: Id) => {
    let i = inputs.get(id);
    if (!i) inputs.set(id, (i = openInput(id)));
    return i;
  };
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, Math.round(duration * SR)), sampleRate: SR });
  try {
    for (let w0 = 0; w0 < duration - 1e-6; w0 += WINDOW) {
      const buf = await mixWindow(doc, sounds, w0, Math.min(duration, w0 + WINDOW), inputFor, signal);
      for (let c = 0; c < 2; c++) out.copyToChannel(buf.getChannelData(c), c, Math.round(w0 * SR));
    }
  } finally {
    for (const i of inputs.values()) i.dispose();
  }
  return out;
}

export function suggestedFileName(doc: Project, container: Container, suffix = ''): string {
  const base = doc.name.replace(/[^\p{L}\p{N}\- _]+/gu, '').trim().replace(/\s+/g, '-') || 'export';
  return `${base}${suffix ? `-${suffix}` : ''}.${container}`;
}
