// Music, sound effects, voiceover and the audio helpers around them
// (ducking under speech, fitting music to the video).

import { detectSilences } from '../ai/silence';
import { MUSIC_STYLES, renderMusic } from '../audio/music';
import { startRecording, type Recording } from '../audio/record';
import { renderSfx, SFX } from '../audio/sfx';
import { playPreview, previewKey, stopPreview, wavFile } from '../audio/wav';
import { randomSeed, type Command } from '../core/commands';
import { clipEnd, mergeRanges } from '../core/timeline';
import type { Asset, Id, MediaClip, Project } from '../core/types';
import { player } from '../render/player';
import { dispatch, select } from './actions';
import { envelopes } from './assistants';
import { importOne } from './media';
import { doc, getState, setState, startJob, toast } from './store';

export const isVoice = (a: Asset | undefined) => !!a && /^Voiceover/i.test(a.name);
export const isSfx = (a: Asset | undefined) => !!a && /\(sfx\)/i.test(a.name);
export const isMusic = (a: Asset | undefined) => !!a && /\(music\)/i.test(a.name);
/** Asset name without the generator's file suffixes. */
export const displayName = (a: Asset) => a.name.replace(/ \((music|sfx)\)\.wav$/i, '').replace(/\.wav$/i, '');

const trackKind = (d: Project, trackId: Id) => d.tracks.find((t) => t.id === trackId)?.kind;

/** End of the picture and text (what music should cover). */
export function contentEnd(d: Project = doc()): number {
  let end = 0;
  for (const c of Object.values(d.clips)) if (trackKind(d, c.trackId) !== 'audio') end = Math.max(end, clipEnd(c));
  return end;
}

/** Default music length: exactly the video, or 30 s on an empty project. */
export const musicSeconds = () => {
  const end = contentEnd();
  return end > 0.5 ? Math.round(end * 1000) / 1000 : 30;
};

/** Timeline ranges where someone is speaking: audio of video tracks plus voiceovers. */
export function speechRanges(d: Project = doc()): [number, number][] {
  const env = envelopes();
  const out: { start: number; end: number }[] = [];
  for (const c of Object.values(d.clips)) {
    if (c.type !== 'media') continue;
    const a = d.assets[c.assetId];
    const track = d.tracks.find((t) => t.id === c.trackId);
    if (!a?.hasAudio || !track || track.muted) continue;
    if (!(track.kind === 'video' || isVoice(a))) continue;
    const toTl = (x: number) => c.start + (x - c.in) / c.speed;
    const e = env[a.id];
    const srcEnd = c.in + c.duration * c.speed;
    if (!e) {
      out.push({ start: c.start, end: clipEnd(c) });
      continue;
    }
    let cur = c.in;
    for (const s of detectSilences(e, c.in, srcEnd, { thresholdDb: 'auto', minSilence: 0.6, padding: 0.05 })) {
      if (s.start > cur) out.push({ start: toTl(cur), end: toTl(s.start) });
      cur = Math.max(cur, s.end);
    }
    if (srcEnd > cur + 0.05) out.push({ start: toTl(cur), end: toTl(srcEnd) });
  }
  return mergeRanges(out.filter((r) => r.end - r.start > 0.08), 0.5).map((r) => [r.start, r.end]);
}

/** Music beds: media clips on audio tracks that are not voiceovers or effects. */
function musicClips(d: Project, onlySelected: boolean): MediaClip[] {
  const sel = new Set(getState().selection);
  return Object.values(d.clips).filter((c): c is MediaClip => {
    if (c.type !== 'media' || trackKind(d, c.trackId) !== 'audio') return false;
    const a = d.assets[c.assetId];
    if (isVoice(a) || isSfx(a)) return false;
    return !onlySelected || sel.has(c.id);
  });
}

export function duckMusic(level = 0.3, quiet = false): number {
  const d = doc();
  const selected = musicClips(d, true);
  const targets = selected.length ? selected : musicClips(d, false);
  if (!targets.length) {
    if (!quiet) toast('Add music to an audio track first', 'info');
    return 0;
  }
  const ranges = speechRanges(d);
  if (!ranges.length) {
    if (!quiet) toast('No speech found to duck under', 'info');
    return 0;
  }
  dispatch({
    type: 'batch',
    label: 'Duck music under voice',
    commands: targets.map((c) => ({ type: 'update_clip' as const, clipId: c.id, patch: { duck: { level, ranges } } })),
  });
  if (!quiet) toast(`Music ducks under ${ranges.length} speech section${ranges.length === 1 ? '' : 's'}`, 'ok');
  return targets.length;
}

export function unduck(clipId: Id) {
  dispatch({ type: 'update_clip', clipId, patch: { duck: null } }, { label: 'Turn off ducking' });
}

