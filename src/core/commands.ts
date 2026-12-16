// The one command protocol. The UI, the built-in assistants and external MCP
// agents all edit the project by sending these JSON commands, so they share
// one undo history and one validation path. applyCommand is pure: same
// document + same command (including its seed) = same result.

import { produce, type Draft } from 'immer';
import { normalizeKeys, shiftAnim } from './anim';
import { CAPTION_PRESETS, DEFAULT_EFFECTS, DEFAULT_TRANSFORM, TACK_COLORS, TITLE_STYLE } from './presets';
import { rangeFingerprint } from './tacks';
import { EPS, clipEnd, findFreeTrack, overlapsOnTrack, trackKindForAsset } from './timeline';
import type {
  Anim, AnimProp, Asset, CameraClip, Canvas, Clip, Counter, Effects, Id, MediaClip, Project, Tack, TackKind, TextClip, TextStyle, Track, TrackKind, Transform, Word,
} from './types';

export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

export type MediaClipInput = { type: 'media'; assetId: Id; start: number; id?: Id; trackId?: Id } & Partial<
  Pick<MediaClip, 'duration' | 'in' | 'speed' | 'volume' | 'fadeIn' | 'fadeOut'>
> & { transform?: Partial<Transform>; effects?: Partial<Effects>; anim?: Anim; parallax?: number };

export type TextClipInput = { type: 'text'; start: number; text: string; id?: Id; trackId?: Id } & Partial<
  Pick<TextClip, 'duration' | 'words' | 'role'>
> & { style?: Partial<TextStyle>; transform?: Partial<Transform>; anim?: Anim; parallax?: number; counter?: Counter | null };

export type CameraClipInput = { type: 'camera'; start: number; duration?: number; id?: Id; trackId?: Id; transform?: Partial<Transform>; anim?: Anim };

export type ClipInput = MediaClipInput | TextClipInput | CameraClipInput;

export interface ClipPatch {
  start?: number;
  duration?: number;
  trackId?: Id;
  in?: number;
  speed?: number;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  duck?: import('./types').Duck | null;
  text?: string;
  words?: Word[] | null;
  role?: 'title' | 'caption';
  transform?: Partial<Transform>;
  effects?: Partial<Effects>;
  style?: Partial<TextStyle>;
  /** Replaces the clip's keyframes per property; an empty list or null removes that property's animation, anim: null removes all. */
  anim?: Anim | null;
  parallax?: number;
  counter?: Counter | null;
}

export interface TackInput {
  id?: Id;
  start: number;
  end: number;
  trackId?: Id | null;
  kind?: TackKind;
  color?: string;
  text: string;
  author?: 'agent' | 'user';
  suggestion?: Command | null;
}

