import { describe, expect, it } from 'vitest';
import { applyCommand, CommandError, type Command } from './commands';
import { diffProjects } from './diff';
import { beginAgentSession, createEditorDoc, endAgentSession, execute, HistoryLockedError, redo, revertReview, undo, unlockSession } from './history';
import { newProject } from './presets';
import { tackStatus } from './tacks';
import { clipEnd, clipsOnTrack, projectDuration } from './timeline';
import type { Asset, MediaClip, Project } from './types';
import { detectSilences, cutRangesCommand, type Envelope } from '../ai/silence';
import { groupCaptions, isFiller, placeWords } from '../ai/captions';

const asset = (id: string, duration: number, extra: Partial<Asset> = {}): Asset => ({
  id, kind: 'video', name: `${id}.mp4`, mime: 'video/mp4', size: 1, duration, width: 1920, height: 1080, fps: 30,
  hasVideo: true, hasAudio: true, timeOffset: 0, ...extra,
});

function withClip(duration = 10): Project {
  let p = newProject('p1');
  p = applyCommand(p, { type: 'add_asset', asset: asset('a1', duration) });
  p = applyCommand(p, { type: 'add_clip', seed: 's', clip: { type: 'media', assetId: 'a1', start: 0, id: 'c1', trackId: 'track_main' } });
  return p;
}

const run = (p: Project, ...cmds: Command[]) => cmds.reduce(applyCommand, p);

describe('commands', () => {
  it('adds a media clip spanning the asset', () => {
    const p = withClip(10);
    expect(p.clips.c1).toMatchObject({ start: 0, duration: 10, in: 0, speed: 1, trackId: 'track_main' });
    expect(projectDuration(p)).toBe(10);
  });

  it('splits with a continuous source', () => {
    const p = run(withClip(), { type: 'split_clip', clipId: 'c1', at: 4, newClipId: 'c2' });
    const a = p.clips.c1 as MediaClip;
    const b = p.clips.c2 as MediaClip;
    expect(a.duration).toBeCloseTo(4);
    expect(b.start).toBeCloseTo(4);
    expect(b.in).toBeCloseTo(4);
    expect(clipEnd(b)).toBeCloseTo(10);
  });

  it('respects speed when splitting', () => {
    let p = withClip(10);
    p = run(p, { type: 'update_clip', clipId: 'c1', patch: { speed: 2, duration: 5 } }, { type: 'split_clip', clipId: 'c1', at: 2, newClipId: 'c2' });
    expect((p.clips.c2 as MediaClip).in).toBeCloseTo(4);
  });

  it('cut_range splits a spanning clip and ripples', () => {
    const p = run(withClip(10), { type: 'cut_range', start: 3, end: 5, seed: 'x' });
    const clips = clipsOnTrack(p, 'track_main') as MediaClip[];
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ start: 0, in: 0 });
    expect(clips[0].duration).toBeCloseTo(3);
    expect(clips[1].start).toBeCloseTo(3);
    expect(clips[1].in).toBeCloseTo(5);
    expect(projectDuration(p)).toBeCloseTo(8);
  });

  it('cut_range trims heads and tails and shifts later clips', () => {
    let p = run(withClip(10), { type: 'split_clip', clipId: 'c1', at: 4, newClipId: 'c2' });
    p = run(p, { type: 'cut_range', start: 3, end: 6 });
    const [a, b] = clipsOnTrack(p, 'track_main') as MediaClip[];
    expect(a.duration).toBeCloseTo(3);
    expect(b.start).toBeCloseTo(3);
    expect(b.in).toBeCloseTo(6);
    expect(projectDuration(p)).toBeCloseTo(7);
  });

  it('several cuts in one batch, last first', () => {
    const p = run(withClip(10), cutRangesCommand([{ start: 1, end: 2 }, { start: 5, end: 6 }, { start: 8, end: 9 }], undefined, 'x'));
    expect(projectDuration(p)).toBeCloseTo(7);
    const ins = (clipsOnTrack(p, 'track_main') as MediaClip[]).map((c) => Math.round(c.in * 10) / 10);
    expect(ins).toEqual([0, 2, 6, 9]);
  });

  it('rejects overlaps and running past the media', () => {
    const p = withClip(10);
    expect(() => run(p, { type: 'add_clip', clip: { type: 'media', assetId: 'a1', start: 5, trackId: 'track_main' } })).toThrow(CommandError);
    expect(() => run(p, { type: 'update_clip', clipId: 'c1', patch: { duration: 12 } })).toThrow(/past the end/);
  });

  it('puts an overlapping clip on a new track when no track is given', () => {
    const p = run(withClip(10), { type: 'add_clip', seed: 'k', clip: { type: 'media', assetId: 'a1', start: 2, duration: 2 } });
    expect(p.tracks.filter((t) => t.kind === 'video')).toHaveLength(2);
  });

  it('ripple delete closes the gap on that track', () => {
    let p = run(withClip(10), { type: 'split_clip', clipId: 'c1', at: 4, newClipId: 'c2' }, { type: 'split_clip', clipId: 'c2', at: 6, newClipId: 'c3' });
    p = run(p, { type: 'remove_clips', clipIds: ['c2'], ripple: true });
    expect(p.clips.c3.start).toBeCloseTo(4);
  });

  it('locked tracks refuse edits', () => {
    const p = run(withClip(), { type: 'update_track', trackId: 'track_main', patch: { locked: true } });
    expect(() => run(p, { type: 'split_clip', clipId: 'c1', at: 3 })).toThrow(/locked/);
  });
});