export function fitToVideo(clipId: Id) {
  const d = doc();
  const c = d.clips[clipId];
  if (!c || c.type !== 'media') return;
  const end = contentEnd(d);
  if (end <= c.start + 0.1) return toast('Nothing on the video tracks to fit to', 'info');
  const a = d.assets[c.assetId];
  const max = (a.duration - c.in) / c.speed;
  const duration = Math.min(max, end - c.start);
  dispatch({ type: 'update_clip', clipId, patch: { duration, fadeOut: Math.min(2, duration * 0.2) } }, { label: 'Fit to video' });
  if (max < end - c.start - 0.05) toast('The track is shorter than the video — generate one at full length in Audio', 'info');
}

// ── music ─────────────────────────────────────────────────────────────────
const previewCache = new Map<string, AudioBuffer>();

export async function togglePreviewMusic(styleId: string, seed: number) {
  const key = `music:${styleId}:${seed}`;
  if (previewKey() === key) return stopPreview();
  let buf = previewCache.get(key);
  if (!buf) {
    buf = await renderMusic(styleId, 12, seed, true);
    previewCache.set(key, buf);
  }
  playPreview(buf, key);
}

export async function addMusic(styleId: string, seed: number) {
  stopPreview();
  const style = MUSIC_STYLES.find((s) => s.id === styleId)!;
  const seconds = musicSeconds();
  const job = startJob(`Composing ${style.name}`);
  let buf: AudioBuffer;
  try {
    buf = await renderMusic(styleId, seconds, seed);
  } catch (e) {
    toast(`Could not render music: ${e instanceof Error ? e.message : e}`, 'error');
    return;
  } finally {
    job.done();
  }
  const variant = seed > 1 ? ` v${seed}` : '';
  const assetId = await importOne({ file: wavFile(buf, `${style.name}${variant} (music)`) }, `Adding ${style.name}`);
  if (!assetId) return;
  const clipId = `clip_music_${randomSeed()}`;
  const ranges = speechRanges();
  const cmds: Command[] = [{ type: 'add_clip', clip: { type: 'media', id: clipId, assetId, start: 0, volume: 0.5 } }];
  if (ranges.length) cmds.push({ type: 'update_clip', clipId, patch: { duck: { level: 0.3, ranges } } });
  const r = dispatch({ type: 'batch', label: `Add music: ${style.name}`, commands: cmds });
  if (r.ok) {
    select([clipId]);
    toast(`${style.name} added${ranges.length ? ' · lowers itself under speech' : ''}`, 'ok');
  }
}

// ── sound effects ────────────────────────────────────────────────────────
const sfxCache = new Map<string, AudioBuffer>();
async function sfxBuffer(id: string) {
  let b = sfxCache.get(id);
  if (!b) {
    b = await renderSfx(id);
    sfxCache.set(id, b);
  }
  return b;
}

export async function previewSfx(id: string) {
  playPreview(await sfxBuffer(id), `sfx:${id}`);
}

export async function addSfx(id: string) {
  const fx = SFX.find((s) => s.id === id)!;
  const at = player.time;
  const assetId = await importOne({ file: wavFile(await sfxBuffer(id), `${fx.name} (sfx)`) }, `Adding ${fx.name}`);
  if (!assetId) return;
  const clipId = `clip_sfx_${randomSeed()}`;
  const r = dispatch({ type: 'add_clip', clip: { type: 'media', id: clipId, assetId, start: at, volume: 0.8 } }, { label: `Sound: ${fx.name}` });
  if (r.ok) select([clipId]);
}

// ── voiceover ────────────────────────────────────────────────────────────
let recorder: Recording | null = null;

export const recordingLevel = () => recorder?.level() ?? 0;

export async function startVoiceover() {
  if (recorder) return;
  const n = Object.values(doc().assets).filter(isVoice).length + 1;
  try {
    recorder = await startRecording(`Voiceover ${n}`);
  } catch (e) {
    toast(`Microphone unavailable: ${e instanceof Error ? e.message : e}`, 'error');
    return;
  }
  stopPreview();
  setState({ recording: { start: player.time, since: Date.now() } });
  if (!player.playing) player.play();
}

export async function stopVoiceover() {
  const rec = recorder;
  const state = getState().recording;
  if (!rec || !state) return;
  recorder = null;
  player.pause();
  setState({ recording: null });
  let file: File;
  try {
    file = await rec.stop();
  } catch (e) {
    toast(`Recording failed: ${e instanceof Error ? e.message : e}`, 'error');
    return;
  }
  const assetId = await importOne({ file }, 'Saving voiceover');
  if (!assetId) return;
  const clipId = `clip_vo_${randomSeed()}`;
  const r = dispatch({ type: 'add_clip', clip: { type: 'media', id: clipId, assetId, start: state.start, volume: 1 } }, { label: 'Record voiceover' });
  if (!r.ok) return;
  select([clipId]);
  toast('Voiceover added', 'ok');
  // Keep existing ducked music in step with the new speech once its levels are read.
  if (Object.values(doc().clips).some((c) => c.type === 'media' && c.duck)) {
    const wait = () => (getState().analyses[assetId]?.envelope ? duckMusic(0.3, true) : setTimeout(wait, 300));
    wait();
  }
}

export function cancelVoiceover() {
  recorder?.cancel();
  recorder = null;
  player.pause();
  setState({ recording: null });
}
