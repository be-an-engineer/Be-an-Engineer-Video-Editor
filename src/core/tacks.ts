import { EPS, clipEnd } from './timeline';
import type { Project, Tack } from './types';

export type TackStatus = 'open' | 'outdated' | 'resolved';

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Hash of everything under [start, end). Positions are taken relative to the
 * range start, so a ripple edit elsewhere that shifts the tack and its
 * content together leaves the fingerprint unchanged. A null trackId watches
 * every track — an edit on any channel under the range outdates the tack.
 */
export function rangeFingerprint(doc: Project, start: number, end: number, trackId: string | null): string {
  const parts: string[] = [];
  for (const c of Object.values(doc.clips)) {
    if (trackId && c.trackId !== trackId) continue;
    if (!(c.start < end - EPS && clipEnd(c) > start + EPS)) continue;
    const rel = (n: number) => (n - start).toFixed(3);
    const body =
      c.type === 'media'
        ? `${c.assetId}|${c.in.toFixed(3)}|${c.speed}|${c.volume}|${JSON.stringify(c.transform)}|${JSON.stringify(c.effects)}|${JSON.stringify(c.anim ?? null)}`
        : c.type === 'camera'
          ? `camera|${JSON.stringify(c.transform)}|${JSON.stringify(c.anim ?? null)}`
          : `${c.text}|${JSON.stringify(c.style)}|${JSON.stringify(c.transform)}|${JSON.stringify(c.anim ?? null)}`;
    parts.push(`${c.trackId}|${rel(c.start)}|${rel(clipEnd(c))}|${body}`);
  }
  parts.sort();
  return fnv1a(parts.join('\n'));
}

export function tackStatus(doc: Project, tack: Tack): TackStatus {
  if (tack.resolved) return 'resolved';
  return rangeFingerprint(doc, tack.start, tack.end, tack.trackId) === tack.fingerprint ? 'open' : 'outdated';
}
