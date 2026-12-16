// Built-in assistants. Each one acts like any external agent: it opens an
// agent session (undo locked, checkpoint taken), edits through the command
// protocol, and leaves the result in review for Approve all / Revert all.

import { captionsCommand, DEFAULT_CAPTION_OPTIONS, groupCaptions, isFiller, placeWords, wordsToTimelineRanges, type CaptionOptions, type TranscriptWord } from '../ai/captions';
import { cutRangesCommand, trackSilences, tracksForCut, type Envelope, type SilenceOptions } from '../ai/silence';
import { transcribeAsset } from '../ai/transcribe';
import { CAPTION_PRESETS, TACK_COLORS } from '../core/presets';
import { tackStatus } from '../core/tacks';
import { clipsOnTrack, formatTime } from '../core/timeline';
import type { Id } from '../core/types';
import { saveTranscript } from '../media/persist';
import { dispatch, runAsAgent } from './actions';
import { doc, getState, setState, startJob, toast } from './store';

export function envelopes(): Record<Id, Envelope | undefined> {
  const out: Record<Id, Envelope | undefined> = {};
  for (const [id, a] of Object.entries(getState().analyses)) out[id] = a?.envelope ?? undefined;
  return out;
}

/** The track a pacing edit should look at: the selected clip's, else the first track with speech. */
export function speechTrackId(): Id | null {
  const d = doc();
  const sel = getState().selection.map((id) => d.clips[id]).find((c) => c?.type === 'media');
  if (sel) return sel.trackId;
  for (const kind of ['video', 'audio'] as const) {
    for (const t of d.tracks) {
      if (t.kind !== kind) continue;
      if (clipsOnTrack(d, t.id).some((c) => c.type === 'media' && d.assets[c.assetId]?.hasAudio)) return t.id;
    }
  }
  return null;
}

function requireEnvelopes(trackId: Id): boolean {
  const d = doc();
  const env = envelopes();
  const missing = clipsOnTrack(d, trackId).filter((c) => c.type === 'media' && d.assets[c.assetId]?.hasAudio && !env[c.assetId]);
  if (missing.length) {
    toast('Still reading audio levels for this media — try again in a moment', 'error');
    return false;
  }
  return true;
}

export async function markSilences(opts: SilenceOptions, includeAudioTracks: boolean) {
  const trackId = speechTrackId();
  if (!trackId) return toast('Nothing with sound on the timeline yet', 'error');
  if (!requireEnvelopes(trackId)) return;
  await runAsAgent('Mark silences for review', () => {
    const d = doc();
    const found = trackSilences(d, trackId, envelopes(), opts);
    if (!found.length) return toast('No pauses found with these settings', 'info');
    const trackIds = tracksForCut(d, includeAudioTracks);
    dispatch(
      {
        type: 'create_tacks',
        tacks: found.map((s) => ({
          start: s.start, end: s.end, kind: 'suggestion' as const, color: TACK_COLORS.silence, author: 'agent' as const, trackId: null,
          text: `Pause ${(s.end - s.start).toFixed(1)} s at ${formatTime(s.start)}`,
          suggestion: { type: 'cut_range' as const, start: s.start, end: s.end, ...(trackIds ? { trackIds } : {}) },
        })),
      },
      { source: 'agent', label: `Marked ${found.length} pauses` },
    );
    toast(`Marked ${found.length} pauses. Review them in the Agent tab.`, 'ok');
  });
}

export async function removeSilences(opts: SilenceOptions, includeAudioTracks: boolean) {
  const trackId = speechTrackId();
  if (!trackId) return toast('Nothing with sound on the timeline yet', 'error');
  if (!requireEnvelopes(trackId)) return;
  await runAsAgent('Remove silences', () => {
    const d = doc();
    const found = trackSilences(d, trackId, envelopes(), opts);
    if (!found.length) return toast('No pauses found with these settings', 'info');
    const total = found.reduce((s, r) => s + r.end - r.start, 0);
    const r = dispatch(cutRangesCommand(found, tracksForCut(d, includeAudioTracks), `Remove ${found.length} pauses`), { source: 'agent' });
    if (r.ok) toast(`Cut ${found.length} pauses (${total.toFixed(1)} s). Approve or revert in the Agent tab.`, 'ok');
  });
}

