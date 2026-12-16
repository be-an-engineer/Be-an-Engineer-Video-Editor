// Silence detection from a precomputed loudness envelope. No model needed:
// a 100 Hz RMS curve of the audio is enough to find the pauses that kill
// retention in the first fifteen seconds.

import type { Command } from '../core/commands';
import { clipsOnTrack, mergeRanges } from '../core/timeline';
import type { Id, MediaClip, Project } from '../core/types';

export interface Envelope {
  /** Windows per second. */
  rate: number;
  /** Linear RMS per window, mono. */
  rms: Float32Array;
  /** Linear peak per window, for drawing waveforms. */
  peak: Float32Array;
  duration: number;
}

export interface Range {
  start: number;
  end: number;
}

export interface SilenceOptions {
  /** dBFS below which a window counts as silent, or 'auto' to estimate from the material. */
  thresholdDb: number | 'auto';
  /** Shortest pause worth cutting, seconds. */
  minSilence: number;
  /** Breathing room kept on each side of the cut, seconds. */
  padding: number;
}

export const DEFAULT_SILENCE: SilenceOptions = { thresholdDb: 'auto', minSilence: 0.5, padding: 0.12 };

const toDb = (v: number) => 20 * Math.log10(v + 1e-9);

/** Threshold a quarter of the way from the noise floor to typical speech level. */
export function autoThresholdDb(env: Envelope, srcStart = 0, srcEnd = env.duration): number {
  const a = Math.max(0, Math.floor(srcStart * env.rate));
  const b = Math.min(env.rms.length, Math.ceil(srcEnd * env.rate));
  if (b - a < 10) return -40;
  const db = Array.from(env.rms.subarray(a, b), toDb).sort((x, y) => x - y);
  const floor = db[Math.floor(db.length * 0.1)];
  const speech = db[Math.floor(db.length * 0.9)];
  return Math.min(-18, Math.max(-55, floor + (speech - floor) * 0.3));
}

/** Silent ranges inside [srcStart, srcEnd), in source seconds, already shrunk by padding. */
export function detectSilences(env: Envelope, srcStart: number, srcEnd: number, opts: SilenceOptions): Range[] {
  const thr = opts.thresholdDb === 'auto' ? autoThresholdDb(env, srcStart, srcEnd) : opts.thresholdDb;
  const a = Math.max(0, Math.floor(srcStart * env.rate));
  const b = Math.min(env.rms.length, Math.ceil(srcEnd * env.rate));
  const out: Range[] = [];
  let runStart = -1;
  const flush = (i: number) => {
    if (runStart < 0) return;
    let s = runStart / env.rate;
    let e = i / env.rate;
    s = Math.max(srcStart, s);
    e = Math.min(srcEnd, e);
    if (e - s >= opts.minSilence) {
      // Keep padding next to speech, but not at the very edges of the range.
      const ps = s <= srcStart + 1e-3 ? 0 : opts.padding;
      const pe = e >= srcEnd - 1e-3 ? 0 : opts.padding;
      if (e - pe - (s + ps) > 0.05) out.push({ start: s + ps, end: e - pe });
    }
    runStart = -1;
  };
  for (let i = a; i < b; i++) {
    if (toDb(env.rms[i]) < thr) {
      if (runStart < 0) runStart = i;
    } else flush(i);
  }
  flush(b);
  return out;
}

export interface TimelineSilence extends Range {
  clipId: Id;
}

/** Silences of every audible media clip on one track, mapped onto the timeline. */
export function trackSilences(doc: Project, trackId: Id, envelopes: Record<Id, Envelope | undefined>, opts: SilenceOptions): TimelineSilence[] {
  const out: TimelineSilence[] = [];
  for (const c of clipsOnTrack(doc, trackId)) {
    if (c.type !== 'media') continue;
    const env = envelopes[c.assetId];
    if (!env || !doc.assets[c.assetId]?.hasAudio) continue;
    const clip = c as MediaClip;
    const srcEnd = clip.in + clip.duration * clip.speed;
    for (const r of detectSilences(env, clip.in, srcEnd, opts)) {
      out.push({ clipId: clip.id, start: clip.start + (r.start - clip.in) / clip.speed, end: clip.start + (r.end - clip.in) / clip.speed });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/** One undoable batch that removes the ranges, last one first so earlier positions stay valid. */
export function cutRangesCommand(ranges: Range[], trackIds: Id[] | undefined, label: string): Command {
  const merged = mergeRanges(ranges, 0.001).filter((r) => r.end - r.start > 0.02);
  merged.sort((a, b) => b.start - a.start);
  return {
    type: 'batch',
    label,
    commands: merged.map((r) => ({ type: 'cut_range' as const, start: r.start, end: r.end, ...(trackIds ? { trackIds } : {}) })),
  };
}

/** Tracks a "tighten" edit should cut: everything except music/audio tracks unless asked. */
export function tracksForCut(doc: Project, includeAudioTracks: boolean): Id[] | undefined {
  if (includeAudioTracks) return undefined;
  const ids = doc.tracks.filter((t) => t.kind !== 'audio' && !t.locked).map((t) => t.id);
  return ids.length === doc.tracks.filter((t) => !t.locked).length ? undefined : ids;
}