export type Command =
  | { type: 'rename_project'; name: string }
  | { type: 'set_canvas'; canvas: Partial<Canvas> }
  | { type: 'set_master'; master: Partial<import('./types').Master> }
  | { type: 'add_asset'; asset: Asset }
  | { type: 'remove_asset'; assetId: Id }
  | { type: 'add_track'; kind: TrackKind; name?: string; index?: number; id?: Id; seed?: string }
  | { type: 'remove_track'; trackId: Id }
  | { type: 'update_track'; trackId: Id; patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked'>> }
  | { type: 'add_clip'; clip: ClipInput; seed?: string }
  | { type: 'update_clip'; clipId: Id; patch: ClipPatch }
  | { type: 'remove_clips'; clipIds: Id[]; ripple?: boolean }
  | { type: 'split_clip'; clipId: Id; at: number; newClipId?: Id; seed?: string }
  | { type: 'cut_range'; start: number; end: number; trackIds?: Id[]; seed?: string }
  | { type: 'ripple_shift'; from: number; delta: number; trackIds?: Id[] }
  | { type: 'speed_range'; start: number; end: number; speed: number; seed?: string }
  | { type: 'create_tacks'; tacks: TackInput[]; seed?: string }
  | { type: 'update_tack'; tackId: Id; patch: Partial<Pick<Tack, 'text' | 'kind' | 'color' | 'resolved' | 'start' | 'end'>> }
  | { type: 'delete_tacks'; tackIds: Id[] }
  | { type: 'batch'; label?: string; commands: Command[] };

export type CommandType = Command['type'];

/** Human label for the undo menu. */
export function describeCommand(cmd: Command): string {
  switch (cmd.type) {
    case 'rename_project': return 'Rename project';
    case 'set_canvas': return 'Change format';
    case 'set_master': return 'Master volume';
    case 'add_asset': return `Import ${cmd.asset.name}`;
    case 'remove_asset': return 'Remove media';
    case 'add_track': return `Add ${cmd.kind} track`;
    case 'remove_track': return 'Remove track';
    case 'update_track': return 'Edit track';
    case 'add_clip': return cmd.clip.type === 'text' ? 'Add text' : cmd.clip.type === 'camera' ? 'Add camera' : 'Add clip';
    case 'update_clip': return 'Edit clip';
    case 'remove_clips': return cmd.ripple ? 'Ripple delete' : 'Delete';
    case 'split_clip': return 'Split';
    case 'cut_range': return 'Cut range';
    case 'ripple_shift': return 'Shift clips';
    case 'speed_range': return cmd.speed >= 1 ? 'Speed up range' : 'Slow down range';
    case 'create_tacks': return `Add ${cmd.tacks.length} tack${cmd.tacks.length === 1 ? '' : 's'}`;
    case 'update_tack': return 'Edit tack';
    case 'delete_tacks': return 'Delete tacks';
    case 'batch': return cmd.label ?? `${cmd.commands.length} edits`;
  }
}

export function randomSeed(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

/** Fill in seeds so the stored command replays to the same ids. */
export function prepareCommand(cmd: Command): Command {
  switch (cmd.type) {
    case 'add_track':
    case 'add_clip':
    case 'split_clip':
    case 'cut_range':
    case 'speed_range':
    case 'create_tacks':
      return cmd.seed ? cmd : { ...cmd, seed: randomSeed() };
    case 'batch':
      return { ...cmd, commands: cmd.commands.map(prepareCommand) };
    default:
      return cmd;
  }
}

function idMaker(prefix: string, seed: string | undefined) {
  let n = 0;
  const s = seed ?? randomSeed();
  return () => `${prefix}_${s}_${++n}`;
}

const num = (v: unknown, name: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new CommandError(`${name} must be a finite number`);
  return v;
};

// ---------------------------------------------------------------------------

export function applyCommand(doc: Project, cmd: Command): Project {
  if (cmd.type === 'batch') {
    let d = doc;
    for (const c of cmd.commands) d = applyCommand(d, c);
    return d;
  }
  const next = produce(doc, (draft) => {
    applyToDraft(draft, cmd);
  });
  validateChanged(doc, next);
  return next;
}

function applyToDraft(d: Draft<Project>, cmd: Command): void {
  switch (cmd.type) {
    case 'rename_project': {
      d.name = String(cmd.name).slice(0, 120) || 'Untitled project';
      return;
    }
    case 'set_canvas': {
      const c = cmd.canvas;
      if (c.width !== undefined) d.canvas.width = Math.round(clampN(num(c.width, 'width'), 16, 7680));
      if (c.height !== undefined) d.canvas.height = Math.round(clampN(num(c.height, 'height'), 16, 7680));
      if (c.fps !== undefined) d.canvas.fps = clampN(num(c.fps, 'fps'), 1, 120);
      if (c.background !== undefined) d.canvas.background = String(c.background);
      if (c.preset !== undefined) d.canvas.preset = c.preset;
      // Encoders want even dimensions.
      d.canvas.width -= d.canvas.width % 2;
      d.canvas.height -= d.canvas.height % 2;
      return;
    }
    case 'set_master': {
      const cur = d.master ?? { gainDb: 0, limiter: false };
      d.master = {
        gainDb: cmd.master.gainDb !== undefined ? clampN(num(cmd.master.gainDb, 'gainDb'), -24, 24) : cur.gainDb,
        limiter: cmd.master.limiter !== undefined ? !!cmd.master.limiter : cur.limiter,
      };
      return;
    }
    case 'add_asset': {
      if (d.assets[cmd.asset.id]) throw new CommandError(`Asset ${cmd.asset.id} already exists`);
      d.assets[cmd.asset.id] = { ...cmd.asset };
      return;
    }
    case 'remove_asset': {
      if (!d.assets[cmd.assetId]) throw new CommandError(`No asset ${cmd.assetId}`);
      delete d.assets[cmd.assetId];
      for (const c of Object.values(d.clips)) if (c.type === 'media' && c.assetId === cmd.assetId) delete d.clips[c.id];
      return;
    }
    case 'add_track': {
      const id = cmd.id ?? idMaker('track', cmd.seed)();
      if (d.tracks.some((t) => t.id === id)) throw new CommandError(`Track ${id} already exists`);
      const count = d.tracks.filter((t) => t.kind === cmd.kind).length;
      const track: Track = {
        id, kind: cmd.kind, muted: false, hidden: false, locked: false,
        name: cmd.name ?? `${cmd.kind === 'video' ? 'Video' : cmd.kind === 'audio' ? 'Audio' : 'Text'} ${count + 1}`,
      };
      const index = cmd.index ?? defaultTrackIndex(d as Project, cmd.kind);
      d.tracks.splice(clampN(index, 0, d.tracks.length), 0, track);
      return;
    }
    case 'remove_track': {
      const i = d.tracks.findIndex((t) => t.id === cmd.trackId);
      if (i < 0) throw new CommandError(`No track ${cmd.trackId}`);
      d.tracks.splice(i, 1);
      for (const c of Object.values(d.clips)) if (c.trackId === cmd.trackId) delete d.clips[c.id];
      return;
    }
    case 'update_track': {
      const t = d.tracks.find((x) => x.id === cmd.trackId);
      if (!t) throw new CommandError(`No track ${cmd.trackId}`);
      Object.assign(t, pick(cmd.patch, ['name', 'muted', 'hidden', 'locked']));
      return;
    }
    case 'add_clip': {
      addClip(d, cmd.clip, idMaker('clip', cmd.seed), idMaker('track', cmd.seed ? `${cmd.seed}t` : undefined));
      return;
    }
    case 'update_clip': {
      const c = d.clips[cmd.clipId];
      if (!c) throw new CommandError(`No clip ${cmd.clipId}`);
      assertUnlocked(d, c.trackId);
      if (cmd.patch.trackId) assertUnlocked(d, cmd.patch.trackId);
      patchClip(c, cmd.patch);
      return;
    }
    case 'remove_clips': {
      const removed: Clip[] = [];
      for (const id of cmd.clipIds) {
        const c = d.clips[id];
        if (!c) throw new CommandError(`No clip ${id}`);
        assertUnlocked(d, c.trackId);
        removed.push({ ...c } as Clip);
        delete d.clips[id];
      }
      if (cmd.ripple) {
        // Close each gap on its own track, latest first so earlier maths holds.
        removed.sort((a, b) => b.start - a.start);
        for (const r of removed) {
          for (const c of Object.values(d.clips)) {
            if (c.trackId === r.trackId && c.start >= clipEnd(r) - EPS) c.start = Math.max(0, c.start - r.duration);
          }
        }
      }
      return;
    }
    case 'split_clip': {
      const c = d.clips[cmd.clipId];
      if (!c) throw new CommandError(`No clip ${cmd.clipId}`);
      assertUnlocked(d, c.trackId);
      const at = num(cmd.at, 'at');
      if (at <= c.start + 0.01 || at >= clipEnd(c) - 0.01) throw new CommandError('Split point must be inside the clip');
      const newId = cmd.newClipId ?? idMaker('clip', cmd.seed)();
      if (d.clips[newId]) throw new CommandError(`Clip ${newId} already exists`);
      const [left, right] = splitClipAt(c as Clip, at, newId);
      d.clips[c.id] = left as Draft<Clip>;
      d.clips[newId] = right as Draft<Clip>;
      return;
    }
    case 'cut_range': {
      cutRange(d, num(cmd.start, 'start'), num(cmd.end, 'end'), cmd.trackIds, idMaker('clip', cmd.seed));
      return;
    }
    case 'speed_range': {
      speedRange(d, num(cmd.start, 'start'), num(cmd.end, 'end'), num(cmd.speed, 'speed'), idMaker('clip', cmd.seed));
      return;
    }
    case 'ripple_shift': {
      const from = num(cmd.from, 'from');
      const delta = num(cmd.delta, 'delta');
      const tracks = resolveTracks(d, cmd.trackIds);
      for (const c of Object.values(d.clips)) {
        if (tracks.has(c.trackId) && c.start >= from - EPS) c.start += delta;
      }
      if (!cmd.trackIds) for (const t of Object.values(d.tacks)) if (t.start >= from - EPS) { t.start += delta; t.end += delta; }
      return;
    }
    case 'create_tacks': {
      const mk = idMaker('tack', cmd.seed);
      for (const input of cmd.tacks) {
        const id = input.id ?? mk();
        if (d.tacks[id]) throw new CommandError(`Tack ${id} already exists`);
        const start = num(input.start, 'tack.start');
        const end = num(input.end, 'tack.end');
        if (end < start) throw new CommandError('Tack end must be after start');
        const kind = input.kind ?? 'note';
        d.tacks[id] = {
          id, start, end, kind,
          trackId: input.trackId ?? null,
          color: input.color ?? (kind === 'question' ? TACK_COLORS.question : kind === 'suggestion' ? TACK_COLORS.silence : TACK_COLORS.note),
          text: String(input.text ?? ''),
          author: input.author ?? 'agent',
          resolved: false,
          fingerprint: rangeFingerprint(d as Project, start, end, input.trackId ?? null),
          suggestion: (input.suggestion ?? null) as Draft<Command> | null,
          createdAt: Date.now(),
        } as Draft<Tack>;
      }
      return;
    }
    case 'update_tack': {
      const t = d.tacks[cmd.tackId];
      if (!t) throw new CommandError(`No tack ${cmd.tackId}`);
      Object.assign(t, pick(cmd.patch, ['text', 'kind', 'color', 'resolved', 'start', 'end']));
      // Re-anchoring a tack (moving its range) re-baselines it.
      if (cmd.patch.start !== undefined || cmd.patch.end !== undefined) t.fingerprint = rangeFingerprint(d as Project, t.start, t.end, t.trackId);
      return;
    }
    case 'delete_tacks': {
      for (const id of cmd.tackIds) delete d.tacks[id];
      return;
    }
    default: {
      throw new CommandError(`Unknown command type "${(cmd as { type: string }).type}"`);
    }
  }
}

// ---------------------------------------------------------------------------

function clampN(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function pick<T extends object>(obj: T, keys: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

function assertUnlocked(d: Draft<Project>, trackId: Id) {
  const t = d.tracks.find((x) => x.id === trackId);
  if (t?.locked) throw new CommandError(`Track "${t.name}" is locked`);
}

function resolveTracks(d: Draft<Project>, ids?: Id[]): Set<Id> {
  if (!ids) return new Set(d.tracks.filter((t) => !t.locked).map((t) => t.id));
  for (const id of ids) {
    const t = d.tracks.find((x) => x.id === id);
    if (!t) throw new CommandError(`No track ${id}`);
    if (t.locked) throw new CommandError(`Track "${t.name}" is locked`);
  }
  return new Set(ids);
}

/** New video/text tracks go above the topmost track of their kind; audio goes below the last audio track. */
function defaultTrackIndex(d: Project, kind: TrackKind): number {
  const idx = d.tracks.map((t, i) => (t.kind === kind ? i : -1)).filter((i) => i >= 0);
  if (kind === 'audio') return idx.length ? idx[idx.length - 1] + 1 : d.tracks.length;
  if (idx.length) return idx[0];
  return kind === 'text' ? 0 : d.tracks.findIndex((t) => t.kind === 'audio') >= 0 ? d.tracks.findIndex((t) => t.kind === 'audio') : d.tracks.length;
}

function addClip(d: Draft<Project>, input: ClipInput, nextClipId: () => string, nextTrackId: () => string) {
  const id = input.id ?? nextClipId();
  if (d.clips[id]) throw new CommandError(`Clip ${id} already exists`);
  const start = Math.max(0, num(input.start, 'start'));
  let clip: Clip;
  let kind: TrackKind;
  if (input.type === 'camera') {
    kind = 'video';
    clip = {
      id, type: 'camera', trackId: '', start, duration: input.duration ?? 5,
      transform: { ...DEFAULT_TRANSFORM, ...input.transform },
    } satisfies CameraClip;
  } else if (input.type === 'media') {
    const asset = d.assets[input.assetId];
    if (!asset) throw new CommandError(`No asset ${input.assetId}`);
    kind = trackKindForAsset(asset as Asset);
    // A video's sound can be used on its own on an audio track.
    if (input.trackId && asset.kind === 'video' && asset.hasAudio && d.tracks.find((x) => x.id === input.trackId)?.kind === 'audio') kind = 'audio';
    const speed = input.speed ?? 1;
    const inPt = input.in ?? 0;
    const duration = input.duration ?? (asset.kind === 'image' ? 5 : Math.max(0.05, (asset.duration - inPt) / speed));
    clip = {
      id, type: 'media', trackId: '', start, duration, assetId: asset.id, in: inPt, speed,
      volume: input.volume ?? 1, fadeIn: input.fadeIn ?? 0, fadeOut: input.fadeOut ?? 0,
      transform: { ...DEFAULT_TRANSFORM, ...input.transform },
      effects: { ...DEFAULT_EFFECTS, ...input.effects },
    };
  } else {
    kind = 'text';
    const role = input.role ?? 'title';
    const base = role === 'caption' ? CAPTION_PRESETS[0].style : TITLE_STYLE;
    clip = {
      id, type: 'text', trackId: '', start, duration: input.duration ?? 3, text: String(input.text ?? ''),
      words: input.words ?? null, role,
      style: { ...base, ...input.style },
      transform: { ...DEFAULT_TRANSFORM, y: role === 'caption' ? CAPTION_PRESETS[0].y : 0, ...input.transform },
    };
    if (input.counter) clip.counter = cleanCounter(input.counter);
  }
  if (input.anim) clip.anim = cleanAnim(input.anim);
  if (input.type !== 'camera' && input.parallax !== undefined && input.parallax !== 1) clip.parallax = clampN(num(input.parallax, 'parallax'), 0, 2);
  let trackId = input.trackId;
  if (trackId) {
    const t = d.tracks.find((x) => x.id === trackId);
    if (!t) throw new CommandError(`No track ${trackId}`);
    if (t.kind !== kind) throw new CommandError(`A ${kind} clip cannot go on ${t.kind} track "${t.name}"`);
  } else {
    trackId = findFreeTrack(d as Project, kind, start, clip.duration) ?? undefined;
    if (!trackId) {
      trackId = nextTrackId();
      const count = d.tracks.filter((t) => t.kind === kind).length;
      d.tracks.splice(defaultTrackIndex(d as Project, kind), 0, {
        id: trackId, kind, muted: false, hidden: false, locked: false,
        name: `${kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Text'} ${count + 1}`,
      });
    }
  }
  assertUnlocked(d, trackId);
  clip.trackId = trackId;
  d.clips[id] = clip as Draft<Clip>;
}

function patchClip(c: Draft<Clip>, p: ClipPatch) {
  if (p.start !== undefined) c.start = Math.max(0, num(p.start, 'start'));
  if (p.duration !== undefined) c.duration = num(p.duration, 'duration');
  if (p.trackId !== undefined) c.trackId = p.trackId;
  if (c.type === 'media') {
    if (p.in !== undefined) c.in = num(p.in, 'in');
    if (p.speed !== undefined) c.speed = num(p.speed, 'speed');
    if (p.volume !== undefined) c.volume = clampN(num(p.volume, 'volume'), 0, 8);
    if (p.fadeIn !== undefined) c.fadeIn = Math.max(0, num(p.fadeIn, 'fadeIn'));
    if (p.fadeOut !== undefined) c.fadeOut = Math.max(0, num(p.fadeOut, 'fadeOut'));
    if (p.effects) Object.assign(c.effects, p.effects);
    if (p.duck !== undefined) {
      if (p.duck === null) c.duck = null;
      else {
        const ranges = Array.isArray(p.duck.ranges) ? p.duck.ranges : [];
        c.duck = {
          level: clampN(num(p.duck.level, 'duck.level'), 0, 1),
          ranges: ranges.map(([a, b]) => [num(a, 'duck range'), num(b, 'duck range')] as [number, number]).filter(([a, b]) => b > a),
        };
      }
    }
  } else if (c.type === 'text') {
    if (p.text !== undefined) c.text = String(p.text);
    if (p.words !== undefined) c.words = p.words;
    if (p.role !== undefined) c.role = p.role;
    if (p.style) Object.assign(c.style, p.style);
    if (p.counter === null) delete c.counter;
    else if (p.counter) c.counter = cleanCounter(p.counter);
  }
  if (p.transform) Object.assign(c.transform, p.transform);
  if (p.parallax !== undefined) {
    if (p.parallax === 1) delete c.parallax;
    else c.parallax = clampN(num(p.parallax, 'parallax'), 0, 2);
  }
  if (p.anim === null) delete c.anim;
  else if (p.anim) {
    const next = { ...(c.anim ?? {}) } as Anim;
    for (const [k, keys] of Object.entries(p.anim) as [AnimProp, Anim[AnimProp] | null][]) {
      if (!keys || !keys.length) delete next[k];
      else next[k] = keys;
    }
    const clean = cleanAnim(next);
    if (Object.keys(clean).length) c.anim = clean as Draft<Anim>;
    else delete c.anim;
  }
}

function cleanCounter(c: Counter): Counter {
  if (!Array.isArray(c.keys) || !c.keys.length) throw new CommandError('counter.keys must be a non-empty list of {t, v, ease?}');
  const keys = normalizeKeys(c.keys.map((k) => ({ t: num(k.t, 'counter.t'), v: num(k.v, 'counter.v'), ease: k.ease === 'smooth' || k.ease === 'hold' ? k.ease : 'linear' })));
  return { keys, prefix: String(c.prefix ?? ''), suffix: String(c.suffix ?? '') };
}

const ANIMATABLE: AnimProp[] = ['x', 'y', 'scale', 'rotation', 'opacity'];
function cleanAnim(a: Anim): Anim {
  const out: Anim = {};
  for (const k of ANIMATABLE) {
    const keys = a[k];
    if (!keys) continue;
    if (!Array.isArray(keys)) throw new CommandError(`anim.${k} must be a list of {t, v, ease?}`);
    const n = normalizeKeys(keys.map((kf) => ({ t: num(kf.t, `anim.${k}.t`), v: num(kf.v, `anim.${k}.v`), ease: kf.ease === 'smooth' || kf.ease === 'hold' ? kf.ease : 'linear' })));
    if (n.length) out[k] = n;
  }
  return out;
}

function shiftWords(words: Word[] | null, by: number, keepFrom: number, keepTo: number): Word[] | null {
  if (!words) return null;
  return words
    .filter((w) => w.end > keepFrom + EPS && w.start < keepTo - EPS)
    .map((w) => ({ text: w.text, start: Math.max(0, w.start - by), end: Math.min(keepTo - by, w.end - by), ...(w.br ? { br: true } : {}) }));
}

/** Split a plain clip object into [left, right] at timeline time `at`. */
function splitClipAt(c: Clip, at: number, rightId: string): [Clip, Clip] {
  const leftDur = at - c.start;
  const rightDur = clipEnd(c) - at;
  const anim = c.anim ? JSON.parse(JSON.stringify(c.anim)) as Anim : undefined;
  const rAnim = shiftAnim(anim, leftDur);
  const withAnim = <T extends Clip>(x: T, a: Anim | undefined): T => {
    if (a) x.anim = a;
    else delete x.anim;
    return x;
  };
  if (c.type === 'camera') {
    const left: CameraClip = { ...c, transform: { ...c.transform }, duration: leftDur };
    const right: CameraClip = { ...c, transform: { ...c.transform }, id: rightId, start: at, duration: rightDur };
    return [withAnim(left, anim), withAnim(right, rAnim)];
  }
  if (c.type === 'media') {
    const left: MediaClip = { ...c, transform: { ...c.transform }, effects: { ...c.effects }, duration: leftDur, fadeOut: 0 };
    const right: MediaClip = {
      ...c, transform: { ...c.transform }, effects: { ...c.effects }, id: rightId, start: at, duration: rightDur,
      in: c.in + leftDur * c.speed, fadeIn: 0,
    };
    return [withAnim(left, anim), withAnim(right, rAnim)];
  }
  const left: TextClip = { ...c, style: { ...c.style }, transform: { ...c.transform }, duration: leftDur, words: shiftWords(c.words, 0, 0, leftDur) };
  const right: TextClip = {
    ...c, style: { ...c.style }, transform: { ...c.transform }, id: rightId, start: at, duration: rightDur,
    words: shiftWords(c.words, leftDur, leftDur, c.duration),
  };
  // The entrance (pop, fade-in) belongs to the start of the text, not to every piece it is cut into.
  if (right.style.animation === 'pop') right.style.animation = right.words?.length ? 'highlight' : 'none';
  if (right.style.animation === 'karaoke') right.style.animation = 'highlight';
  if (c.counter) {
    left.counter = { ...c.counter, keys: c.counter.keys.map((k) => ({ ...k })) };
    right.counter = { ...c.counter, keys: c.counter.keys.map((k) => ({ ...k, t: k.t - leftDur })) };
  }
  return [withAnim(left, anim), withAnim(right, rAnim)];
}

/** A clip whose content does not depend on time (a still, a plain title, a static camera): ripple edits can simply
 *  move its ends instead of cutting it into pieces. */
function isTimeless(d: Draft<Project>, c: Clip): boolean {
  if (c.anim && Object.values(c.anim).some((k) => k?.length)) return false;
  if (c.type === 'camera') return true;
  if (c.type === 'text') return !c.words?.length && !c.counter && c.style.animation === 'none';
  return d.assets[c.assetId]?.kind === 'image';
}

/** Remove [start, end) from the given tracks and pull later content left. */
function cutRange(d: Draft<Project>, start: number, end: number, trackIds: Id[] | undefined, nextId: () => string) {
  if (end - start <= EPS) throw new CommandError('cut_range needs end > start');
  start = Math.max(0, start);
  const len = end - start;
  const tracks = resolveTracks(d, trackIds);
  for (const original of Object.values(d.clips).map((c) => JSON.parse(JSON.stringify(c)) as Clip)) {
    if (!tracks.has(original.trackId)) continue;
    const cs = original.start;
    const ce = clipEnd(original);
    if (ce <= start + EPS) continue; // entirely before
    if (cs >= end - EPS) {
      d.clips[original.id].start = cs - len; // entirely after
      continue;
    }
    if (cs >= start - EPS && ce <= end + EPS) {
      delete d.clips[original.id]; // entirely inside
      continue;
    }
    if (cs < start && ce > end && isTimeless(d, original)) {
      d.clips[original.id].duration = original.duration - len; // nothing in it depends on time: just make it shorter
      continue;
    }
    if (cs < start && ce > end) {
      // Spans the cut: keep the head, re-attach the tail at `start`.
      const [left, rest] = splitClipAt(original, start, nextId());
      const [, tail] = splitClipAt(rest, end, rest.id);
      tail.start = start;
      d.clips[left.id] = left as Draft<Clip>;
      d.clips[tail.id] = tail as Draft<Clip>;
      continue;
    }
    if (cs < start) {
      // Tail is cut off.
      const [left] = splitClipAt(original, start, 'unused');
      d.clips[left.id] = left as Draft<Clip>;
      continue;
    }
    // Head is cut off.
    const [, tail] = splitClipAt(original, end, original.id);
    tail.start = start;
    d.clips[original.id] = tail as Draft<Clip>;
  }
  // Tacks only follow when the whole timeline moves.
  if (!trackIds) {
    for (const t of Object.values(d.tacks)) {
      if (t.end <= start + EPS) continue;
      if (t.start >= end - EPS) { t.start -= len; t.end -= len; continue; }
      if (t.start >= start - EPS && t.end <= end + EPS) { delete d.tacks[t.id]; continue; }
      const ns = t.start < start ? t.start : start;
      const ne = t.end > end ? t.end - len : start;
      t.start = ns;
      t.end = Math.max(ns, ne);
    }
  }
}

/** Play [start, end) of the whole timeline `speed` times faster (or slower) on every track: clips are split at the range's
 *  edges, the part inside runs at the new speed with its keyframes, words and counter squeezed to match, and everything
 *  after the range moves up. For trimming a pause without a jump cut. */
function speedRange(d: Draft<Project>, start: number, end: number, speed: number, nextId: () => string) {
  if (end - start <= EPS) throw new CommandError('speed_range needs end > start');
  if (!(speed >= 0.25 && speed <= 4)) throw new CommandError('speed_range: speed must be between 0.25 and 4');
  for (const t of d.tracks) if (t.locked) throw new CommandError(`Track "${t.name}" is locked`);
  start = Math.max(0, start);
  const delta = (end - start) * (1 - 1 / speed);
  const squeeze = <T extends { t: number }>(keys: T[]) => keys.map((k) => ({ ...k, t: k.t / speed }));
  for (const original of Object.values(d.clips).map((c) => JSON.parse(JSON.stringify(c)) as Clip)) {
    const cs = original.start;
    const ce = clipEnd(original);
    if (ce <= start + EPS) continue;
    if (cs >= end - EPS) {
      d.clips[original.id].start = cs - delta;
      continue;
    }
    if (isTimeless(d, original)) {
      // Nothing in it depends on time: move its ends instead of cutting it in three.
      const map = (x: number) => (x <= start ? x : x >= end ? x - delta : start + (x - start) / speed);
      d.clips[original.id].start = map(cs);
      d.clips[original.id].duration = map(ce) - map(cs);
      continue;
    }
    let head: Clip | null = null;
    let mid: Clip = original;
    let tail: Clip | null = null;
    if (cs < start - EPS) [head, mid] = splitClipAt(original, start, nextId());
    if (clipEnd(mid) > end + EPS) [mid, tail] = splitClipAt(mid, end, nextId());
    mid.start = start + (mid.start - start) / speed;
    mid.duration = mid.duration / speed;
    if (mid.type === 'media' && d.assets[mid.assetId]?.kind !== 'image') mid.speed = mid.speed * speed;
    if (mid.type === 'text') {
      if (mid.words) mid.words = mid.words.map((w) => ({ ...w, start: w.start / speed, end: w.end / speed }));
      if (mid.counter) mid.counter = { ...mid.counter, keys: squeeze(mid.counter.keys) };
    }
    if (mid.anim) for (const k of Object.keys(mid.anim) as AnimProp[]) mid.anim[k] = squeeze(mid.anim[k] ?? []);
    if (tail) tail.start = end - delta;
    if (head) d.clips[head.id] = head as Draft<Clip>;
    d.clips[mid.id] = mid as Draft<Clip>;
    if (tail) d.clips[tail.id] = tail as Draft<Clip>;
  }
  for (const t of Object.values(d.tacks)) {
    const map = (x: number) => (x <= start ? x : x >= end ? x - delta : start + (x - start) / speed);
    t.start = map(t.start);
    t.end = map(t.end);
  }
}

/** Validate every clip that changed between two documents. */
function validateChanged(prev: Project, next: Project) {
  for (const [id, c] of Object.entries(next.clips)) {
    if (prev.clips[id] === c) continue;
    validateClip(next, c);
  }
}

function validateClip(doc: Project, c: Clip) {
  const where = `Clip ${c.id}`;
  if (c.duration < 0.02 - EPS) throw new CommandError(`${where}: duration must be at least 0.02 s`);
  if (c.start < -EPS) throw new CommandError(`${where}: start must be ≥ 0`);
  const track = doc.tracks.find((t) => t.id === c.trackId);
  if (!track) throw new CommandError(`${where}: no track ${c.trackId}`);
  if (c.type === 'media') {
    const asset = doc.assets[c.assetId];
    if (!asset) throw new CommandError(`${where}: no asset ${c.assetId}`);
    const soundOnly = track.kind === 'audio' && asset.kind === 'video' && asset.hasAudio;
    if (track.kind !== trackKindForAsset(asset) && !soundOnly) throw new CommandError(`${where}: ${asset.kind} cannot go on ${track.kind} track "${track.name}"`);
    if (c.speed < 0.1 - EPS || c.speed > 16 + EPS) throw new CommandError(`${where}: speed must be between 0.1× and 16×`);
    if (c.in < -EPS) throw new CommandError(`${where}: in-point must be ≥ 0`);
    if (asset.kind !== 'image' && c.in + c.duration * c.speed > asset.duration + 0.05) {
      throw new CommandError(`${where}: runs past the end of "${asset.name}"`);
    }
  } else if (c.type === 'camera') {
    if (track.kind !== 'video') throw new CommandError(`${where}: a camera goes on a video track`);
  } else if (track.kind !== 'text') {
    throw new CommandError(`${where}: text cannot go on ${track.kind} track "${track.name}"`);
  }
  const hit = overlapsOnTrack(doc, c.trackId, c.start, clipEnd(c), new Set([c.id]));
  if (hit) throw new CommandError(`${where} would overlap ${hit.id} on track "${track.name}"`);
}
