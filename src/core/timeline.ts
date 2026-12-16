import type { Asset, Clip, Id, MediaClip, Project, Track, TrackKind } from './types';

export const EPS = 1e-4;

export const clipEnd = (c: { start: number; duration: number }) => c.start + c.duration;

export function projectDuration(doc: Project): number {
  let end = 0;
  for (const c of Object.values(doc.clips)) end = Math.max(end, clipEnd(c));
  return end;
}

export function trackById(doc: Project, id: Id): Track | undefined {
  return doc.tracks.find((t) => t.id === id);
}

export function clipsOnTrack(doc: Project, trackId: Id): Clip[] {
  return Object.values(doc.clips)
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start);
}

/** Which track kind a given asset lives on. */
export function trackKindForAsset(asset: Asset): TrackKind {
  return asset.kind === 'audio' ? 'audio' : 'video';
}

/** Source-file seconds shown at timeline time t. */
export function sourceTimeAt(clip: MediaClip, t: number): number {
  return clip.in + (t - clip.start) * clip.speed;
}

export function isActiveAt(c: Clip, t: number): boolean {
  return t >= c.start - EPS && t < clipEnd(c) - EPS;
}

/** Visual layers at time t, bottom layer first. */
export function activeVisualClips(doc: Project, t: number): Clip[] {
  const out: Clip[] = [];
  for (let i = doc.tracks.length - 1; i >= 0; i--) {
    const track = doc.tracks[i];
    if (track.hidden || track.kind === 'audio') continue;
    for (const c of clipsOnTrack(doc, track.id)) {
      if (!isActiveAt(c, t)) continue;
      if (c.type === 'media' && !doc.assets[c.assetId]?.hasVideo && doc.assets[c.assetId]?.kind !== 'image') continue;
      out.push(c);
    }
  }
  return out;
}

/** Clips that make sound, on unmuted tracks. */
export function audibleClips(doc: Project): MediaClip[] {
  const muted = new Set(doc.tracks.filter((t) => t.muted).map((t) => t.id));
  return Object.values(doc.clips).filter(
    (c): c is MediaClip => c.type === 'media' && !muted.has(c.trackId) && !!doc.assets[c.assetId]?.hasAudio && c.volume > 0,
  );
}

export function overlapsOnTrack(doc: Project, trackId: Id, start: number, end: number, ignore: Set<Id> = new Set()): Clip | null {
  for (const c of Object.values(doc.clips)) {
    if (c.trackId !== trackId || ignore.has(c.id)) continue;
    if (start < clipEnd(c) - EPS && end > c.start + EPS) return c;
  }
  return null;
}

/** First track of the given kind with room for [start, start+duration), preferring `preferred`. */
export function findFreeTrack(doc: Project, kind: TrackKind, start: number, duration: number, preferred?: Id, ignore?: Set<Id>): Id | null {
  const candidates = doc.tracks.filter((t) => t.kind === kind && !t.locked);
  if (preferred) candidates.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
  for (const t of candidates) {
    if (!overlapsOnTrack(doc, t.id, start, start + duration, ignore)) return t.id;
  }
  return null;
}

/** End of the last clip on a track (where an appended clip would go). */
export function trackEnd(doc: Project, trackId: Id): number {
  return clipsOnTrack(doc, trackId).reduce((e, c) => Math.max(e, clipEnd(c)), 0);
}

export interface TimelineSpan {
  clipId: Id;
  start: number;
  end: number;
}

/** Everywhere a source range of an asset appears on the timeline. */
export function timelineSpansForSource(doc: Project, assetId: Id, srcStart: number, srcEnd: number): TimelineSpan[] {
  const spans: TimelineSpan[] = [];
  for (const c of Object.values(doc.clips)) {
    if (c.type !== 'media' || c.assetId !== assetId) continue;
    const cIn = c.in;
    const cOut = c.in + c.duration * c.speed;
    const s = Math.max(srcStart, cIn);
    const e = Math.min(srcEnd, cOut);
    if (e - s <= EPS) continue;
    spans.push({ clipId: c.id, start: c.start + (s - cIn) / c.speed, end: c.start + (e - cIn) / c.speed });
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Merge overlapping or touching ranges. */
export function mergeRanges(ranges: { start: number; end: number }[], gap = 0): { start: number; end: number }[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

export function snapPoints(doc: Project, exclude: Set<Id> = new Set()): number[] {
  const pts = new Set<number>([0]);
  for (const c of Object.values(doc.clips)) {
    if (exclude.has(c.id)) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  return [...pts];
}

export function formatTime(t: number, fps = 30, withFrames = false): string {
  const sign = t < 0 ? '-' : '';
  t = Math.abs(t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (!withFrames) return `${sign}${h ? `${h}:` : ''}${pad(m)}:${pad(s)}`;
  // NLE-style HH:MM:SS:FF so "1 s 6 frames" can't be read as "1 min 6 s".
  const f = Math.min(Math.ceil(fps) - 1, Math.floor((t - Math.floor(t)) * fps + 1e-6));
  return `${sign}${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`;
}
