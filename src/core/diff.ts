import type { Clip, Id, Project } from './types';

export interface TimelineDiff {
  added: Clip[];
  removed: Clip[];
  modified: { before: Clip; after: Clip }[];
  /** Quick lookup for the timeline: clip id -> change kind. */
  status: Map<Id, 'added' | 'modified'>;
  tracksChanged: boolean;
  canvasChanged: boolean;
  tacksChanged: number;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Clip-level diff of `after` against `before` (green added, red removed, yellow modified). */
export function diffProjects(before: Project, after: Project): TimelineDiff {
  const added: Clip[] = [];
  const removed: Clip[] = [];
  const modified: { before: Clip; after: Clip }[] = [];
  const status = new Map<Id, 'added' | 'modified'>();
  for (const [id, c] of Object.entries(after.clips)) {
    const prev = before.clips[id];
    if (!prev) {
      added.push(c);
      status.set(id, 'added');
    } else if (!same(prev, c)) {
      modified.push({ before: prev, after: c });
      status.set(id, 'modified');
    }
  }
  for (const [id, c] of Object.entries(before.clips)) if (!after.clips[id]) removed.push(c);
  let tacksChanged = 0;
  const tackIds = new Set([...Object.keys(before.tacks), ...Object.keys(after.tacks)]);
  for (const id of tackIds) if (!same(before.tacks[id], after.tacks[id])) tacksChanged++;
  return {
    added, removed, modified, status,
    tracksChanged: !same(before.tracks, after.tracks),
    canvasChanged: !same(before.canvas, after.canvas),
    tacksChanged,
  };
}

export function summarizeDiff(d: TimelineDiff): string {
  const parts = [];
  if (d.added.length) parts.push(`+${d.added.length} added`);
  if (d.removed.length) parts.push(`−${d.removed.length} removed`);
  if (d.modified.length) parts.push(`~${d.modified.length} changed`);
  if (d.tracksChanged) parts.push('tracks changed');
  if (d.canvasChanged) parts.push('format changed');
  if (d.tacksChanged) parts.push(`${d.tacksChanged} tack${d.tacksChanged === 1 ? '' : 's'}`);
  return parts.join(' · ') || 'no clip changes';
}