describe('history and agent sessions', () => {
  it('undo/redo', () => {
    let s = createEditorDoc(withClip());
    s = execute(s, { type: 'split_clip', clipId: 'c1', at: 4 }, 'user');
    expect(Object.keys(s.doc.clips)).toHaveLength(2);
    s = undo(s);
    expect(Object.keys(s.doc.clips)).toHaveLength(1);
    s = redo(s);
    expect(Object.keys(s.doc.clips)).toHaveLength(2);
  });

  it('locks user undo during an agent session, review can revert everything', () => {
    let s = createEditorDoc(withClip());
    const before = s.doc;
    s = beginAgentSession(s, 'Tighten pacing');
    s = execute(s, { type: 'cut_range', start: 1, end: 2 }, 'agent');
    s = execute(s, { type: 'cut_range', start: 3, end: 4 }, 'agent');
    expect(() => undo(s, 'user')).toThrow(HistoryLockedError);
    expect(undo(s, 'agent').past).toHaveLength(1);
    s = endAgentSession(s);
    expect(s.review).not.toBeNull();
    const d = diffProjects(s.review!.checkpoint, s.doc);
    expect(d.added.length + d.modified.length).toBeGreaterThan(0);
    s = revertReview(s);
    expect(s.doc).toBe(before);
    expect(s.review).toBeNull();
  });

  it('manual unlock re-enables undo', () => {
    let s = beginAgentSession(createEditorDoc(withClip()), 'x');
    s = execute(s, { type: 'split_clip', clipId: 'c1', at: 4 }, 'agent');
    s = unlockSession(s);
    expect(Object.keys(undo(s, 'user').doc.clips)).toHaveLength(1);
  });
});

