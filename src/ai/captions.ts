// Transcript-driven editing: map words from source time to the timeline,
// group them into short captions, find filler words, and turn word deletions
// into timeline cuts.

import type { Command } from '../core/commands';
import { CAPTION_PRESETS, type CaptionPreset } from '../core/presets';
import { mergeRanges, timelineSpansForSource } from '../core/timeline';
import type { Id, Project, Word } from '../core/types';
import type { Range } from './silence';

/** A transcribed word in source-file seconds. */
export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  assetId: Id;
  model: string;
  language: string;
  words: TranscriptWord[];
  createdAt: number;
}

export interface PlacedWord extends TranscriptWord {
  /** Index in the transcript. */
  index: number;
}

/** Words that are still on the timeline, in timeline seconds. Words more than half cut away are dropped. */
export function placeWords(doc: Project, assetId: Id, words: TranscriptWord[]): PlacedWord[] {
  const out: PlacedWord[] = [];
  words.forEach((w, index) => {
    const len = Math.max(0.01, w.end - w.start);
    const spans = timelineSpansForSource(doc, assetId, w.start, w.end);
    if (!spans.length) return;
    let best = spans[0];
    let covered = 0;
    for (const s of spans) {
      const clip = doc.clips[s.clipId];
      covered += (s.end - s.start) * (clip?.type === 'media' ? clip.speed : 1);
      if (s.end - s.start > best.end - best.start) best = s;
    }
    if (covered / len < 0.5) return;
    out.push({ text: w.text, start: best.start, end: best.end, index });
  });
  return out.sort((a, b) => a.start - b.start);
}

export interface CaptionChunk {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export interface CaptionOptions {
  maxWords: number;
  maxDuration: number;
  /** A pause longer than this starts a new caption. */
  maxGap: number;
}

export const DEFAULT_CAPTION_OPTIONS: CaptionOptions = { maxWords: 3, maxDuration: 1.6, maxGap: 0.45 };

const endsSentence = (t: string) => /[.!?…]["')\]]?$/.test(t.trim());
const endsClause = (t: string) => /[,;:]["')\]]?$/.test(t.trim());

export function groupCaptions(words: PlacedWord[], opts: CaptionOptions = DEFAULT_CAPTION_OPTIONS): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let cur: PlacedWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const start = cur[0].start;
    const end = Math.max(cur[cur.length - 1].end, start + 0.25);
    chunks.push({
      start, end,
      text: cur.map((w) => w.text.trim()).join(' '),
      words: cur.map((w) => ({ text: w.text.trim(), start: w.start - start, end: w.end - start })),
    });
    cur = [];
  };
  for (const w of words) {
    if (!w.text.trim()) continue;
    if (cur.length) {
      const first = cur[0];
      const last = cur[cur.length - 1];
      if (cur.length >= opts.maxWords || w.end - first.start > opts.maxDuration || w.start - last.end > opts.maxGap || endsSentence(last.text) || (endsClause(last.text) && cur.length >= 2)) flush();
    }
    cur.push(w);
  }
  flush();
  // Close tiny gaps so captions don't blink between words, and never overlap.
  for (let i = 0; i < chunks.length - 1; i++) {
    const a = chunks[i];
    const b = chunks[i + 1];
    if (b.start - a.end < 0.3) a.end = b.start;
    if (a.end > b.start) a.end = b.start;
  }
  return chunks.filter((c) => c.end - c.start >= 0.05);
}

/** Replace the caption track's contents with fresh captions. */
export function captionsCommand(doc: Project, chunks: CaptionChunk[], preset: CaptionPreset = CAPTION_PRESETS[0]): Command {
  const existing = doc.tracks.find((t) => t.kind === 'text' && t.name === 'Captions');
  const commands: Command[] = [];
  let trackId: Id;
  if (existing) {
    trackId = existing.id;
    const old = Object.values(doc.clips).filter((c) => c.trackId === trackId).map((c) => c.id);
    if (old.length) commands.push({ type: 'remove_clips', clipIds: old });
  } else {
    trackId = `track_captions_${Date.now().toString(36)}`;
    commands.push({ type: 'add_track', kind: 'text', name: 'Captions', id: trackId, index: 0 });
  }
  for (const c of chunks) {
    commands.push({
      type: 'add_clip',
      clip: {
        type: 'text', role: 'caption', trackId, start: c.start, duration: c.end - c.start, text: c.text, words: c.words,
        style: { ...preset.style }, transform: { y: preset.y },
      },
    });
  }
  return { type: 'batch', label: `Captions (${chunks.length})`, commands };
}

const FILLER = /^(u+m+|u+h+m*|e+r+m+|e+r|a+h+|h+m+|m+h*m+|e+h+|e+m+)$/i;

export function isFiller(text: string): boolean {
  return FILLER.test(text.trim().replace(/[^\p{L}]/gu, ''));
}

/** Timeline ranges where the given transcript words appear (merged). */
export function wordsToTimelineRanges(doc: Project, assetId: Id, words: TranscriptWord[]): Range[] {
  const ranges: Range[] = [];
  for (const w of words) for (const s of timelineSpansForSource(doc, assetId, w.start, w.end)) ranges.push({ start: s.start, end: s.end });
  return mergeRanges(ranges, 0.02);
}
