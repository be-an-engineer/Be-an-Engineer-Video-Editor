// Keyframe evaluation. Pure: the compositor, the inspector and agents all read
// a clip's transform at a moment through `transformAt`.

import type { Anim, AnimProp, Clip, Ease, Keyframe, Transform } from './types';

const smooth = (p: number) => p * p * (3 - 2 * p);

function shape(ease: Ease | undefined, p: number): number {
  if (ease === 'hold') return 0;
  if (ease === 'smooth') return smooth(p);
  return p;
}

/** Value of a keyframe track at clip-local time t (nearest value holds outside the keys). */
export function valueAt(keys: Keyframe[], t: number): number {
  if (keys.length === 1 || t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t < b.t) {
      const p = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
      return a.v + (b.v - a.v) * shape(a.ease, p);
    }
  }
  return last.v;
}

/** The clip's transform at timeline time t, with animated properties applied. */
export function transformAt(c: Clip, t: number): Transform {
  const anim = c.anim;
  if (!anim) return c.transform;
  let out: Transform | null = null;
  for (const k of Object.keys(anim) as AnimProp[]) {
    const keys = anim[k];
    if (!keys?.length) continue;
    out ??= { ...c.transform };
    out[k] = valueAt(keys, t - c.start);
  }
  return out ?? c.transform;
}

export function isAnimated(c: Clip, prop?: AnimProp): boolean {
  if (!c.anim) return false;
  if (prop) return !!c.anim[prop]?.length;
  return Object.values(c.anim).some((k) => k?.length);
}

/** Sorted copy with finite values; keys closer than 1 ms collapse to the later one. */
export function normalizeKeys(keys: Keyframe[]): Keyframe[] {
  const out: Keyframe[] = [];
  for (const k of [...keys].sort((a, b) => a.t - b.t)) {
    if (!Number.isFinite(k.t) || !Number.isFinite(k.v)) continue;
    const kf: Keyframe = { t: k.t, v: k.v };
    if (k.ease && k.ease !== 'linear') kf.ease = k.ease;
    if (out.length && Math.abs(out[out.length - 1].t - k.t) < 1e-3) out[out.length - 1] = kf;
    else out.push(kf);
  }
  return out;
}

/** Insert or replace the keyframe at clip-local time t. */
export function upsertKey(keys: Keyframe[] | undefined, t: number, v: number): Keyframe[] {
  const rest = (keys ?? []).filter((k) => Math.abs(k.t - t) >= 1e-3);
  const prev = [...(keys ?? [])].filter((k) => k.t < t).pop();
  return normalizeKeys([...rest, { t, v, ease: prev?.ease ?? 'smooth' }]);
}

/** Shift every key by -dt (used when the clip's head is cut off). */
export function shiftAnim(anim: Anim | undefined, dt: number): Anim | undefined {
  if (!anim) return anim;
  const out: Anim = {};
  for (const [k, keys] of Object.entries(anim) as [AnimProp, Keyframe[]][]) out[k] = keys.map((kf) => ({ ...kf, t: kf.t - dt }));
  return out;
}