describe('tacks', () => {
  it('stay open under unrelated ripple edits and go outdated when their content changes', () => {
    let p = withClip(10);
    p = run(p, { type: 'create_tacks', seed: 't', tacks: [{ id: 'k1', start: 6, end: 7, text: 'long pause', kind: 'suggestion' }] });
    expect(tackStatus(p, p.tacks.k1)).toBe('open');
    // Cut earlier: tack and content move together.
    p = run(p, { type: 'cut_range', start: 1, end: 2 });
    expect(p.tacks.k1.start).toBeCloseTo(5);
    // A split exactly under the tack changes what it points at.
    p = run(p, { type: 'split_clip', clipId: Object.keys(p.clips).find((id) => p.clips[id].start > 0.5)!, at: 5.5 });
    expect(tackStatus(p, p.tacks.k1)).toBe('outdated');
  });

  it('a cut that covers a tack removes it', () => {
    let p = run(withClip(10), { type: 'create_tacks', tacks: [{ id: 'k1', start: 3, end: 4, text: 'x' }] });
    p = run(p, { type: 'cut_range', start: 3, end: 4 });
    expect(p.tacks.k1).toBeUndefined();
  });
});

describe('silence detection', () => {
  const env = (pattern: number[]): Envelope => {
    // pattern: seconds of loud(1)/silent(0), 100 windows per second
    const rms = new Float32Array(pattern.length * 100);
    pattern.forEach((v, s) => rms.fill(v ? 0.3 : 0.0005, s * 100, (s + 1) * 100));
    return { rate: 100, rms, peak: rms, duration: pattern.length };
  };

  it('finds pauses and keeps padding next to speech', () => {
    const r = detectSilences(env([1, 1, 0, 0, 1, 1, 0, 1]), 0, 8, { thresholdDb: 'auto', minSilence: 0.5, padding: 0.1 });
    expect(r).toHaveLength(2);
    expect(r[0].start).toBeCloseTo(2.1);
    expect(r[0].end).toBeCloseTo(3.9);
    expect(r[1].start).toBeCloseTo(6.1);
  });

  it('ignores pauses shorter than the minimum', () => {
    expect(detectSilences(env([1, 0, 1]), 0, 3, { thresholdDb: -30, minSilence: 1.5, padding: 0 })).toHaveLength(0);
  });
});

describe('captions', () => {
  it('maps words through cuts and groups them', () => {
    let p = withClip(10);
    p = run(p, { type: 'cut_range', start: 2, end: 3 });
    const words = [
      { text: 'Bad', start: 0.5, end: 0.8 }, { text: 'advice', start: 0.8, end: 1.2 },
      { text: 'gone', start: 2.2, end: 2.6 },
      { text: 'works.', start: 3.2, end: 3.6 }, { text: 'Ship', start: 4, end: 4.3 }, { text: 'it', start: 4.3, end: 4.5 },
    ];
    const placed = placeWords(p, 'a1', words);
    expect(placed.map((w) => w.text)).toEqual(['Bad', 'advice', 'works.', 'Ship', 'it']);
    expect(placed[2].start).toBeCloseTo(2.2);
    const caps = groupCaptions(placed);
    expect(caps.map((c) => c.text)).toEqual(['Bad advice', 'works.', 'Ship it']);
    expect(caps[0].words[0].start).toBe(0);
  });

  it('spots fillers', () => {
    expect(['um', 'Uh,', 'hmm', 'erm'].every(isFiller)).toBe(true);
    expect(['umbrella', 'ah-ha', 'the'].some(isFiller)).toBe(false);
  });
});

// --- keyframes, camera, sound-only clips (2026-12-09)
import { transformAt, valueAt } from './anim';
describe('keyframes and camera', () => {
  it('evaluates linear, smooth and hold segments and holds outside the keys', async () => {
    const keys = [{ t: 0, v: 0, ease: 'smooth' as const }, { t: 1, v: 1, ease: 'hold' as const }, { t: 2, v: 3 }];
    expect(valueAt(keys, -1)).toBe(0);
    expect(valueAt(keys, 0.5)).toBeCloseTo(0.5);
    expect(valueAt(keys, 0.25)).toBeCloseTo(0.15625);
    expect(valueAt(keys, 1.9)).toBe(1);
    expect(valueAt(keys, 2.5)).toBe(3);
  });
  it('adds a camera clip, animates it and splits the animation', async () => {
    const { applyCommand } = await import('./commands');
    const { newProject } = await import('./presets');
    let d = newProject('p');
    d = applyCommand(d, { type: 'add_track', kind: 'video', id: 'cam' });
    d = applyCommand(d, { type: 'add_clip', clip: { type: 'camera', id: 'c1', start: 1, duration: 4, trackId: 'cam', anim: { x: [{ t: 0, v: 0 }, { t: 2, v: 1 }] } } });
    expect(transformAt(d.clips.c1, 2).x).toBeCloseTo(0.5);
    d = applyCommand(d, { type: 'split_clip', clipId: 'c1', at: 2, newClipId: 'c2' });
    expect(transformAt(d.clips.c2, 2).x).toBeCloseTo(0.5);
    expect(transformAt(d.clips.c2, 3).x).toBeCloseTo(1);
    d = applyCommand(d, { type: 'update_clip', clipId: 'c2', patch: { anim: null } });
    expect(d.clips.c2.anim).toBeUndefined();
  });
});

