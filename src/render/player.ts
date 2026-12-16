// Real-time preview. Uses the browser's hardware video decoding through a
// small pool of hidden <video>/<audio> elements per asset: the active clip
// plays, and the next clip from the same file is pre-rolled on a second
// element so jump cuts (e.g. after silence removal) don't stall on a seek.
// Audio runs through Web Audio so clip gain can go above 100%.

import { clipEnd, isActiveAt, projectDuration, sourceTimeAt } from '../core/timeline';
import type { Asset, Id, MediaClip, Project } from '../core/types';
import { drawFrame, sourceSize, type SourceProvider } from './compositor';
import { createMasterBus, type MasterBus } from '../audio/master';
import { decodedAudio, imageBitmap, objectUrl, onLibraryChange } from '../media/library';

type El = HTMLVideoElement | HTMLAudioElement;
interface Slot {
  el: El;
  clipId: Id | null;
  pendingSeek: number | null;
  gain: GainNode | null;
  /** Seeks issued since the slot took its current clip (diagnostics). */
  seeks: number;
}

/** A clip's sound playing from its decoded buffer. */
interface Voice {
  node: AudioBufferSourceNode;
  gain: GainNode;
  sig: string;
}

const MAX_PER_ASSET = 3;
const PREROLL = 1.5;
/** Files up to this long are decoded to memory for sample-accurate sound; longer ones play through their media element. */
const BUFFER_MAX_SECONDS = 600;

export function clipGain(c: MediaClip, t: number): number {
  let g = c.volume;
  if (c.fadeIn > 0) g *= Math.min(1, Math.max(0, (t - c.start) / c.fadeIn));
  if (c.fadeOut > 0) g *= Math.min(1, Math.max(0, (clipEnd(c) - t) / c.fadeOut));
  if (c.duck?.ranges.length) g *= duckFactor(c.duck.level, c.duck.ranges, t);
  return g;
}

/** Seconds the ducked gain takes to ramp down before speech and back up after it. */
export const DUCK_RAMP = 0.3;

export function duckFactor(level: number, ranges: [number, number][], t: number): number {
  let w = 0;
  for (const [a, b] of ranges) {
    if (t >= a && t <= b) return level;
    if (t < a && a - t < DUCK_RAMP) w = Math.max(w, 1 - (a - t) / DUCK_RAMP);
    else if (t > b && t - b < DUCK_RAMP) w = Math.max(w, 1 - (t - b) / DUCK_RAMP);
  }
  return 1 - (1 - level) * w;
}

export class Player {
  time = 0;
  playing = false;
  selectedId: Id | null = null;

  private doc: Project | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private startPerf = 0;
  private startTime = 0;
  private dirty = true;
  private missingSince = 0;
  private pools = new Map<Id, Slot[]>();
  private bitmaps = new Map<Id, ImageBitmap>();
  private loadingBitmaps = new Set<Id>();
  private audioCtx: AudioContext | null = null;
  /** Everything audible goes through `master`; `analyser` measures it, `monitor` is what reaches the speakers. */
  private master: GainNode | null = null;
  private bus: MasterBus | null = null;
  private analyser: AnalyserNode | null = null;
  private monitor: GainNode | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  /** Decoded sound per asset: a buffer, or null while loading / when it failed (then the media element carries the sound). */
  private buffers = new Map<Id, AudioBuffer | null>();
  private voices = new Map<Id, Voice>();
  private host: HTMLDivElement;
  private timeListeners = new Set<(t: number) => void>();
  private stateListeners = new Set<(playing: boolean) => void>();
  private raf = 0;

  constructor() {
    this.host = document.createElement('div');
    this.host.setAttribute('aria-hidden', 'true');
    Object.assign(this.host.style, { position: 'fixed', left: '-10px', top: '-10px', width: '2px', height: '2px', overflow: 'hidden', opacity: '0.01', pointerEvents: 'none' });
    document.body.appendChild(this.host);
    onLibraryChange(() => this.resetPools());
    document.fonts?.addEventListener?.('loadingdone', () => this.invalidate());
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resetPools();
    this.host.remove();
  }

