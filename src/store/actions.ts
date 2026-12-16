// Every edit funnels through dispatch() into the shared command protocol.

import { CommandError, randomSeed, type Command } from '../core/commands';
import {
  approveReview, beginAgentSession, endAgentSession, execute, HistoryLockedError, redo, revertReview, undo, unlockSession, type Source,
} from '../core/history';
import { CAPTION_PRESETS, FORMAT_PRESETS, TITLE_STYLE } from '../core/presets';
import { tackStatus } from '../core/tacks';
import { clipEnd, clipsOnTrack, findFreeTrack, isActiveAt, projectDuration, trackEnd, trackKindForAsset } from '../core/timeline';
import type { Id, PresetId } from '../core/types';
import { player } from '../render/player';
import { doc, getState, setState, toast } from './store';

export interface DispatchResult {
  ok: boolean;
  error?: string;
}

export function dispatch(cmd: Command, opts: { source?: Source; label?: string; quiet?: boolean } = {}): DispatchResult {
  try {
    const ed = execute(getState().ed, cmd, opts.source ?? 'user', opts.label);
    setState({ ed });
    // Drop selections that no longer exist.
    const sel = getState().selection.filter((id) => ed.doc.clips[id]);
    if (sel.length !== getState().selection.length) setState({ selection: sel });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!opts.quiet) toast(msg, 'error');
    if (!(e instanceof CommandError)) console.error(e);
    return { ok: false, error: msg };
  }
}

export function undoEdit(source: Source = 'user') {
  try {
    setState({ ed: undo(getState().ed, source) });
  } catch (e) {
    if (e instanceof HistoryLockedError) toast(e.message, 'error');
    else throw e;
  }
}

export function redoEdit(source: Source = 'user') {
  try {
    setState({ ed: redo(getState().ed, source) });
  } catch (e) {
    if (e instanceof HistoryLockedError) toast(e.message, 'error');
    else throw e;
  }
}

export const session = {
  begin(reason: string) {
    setState({ ed: beginAgentSession(getState().ed, reason) });
  },
  end() {
    setState({ ed: endAgentSession(getState().ed) });
  },
  unlock() {
    setState({ ed: unlockSession(getState().ed) });
  },
  approve() {
    setState({ ed: approveReview(getState().ed) });
    toast('Agent changes approved', 'ok');
  },
  revert() {
    setState({ ed: revertReview(getState().ed) });
    toast('Agent changes reverted', 'ok');
  },
};

/** Run a built-in assistant as an agent: checkpoint, lock undo, edit, then hand over for review. */
export async function runAsAgent<T>(reason: string, work: () => Promise<T> | T): Promise<T | undefined> {
  if (getState().ed.session) {
    toast(`Another agent session is running: ${getState().ed.session!.reason}`, 'error');
    return undefined;
  }
  session.begin(reason);
  try {
    return await work();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
    return undefined;
  } finally {
    session.end();
  }
}

// ---------------------------------------------------------------------------

export function select(ids: Id[]) {
  setState({ selection: ids });
  player.selectedId = ids.length === 1 ? ids[0] : null;
  player.invalidate();
}

export function setPreset(id: PresetId) {
  const p = FORMAT_PRESETS.find((x) => x.id === id);
  if (!p) return;
  dispatch({ type: 'set_canvas', canvas: { width: p.width, height: p.height, preset: p.id } }, { label: `Format: ${p.label} ${p.ratio}` });
}

/** Put an asset on the timeline: video appends to the main track, audio and images land at the playhead. */
export function addAssetToTimeline(assetId: Id, at?: number, trackId?: Id) {
  const d = doc();
  const asset = d.assets[assetId];
  if (!asset) return;
  const kind = trackKindForAsset(asset);
  const duration = asset.kind === 'image' ? 5 : asset.duration;
  const main = d.tracks.find((t) => t.kind === 'video');
  let start = at ?? (asset.kind === 'video' && main ? trackEnd(d, main.id) : player.time);
  start = Math.max(0, start);
  const target = trackId ?? findFreeTrack(d, kind, start, duration, kind === 'video' ? main?.id : undefined) ?? undefined;
  const r = dispatch({ type: 'add_clip', clip: { type: 'media', assetId, start, ...(target ? { trackId: target } : {}) } });
  if (r.ok) {
    const added = Object.values(doc().clips).find((c) => c.type === 'media' && c.assetId === assetId && Math.abs(c.start - start) < 1e-6);
    if (added) select([added.id]);
  }
}

export function addText(text = 'Bad advice that works in production.', role: 'title' | 'caption' = 'title') {
  const d = doc();
  const start = player.time;
  const duration = 3;
  const track = findFreeTrack(d, 'text', start, duration) ?? undefined;
  const style = role === 'caption' ? CAPTION_PRESETS[0].style : TITLE_STYLE;
  const r = dispatch({ type: 'add_clip', clip: { type: 'text', text, role, start, duration, style, ...(track ? { trackId: track } : {}) } });
  if (r.ok) {
    const added = Object.values(doc().clips).find((c) => c.type === 'text' && Math.abs(c.start - start) < 1e-6 && c.text === text);
    if (added) select([added.id]);
  }
}