describe('counter text and ripple cut with keyframes', () => {
  it('cutting the head shifts keyframes, counter keys and words with the clip', async () => {
    const { applyCommand } = await import('./commands');
    const { newProject } = await import('./presets');
    let d = newProject('p');
    d = applyCommand(d, { type: 'add_track', kind: 'text', id: 'tx' });
    d = applyCommand(d, {
      type: 'add_clip',
      clip: { type: 'text', id: 'n', text: '$0', start: 0, duration: 10, trackId: 'tx', counter: { keys: [{ t: 2, v: 0 }, { t: 4, v: 100 }], prefix: '$' }, anim: { scale: [{ t: 2, v: 1 }, { t: 4, v: 2 }] } },
    });
    d = applyCommand(d, { type: 'cut_range', start: 0, end: 1 });
    const c = d.clips.n;
    expect(c.start).toBe(0);
    expect(c.duration).toBeCloseTo(9);
    expect(c.type === 'text' && c.counter?.keys[0].t).toBeCloseTo(1);
    expect(transformAt(c, 2).scale).toBeCloseTo(1.5);
  });
});

describe('speed_range', () => {
  it('speeds a stretch up on every track and keeps keyframes in step', async () => {
    const { applyCommand } = await import('./commands');
    const { newProject } = await import('./presets');
    let d = newProject('p');
    d = applyCommand(d, { type: 'add_asset', asset: { id: 'v', kind: 'video', name: 'v.mp4', mime: 'video/mp4', size: 1, duration: 20, width: 1080, height: 1920, fps: 30, hasVideo: true, hasAudio: true, timeOffset: 0 } });
    d = applyCommand(d, { type: 'add_track', kind: 'video', id: 'tv' });
    d = applyCommand(d, { type: 'add_clip', clip: { type: 'media', id: 'm', assetId: 'v', start: 0, duration: 10, trackId: 'tv', anim: { x: [{ t: 0, v: 0 }, { t: 10, v: 1 }] } } });
    d = applyCommand(d, { type: 'add_clip', clip: { type: 'media', id: 'late', assetId: 'v', start: 12, duration: 2, trackId: 'tv' } });
    d = applyCommand(d, { type: 'speed_range', start: 4, end: 6, speed: 2, seed: 's' });
    expect(projectDuration(d)).toBeCloseTo(13);
    expect(d.clips.late.start).toBeCloseTo(11);
    const parts = clipsOnTrack(d, 'tv').filter((c) => c.id !== 'late') as MediaClip[];
    expect(parts.map((c) => [c.start, c.duration, c.speed, c.in].map((n) => Math.round(n * 100) / 100))).toEqual([[0, 4, 1, 0], [4, 1, 2, 4], [5, 4, 1, 6]]);
    // x was 0.5 at 5 s (middle of the range); the range now runs 4..5, so its middle is at 4.5 s
    expect(transformAt(parts[1], 4.5).x).toBeCloseTo(0.5);
    expect(transformAt(parts[2], 5).x).toBeCloseTo(0.6);
  });
});