  attach(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext('2d', { alpha: false }) ?? null;
    this.invalidate();
  }

  setDoc(doc: Project) {
    if (this.bus && doc.master !== this.doc?.master) this.bus.set(doc.master);
    this.doc = doc;
    const end = projectDuration(doc);
    if (this.time > end) this.seek(end);
    this.invalidate();
  }

  invalidate() {
    this.dirty = true;
  }

  get duration() {
    return this.doc ? projectDuration(this.doc) : 0;
  }

  onTime(fn: (t: number) => void) {
    this.timeListeners.add(fn);
    return () => {
      this.timeListeners.delete(fn);
    };
  }

  onState(fn: (playing: boolean) => void) {
    this.stateListeners.add(fn);
    return () => {
      this.stateListeners.delete(fn);
    };
  }

  private emitTime() {
    this.timeListeners.forEach((l) => l(this.time));
  }

  private setPlaying(p: boolean) {
    if (this.playing === p) return;
    this.playing = p;
    this.stateListeners.forEach((l) => l(p));
  }

  play() {
    if (!this.doc) return;
    this.ensureAudio();
    if (this.time >= this.duration - 0.01) this.time = 0;
    this.startTime = this.time;
    this.startPerf = performance.now();
    this.setPlaying(true);
  }

  pause() {
    this.setPlaying(false);
    for (const slots of this.pools.values()) for (const s of slots) s.el.pause();
    this.stopVoices();
    this.invalidate();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number) {
    this.time = Math.max(0, Math.min(t, this.duration));
    this.startTime = this.time;
    this.startPerf = performance.now();
    this.stopVoices();
    this.invalidate();
    this.emitTime();
  }

  /** PNG of the current preview frame (used by agents to look at the edit). */
  async capture(): Promise<Blob | null> {
    if (!this.canvas) return null;
    this.draw(true);
    return new Promise((r) => this.canvas!.toBlob((b) => r(b), 'image/png'));
  }

  /** PNG of one clip's source frame exactly as the compositor receives it (before keying, effects and transform). */
  async captureSource(clipId: Id): Promise<Blob | null> {
    const doc = this.doc;
    const clip = doc?.clips[clipId];
    if (!doc || !clip || clip.type !== 'media') return null;
    const src = this.source(clip, doc.assets[clip.assetId], sourceTimeAt(clip, this.time));
    if (!src) return null;
    const [w, h] = sourceSize(src);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(src, 0, 0, w, h);
    return new Promise((r) => c.toBlob((b) => r(b), 'image/png'));
  }

  /** PNG of the current frame at full project size (not the preview's size). */
  async captureFull(maxSide = 1920): Promise<Blob | null> {
    const doc = this.doc;
    if (!doc) return null;
    const k = Math.min(1, maxSide / Math.max(doc.canvas.width, doc.canvas.height));
    const c = document.createElement('canvas');
    c.width = Math.round(doc.canvas.width * k);
    c.height = Math.round(doc.canvas.height * k);
    drawFrame(c.getContext('2d', { alpha: false })!, doc, this.time, c.width, c.height, this.source);
    return new Promise((r) => c.toBlob((b) => r(b), 'image/jpeg', 0.9));
  }

  // -------------------------------------------------------------------------