/** A camera over the whole timeline, on a new video track on top of the visual tracks (text tracks stay above it). */
export function addCamera() {
  const d = doc();
  const firstVideo = d.tracks.findIndex((t) => t.kind === 'video');
  const index = firstVideo >= 0 ? firstVideo : 0;
  const seed = randomSeed();
  const trackId = `track_${seed}_cam`;
  const r = dispatch({
    type: 'batch', label: 'Add camera', commands: [
      { type: 'add_track', kind: 'video', name: 'Camera', index, id: trackId },
      { type: 'add_clip', clip: { type: 'camera', start: 0, duration: Math.max(1, projectDuration(d)), trackId } },
    ],
  });
  if (r.ok) {
    const added = Object.values(doc().clips).find((c) => c.type === 'camera' && c.trackId === trackId);
    if (added) select([added.id]);
  }
}

/** Split selected clips at the playhead; with nothing selected, split everything under it. */
export function splitAtPlayhead() {
  const d = doc();
  const t = player.time;
  const locked = new Set(d.tracks.filter((x) => x.locked).map((x) => x.id));
  const under = Object.values(d.clips).filter((c) => !locked.has(c.trackId) && isActiveAt(c, t) && t > c.start + 0.02 && t < clipEnd(c) - 0.02);
  const sel = new Set(getState().selection);
  const targets = under.some((c) => sel.has(c.id)) ? under.filter((c) => sel.has(c.id)) : under;
  if (!targets.length) return;
  dispatch({ type: 'batch', label: 'Split', commands: targets.map((c) => ({ type: 'split_clip' as const, clipId: c.id, at: t })) });
}

export function deleteSelection(ripple = false) {
  const ids = getState().selection.filter((id) => doc().clips[id]);
  if (!ids.length) return;
  dispatch({ type: 'remove_clips', clipIds: ids, ripple });
  select([]);
}

export function duplicateSelection() {
  const d = doc();
  const cmds: Command[] = [];
  for (const id of getState().selection) {
    const c = d.clips[id];
    if (!c) continue;
    const start = Math.max(clipEnd(c), ...clipsOnTrack(d, c.trackId).filter((x) => x.start >= c.start).map(clipEnd));
    if (c.type === 'media') {
      cmds.push({ type: 'add_clip', clip: { type: 'media', assetId: c.assetId, start, duration: c.duration, in: c.in, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut, transform: c.transform, effects: c.effects, trackId: c.trackId, anim: c.anim } });
    } else if (c.type === 'camera') {
      cmds.push({ type: 'add_clip', clip: { type: 'camera', start, duration: c.duration, transform: c.transform, trackId: c.trackId, anim: c.anim } });
    } else {
      cmds.push({ type: 'add_clip', clip: { type: 'text', text: c.text, start, duration: c.duration, words: c.words, role: c.role, style: c.style, transform: c.transform, trackId: c.trackId, anim: c.anim } });
    }
  }
  if (cmds.length) dispatch({ type: 'batch', label: 'Duplicate', commands: cmds });
}

/** Change speed keeping the source span, pushing later clips on the track along. */
export function setClipSpeed(clipId: Id, speed: number) {
  const d = doc();
  const c = d.clips[clipId];
  if (!c || c.type !== 'media') return;
  speed = Math.min(16, Math.max(0.1, speed));
  const span = c.duration * c.speed;
  const asset = d.assets[c.assetId];
  const newDur = asset.kind === 'image' ? c.duration : span / speed;
  const delta = newDur - c.duration;
  const cmds: Command[] = [];
  if (delta > 0) cmds.push({ type: 'ripple_shift', from: clipEnd(c) - 1e-6, delta, trackIds: [c.trackId] });
  cmds.push({ type: 'update_clip', clipId, patch: { speed, duration: newDur } });
  if (delta < 0) cmds.push({ type: 'ripple_shift', from: clipEnd(c) - 1e-6, delta, trackIds: [c.trackId] });
  dispatch({ type: 'batch', label: `Speed ${speed}×`, commands: cmds });
}

export function applyTackSuggestion(tackId: Id) {
  const t = doc().tacks[tackId];
  if (!t?.suggestion) return;
  const r = dispatch(t.suggestion, { label: `Apply: ${t.text.slice(0, 40)}` });
  if (r.ok && doc().tacks[tackId]) dispatch({ type: 'update_tack', tackId, patch: { resolved: true } });
}

export function applyAllSuggestions() {
  const d = doc();
  const tacks = Object.values(d.tacks).filter((t) => t.suggestion && tackStatus(d, t) === 'open');
  if (!tacks.length) return;
  // Latest first so earlier time ranges stay put.
  tacks.sort((a, b) => b.start - a.start);
  dispatch({ type: 'batch', label: `Apply ${tacks.length} suggestions`, commands: tacks.map((t) => t.suggestion!) });
}