let transcribing: AbortController | null = null;

export async function transcribe(assetId: Id, model: string, language: string) {
  const asset = doc().assets[assetId];
  if (!asset?.hasAudio) return toast('That media has no audio', 'error');
  if (transcribing) return toast('A transcription is already running', 'error');
  const ac = new AbortController();
  transcribing = ac;
  const job = startJob(`Transcribing ${asset.name}`, () => ac.abort());
  try {
    const t = await transcribeAsset(assetId, asset, getState().analyses[assetId]?.envelope ?? null, {
      model, language, signal: ac.signal, onProgress: (f, label) => job.update(f, label),
    });
    setState((s) => ({ transcripts: { ...s.transcripts, [assetId]: t } }));
    await saveTranscript(t);
    toast(`Transcribed ${t.words.length} words`, 'ok');
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') toast('Transcription cancelled');
    else toast(`Transcription failed: ${e instanceof Error ? e.message : e}`, 'error');
  } finally {
    transcribing = null;
    job.done();
  }
}

/** Remove words from the edit (text-based editing). User action, undoable as one step. */
export function deleteWords(assetId: Id, words: TranscriptWord[], includeAudioTracks = false) {
  const d = doc();
  const ranges = wordsToTimelineRanges(d, assetId, words);
  if (!ranges.length) return;
  const label = words.length === 1 ? `Delete “${words[0].text}”` : `Delete ${words.length} words`;
  dispatch(cutRangesCommand(ranges, tracksForCut(d, includeAudioTracks), label));
}

export async function removeFillers(assetId: Id, includeAudioTracks = false) {
  const t = getState().transcripts[assetId];
  if (!t) return toast('Transcribe first', 'error');
  const fillers = t.words.filter((w) => isFiller(w.text));
  if (!fillers.length) return toast('No filler words found (Whisper often leaves them out of the transcript)', 'info');
  await runAsAgent('Remove filler words', () => {
    const d = doc();
    const ranges = wordsToTimelineRanges(d, assetId, fillers);
    if (!ranges.length) return toast('The filler words are already cut', 'info');
    dispatch(cutRangesCommand(ranges, tracksForCut(d, includeAudioTracks), `Remove ${ranges.length} fillers`), { source: 'agent' });
  });
}

export async function generateCaptions(assetId: Id, presetId: string, opts: CaptionOptions = DEFAULT_CAPTION_OPTIONS) {
  const t = getState().transcripts[assetId];
  if (!t) return toast('Transcribe first', 'error');
  const preset = CAPTION_PRESETS.find((p) => p.id === presetId) ?? CAPTION_PRESETS[0];
  await runAsAgent('Generate captions', () => {
    const d = doc();
    const chunks = groupCaptions(placeWords(d, assetId, t.words), opts);
    if (!chunks.length) return toast('None of the transcribed words are on the timeline', 'error');
    const r = dispatch(captionsCommand(d, chunks, preset), { source: 'agent' });
    if (r.ok) toast(`Added ${chunks.length} captions`, 'ok');
  });
}

/** Restyle every caption on the Captions track. */
export function restyleCaptions(presetId: string) {
  const preset = CAPTION_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  const d = doc();
  const caps = Object.values(d.clips).filter((c) => c.type === 'text' && c.role === 'caption');
  if (!caps.length) return toast('No captions yet', 'info');
  dispatch({
    type: 'batch', label: `Caption style: ${preset.label}`,
    commands: caps.map((c) => ({ type: 'update_clip' as const, clipId: c.id, patch: { style: { ...preset.style }, transform: { y: preset.y } } })),
  });
}

export function openSuggestions() {
  const d = doc();
  return Object.values(d.tacks).filter((t) => t.suggestion && tackStatus(d, t) === 'open');
}
