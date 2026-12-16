// Local persistence in IndexedDB: the project JSON, a handle (or copy) of
// each media file, and derived analysis (envelopes, thumbnails, transcripts).
// File System Access handles let us re-open multi-GB originals after a
// reload without copying them into browser storage.

import { createStore, del, get, keys, set } from 'idb-keyval';
import type { Transcript } from '../ai/captions';
import type { Id, Project } from '../core/types';
import type { AssetAnalysis } from './analysis';

const store = createStore('be-an-engineer-editor', 'kv');

/** Files under this size are copied into IndexedDB when no handle is available. */
const COPY_LIMIT = 1024 * 1024 * 1024;

export const saveProject = (p: Project) => set('project:current', p, store);
export const loadProject = () => get<Project>('project:current', store);

export type MediaRecord = { handle: FileSystemFileHandle } | { file: File };

export async function saveMedia(id: Id, file: File, handle?: FileSystemFileHandle | null) {
  if (handle) return set(`media:${id}`, { handle } satisfies MediaRecord, store);
  if (file.size <= COPY_LIMIT) return set(`media:${id}`, { file } satisfies MediaRecord, store);
}

export const loadMedia = (id: Id) => get<MediaRecord>(`media:${id}`, store);

export const saveAnalysis = (id: Id, a: AssetAnalysis) => set(`analysis:${id}`, a, store);
export const loadAnalysis = (id: Id) => get<AssetAnalysis>(`analysis:${id}`, store);

export const saveTranscript = (t: Transcript) => set(`transcript:${t.assetId}`, t, store);
export const loadTranscript = (id: Id) => get<Transcript>(`transcript:${id}`, store);

export async function forgetAsset(id: Id) {
  await Promise.all([del(`media:${id}`, store), del(`analysis:${id}`, store), del(`transcript:${id}`, store)]);
}

/** Drop media, analysis and transcripts that no asset in the project refers to. */
export async function pruneOrphans(p: Project) {
  const all = (await keys(store)) as string[];
  const live = new Set(Object.keys(p.assets));
  await Promise.all(
    all
      .filter((k) => /^(media|analysis|transcript):/.test(k) && !live.has(k.slice(k.indexOf(':') + 1)))
      .map((k) => del(k, store)),
  );
}

/** Try to get the file back without a user gesture; 'prompt' means we must ask. */
export async function reopenMedia(rec: MediaRecord, ask: boolean): Promise<File | 'prompt' | null> {
  if ('file' in rec) return rec.file;
  const h = rec.handle;
  try {
    let perm = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted';
    if (perm === 'prompt' && ask) perm = (await h.requestPermission?.({ mode: 'read' })) ?? 'denied';
    if (perm === 'granted') return await h.getFile();
    return perm === 'prompt' ? 'prompt' : null;
  } catch {
    return null;
  }
}