  private ensureAudio() {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext({ latencyHint: 'playback' });
      this.bus = createMasterBus(this.audioCtx, this.doc?.master);
      this.master = this.bus.input;
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.monitor = this.audioCtx.createGain();
      this.bus.output.connect(this.analyser);
      this.bus.output.connect(this.monitor).connect(this.audioCtx.destination);
      for (const slots of this.pools.values()) for (const s of slots) this.connect(s);
    }
    if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
  }

  private connect(s: Slot) {
    if (!this.audioCtx || s.gain) return;
    const src = this.audioCtx.createMediaElementSource(s.el);
    s.gain = this.audioCtx.createGain();
    src.connect(s.gain).connect(this.master ?? this.audioCtx.destination);
    s.el.volume = 1;
  }

  private resetPools() {
    for (const slots of this.pools.values()) {
      for (const s of slots) {
        s.el.pause();
        s.el.removeAttribute('src');
        s.el.load();
        s.el.remove();
      }
    }
    this.pools.clear();
    this.stopVoices();
    this.buffers.clear();
    // Bitmaps are shared with the media library cache and the exporter, so they are dropped, not closed.
    this.bitmaps.clear();
    this.invalidate();
  }

  private slotFor(asset: Asset, clipId: Id, wanted: Set<Id>): Slot | null {
    let slots = this.pools.get(asset.id);
    if (!slots) this.pools.set(asset.id, (slots = []));
    const mine = slots.find((s) => s.clipId === clipId);
    if (mine) return mine;
    const free = slots.find((s) => !s.clipId || !wanted.has(s.clipId));
    if (free) {
      free.clipId = clipId;
      free.seeks = 0;
      return free;
    }
    if (slots.length >= MAX_PER_ASSET) return null;
    const url = objectUrl(asset.id);
    if (!url) return null;
    const el = document.createElement(asset.hasVideo ? 'video' : 'audio') as El;
    el.preload = 'auto';
    el.src = url;
    (el as HTMLMediaElement & { preservesPitch?: boolean }).preservesPitch = false;
    if (el instanceof HTMLVideoElement) {
      el.playsInline = true;
      el.width = 2;
      el.height = 2;
    }
    const slot: Slot = { el, clipId, pendingSeek: null, gain: null, seeks: 0 };
    el.addEventListener('seeked', () => {
      if (slot.pendingSeek !== null) {
        const t = slot.pendingSeek;
        slot.pendingSeek = null;
        el.currentTime = t;
      }
      this.invalidate();
    });
    el.addEventListener('loadeddata', () => this.invalidate());
    this.host.appendChild(el);
    this.connect(slot);
    slots.push(slot);
    return slot;
  }

  private seekSlot(s: Slot, t: number) {
    s.seeks++;
    if (s.el.seeking) s.pendingSeek = t;
    else s.el.currentTime = t;
  }

  /** Level of the preview mix right now, dBFS RMS over the last ~40 ms (-Infinity when silent or audio has not started). */
  level(): number {
    if (!this.analyser) return -Infinity;
    this.meterBuf ??= new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    for (const v of this.meterBuf) sum += v * v;
    const rms = Math.sqrt(sum / this.meterBuf.length);
    return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  }

  /** Mute or unmute the speakers without touching what `level()` measures. */
  setMonitor(on: boolean) {
    if (this.monitor) this.monitor.gain.value = on ? 1 : 0;
  }

  get audioState(): string {
    return this.audioCtx?.state ?? 'not started';
  }

  /** Clips whose sound is playing from a decoded buffer right now. */
  voicesState() {
    const doc = this.doc;
    return [...this.voices.entries()].map(([clipId, v]) => {
      const clip = doc?.clips[clipId];
      return {
        clipId,
        track: clip && doc ? doc.tracks.find((t) => t.id === clip.trackId)?.name ?? '' : '',
        asset: clip && clip.type === 'media' && doc ? doc.assets[clip.assetId]?.name ?? '' : '',
        gain: Math.round(v.gain.gain.value * 100) / 100,
        started: !!clip && this.time >= clip.start,
      };
    });
  }

  /** What every media element is doing right now (diagnostics for agents). */
  slotsState() {
    const doc = this.doc;
    const out: { asset: string; clipId: Id | null; track: string; paused: boolean; seeking: boolean; ready: number; time: number; drift: number | null; rate: number; gain: number; seeks: number; error: string | null }[] = [];
    for (const [assetId, slots] of this.pools) {
      for (const s of slots) {
        const clip = s.clipId && doc ? doc.clips[s.clipId] : null;
        const active = clip && clip.type === 'media' && isActiveAt(clip, this.time);
        out.push({
          asset: doc?.assets[assetId]?.name ?? assetId, clipId: s.clipId,
          track: clip && doc ? doc.tracks.find((t) => t.id === clip.trackId)?.name ?? '' : '',
          paused: s.el.paused, seeking: s.el.seeking, ready: s.el.readyState, time: Math.round(s.el.currentTime * 1000) / 1000,
          drift: active ? Math.round((s.el.currentTime - sourceTimeAt(clip, this.time)) * 1000) / 1000 : null,
          rate: s.el.playbackRate, gain: s.gain ? Math.round(s.gain.gain.value * 100) / 100 : s.el.muted ? 0 : s.el.volume,
          seeks: s.seeks, error: s.el.error?.message ?? null,
        });
      }
    }
    return out;
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const doc = this.doc;
    if (!doc) return;
    if (this.playing) {
      this.time = this.startTime + (now - this.startPerf) / 1000;
      const end = this.duration;
      if (this.time >= end) {
        this.time = end;
        this.pause();
      }
      this.emitTime();
    }
    this.sync(doc);
    if (this.dirty || this.playing) this.draw(false);
  };

  /** The asset's decoded sound, if it is ready. Starts the decode on first ask. */
  private bufferFor(asset: Asset): AudioBuffer | null {
    if (!asset.hasAudio || asset.duration > BUFFER_MAX_SECONDS) return null;
    const have = this.buffers.get(asset.id);
    if (have !== undefined) return have;
    this.buffers.set(asset.id, null);
    void decodedAudio(asset.id, asset.timeOffset).then((b) => {
      if (b && this.buffers.has(asset.id)) {
        this.buffers.set(asset.id, b);
        this.invalidate();
      }
    });
    return null;
  }

  private stopVoices() {
    for (const v of this.voices.values()) {
      try {
        v.node.stop();
      } catch {
        /* not started */
      }
      v.node.disconnect();
      v.gain.disconnect();
    }
    this.voices.clear();
  }

  /** Start, stop and level the buffer voices so they follow the timeline while it plays. */
  private syncVoices(doc: Project, mutedTracks: Set<Id>) {
    const ctx = this.audioCtx;
    if (!this.playing || !ctx || !this.master) {
      if (this.voices.size) this.stopVoices();
      return;
    }
    const t = this.time;
    const keep = new Set<Id>();
    for (const c of Object.values(doc.clips)) {
      if (c.type !== 'media' || mutedTracks.has(c.trackId) || c.volume <= 0) continue;
      const asset = doc.assets[c.assetId];
      const buf = asset ? this.buffers.get(asset.id) : null;
      if (!buf) continue;
      const end = clipEnd(c);
      if (t >= end - 0.02 || c.start - t > 0.25) continue;
      const sig = `${c.assetId}|${c.start}|${c.duration}|${c.in}|${c.speed}`;
      let v = this.voices.get(c.id);
      if (v && v.sig !== sig) {
        v.node.stop();
        v.node.disconnect();
        v.gain.disconnect();
        v = undefined;
      }
      const from = Math.max(t, c.start);
      if (!v) {
        const node = ctx.createBufferSource();
        node.buffer = buf;
        node.playbackRate.value = c.speed;
        const gain = ctx.createGain();
        gain.gain.value = clipGain(c, from);
        node.connect(gain).connect(this.master);
        const offset = Math.max(0, sourceTimeAt(c, from));
        if (offset < buf.duration) node.start(ctx.currentTime + (from - t), offset, (end - from) * c.speed);
        v = { node, gain, sig };
        this.voices.set(c.id, v);
      } else {
        v.gain.gain.setTargetAtTime(clipGain(c, from), ctx.currentTime, 0.008);
      }
      keep.add(c.id);
    }
    for (const [id, v] of this.voices) {
      if (keep.has(id)) continue;
      try {
        v.node.stop();
      } catch {
        /* not started */
      }
      v.node.disconnect();
      v.gain.disconnect();
      this.voices.delete(id);
    }
  }

  private sync(doc: Project) {
    const t = this.time;
    const want = new Map<Id, { clip: MediaClip; active: boolean }>();
    const mutedTracks = new Set(doc.tracks.filter((tr) => tr.muted).map((tr) => tr.id));
    const hiddenTracks = new Set(doc.tracks.filter((tr) => tr.hidden).map((tr) => tr.id));
    const audioTracks = new Set(doc.tracks.filter((tr) => tr.kind === 'audio').map((tr) => tr.id));
    this.syncVoices(doc, mutedTracks);
    for (const c of Object.values(doc.clips)) {
      if (c.type !== 'media') continue;
      const asset = doc.assets[c.assetId];
      if (!asset || asset.kind === 'image') continue;
      // Sound comes from the decoded buffer when there is one; the media element is then only needed for the picture.
      const audible = asset.hasAudio && !mutedTracks.has(c.trackId) && c.volume > 0 && !this.bufferFor(asset);
      const visible = asset.hasVideo && !hiddenTracks.has(c.trackId) && !audioTracks.has(c.trackId);
      if (!audible && !visible) continue;
      if (isActiveAt(c, t)) want.set(c.id, { clip: c, active: true });
      else if (this.playing && c.start > t && c.start - t <= PREROLL) want.set(c.id, { clip: c, active: false });
    }
    const wantedIds = new Set(want.keys());
    // Release slots whose clip is no longer wanted.
    for (const slots of this.pools.values()) {
      for (const s of slots) {
        if (s.clipId && !wantedIds.has(s.clipId)) {
          s.clipId = null;
          if (!s.el.paused) s.el.pause();
          if (s.gain) s.gain.gain.value = 0;
        }
      }
    }
    // Active clips get first pick of elements.
    const ordered = [...want.values()].sort((a, b) => Number(b.active) - Number(a.active));
    for (const { clip, active } of ordered) {
      const asset = doc.assets[clip.assetId];
      const s = this.slotFor(asset, clip.id, wantedIds);
      if (!s) continue;
      const el = s.el;
      if (Math.abs(el.playbackRate - clip.speed) > 1e-3) el.playbackRate = clip.speed;
      const audible = asset.hasAudio && !mutedTracks.has(clip.trackId) && !this.buffers.get(asset.id);
      const g = active && audible ? clipGain(clip, t) : 0;
      if (s.gain) s.gain.gain.value = g;
      else {
        el.volume = Math.min(1, g);
        el.muted = g === 0;
      }
      if (!active) {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - clip.in) > 0.05 && s.pendingSeek === null) this.seekSlot(s, clip.in);
        continue;
      }
      const expected = sourceTimeAt(clip, t);
      if (this.playing) {
        if (Math.abs(el.currentTime - expected) > 0.3) this.seekSlot(s, expected);
        if (el.paused && !el.seeking) void el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        const fps = doc.canvas.fps || 30;
        if (Math.abs(el.currentTime - expected) > 0.5 / fps) this.seekSlot(s, expected);
      }
    }
  }

  private source: SourceProvider = (clip, asset) => {
    if (asset.kind === 'image') {
      const b = this.bitmaps.get(asset.id);
      if (b) return b;
      if (!this.loadingBitmaps.has(asset.id)) {
        const p = imageBitmap(asset.id);
        if (p) {
          this.loadingBitmaps.add(asset.id);
          p.then((bmp) => {
            this.bitmaps.set(asset.id, bmp);
            this.loadingBitmaps.delete(asset.id);
            this.invalidate();
          }).catch(() => this.loadingBitmaps.delete(asset.id));
        }
      }
      return null;
    }
    const s = this.pools.get(asset.id)?.find((x) => x.clipId === clip.id);
    if (!s || !(s.el instanceof HTMLVideoElement)) return null;
    if (s.el.readyState < 2 || (!this.playing && s.el.seeking)) return null;
    return s.el;
  };

  private draw(force: boolean) {
    const doc = this.doc;
    const ctx = this.ctx;
    const canvas = this.canvas;
    if (!doc || !ctx || !canvas) return;
    // Hold the last frame while a layer decodes, but never for more than 400 ms.
    const now = performance.now();
    const hold = !force && (this.missingSince === 0 || now - this.missingSince < 400);
    const r = drawFrame(ctx, doc, this.time, canvas.width, canvas.height, this.source, { holdIfMissing: hold, selectedId: this.playing ? null : this.selectedId });
    if (r.missing && !this.missingSince) this.missingSince = now;
    if (!r.missing) this.missingSince = 0;
    if (r.drawn && !r.missing) this.dirty = false;
  }
}

export const player = new Player();
