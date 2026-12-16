// Importing, analysing and re-opening media; restoring the last session.

import { randomSeed } from '../core/commands';
import { createEditorDoc } from '../core/history';
import { newProject } from '../core/presets';
import type { Id, Project } from '../core/types';
import { computeEnvelope, computeThumbs, type AssetAnalysis } from '../media/analysis';
import { getFile, removeFile, setFile } from '../media/library';
import { forgetAsset, loadAnalysis, loadMedia, loadProject, loadTranscript, pruneOrphans, reopenMedia, saveAnalysis, saveMedia, saveProject } from '../media/persist';
import { probeFile } from '../media/probe';
import { player } from '../render/player';
import { addAssetToTimeline, dispatch, select } from './actions';
import { doc, getState, setState, startJob, toast, useStore, type ThumbUrls } from './store';

export interface IncomingFile {
  file: File;
  handle?: FileSystemFileHandle | null;
}

export const ACCEPT = 'video/*,audio/*,image/png,image/jpeg,image/webp,image/gif,.mov,.mkv,.m4a,.flac';

/** Import one file as an asset (no timeline placement). Returns the asset id, or null on failure. */
export async function importOne({ file, handle }: IncomingFile, label = `Importing ${file.name}`): Promise<Id | null> {
  const id = `asset_${randomSeed()}`;
  const job = startJob(label);
  try {
    const asset = await probeFile(file, id);
    setFile(id, file);
    await saveMedia(id, file, handle).catch(() => toast(`${file.name} imported, but could not be remembered for next time`, 'error'));
    const r = dispatch({ type: 'add_asset', asset });
    if (!r.ok) return null;
    setState((s) => ({ media: { ...s.media, [id]: 'ready' } }));
    void analyzeAsset(id);
    return id;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
    return null;
  } finally {
    job.done();
  }
}

export async function importFiles(items: IncomingFile[]) {
  const wasEmpty = Object.keys(doc().clips).length === 0;
  let firstVideo: Id | null = null;
  for (const item of items) {
    const id = await importOne(item);
    if (id && !firstVideo && doc().assets[id]?.kind === 'video') firstVideo = id;
  }
  if (wasEmpty && firstVideo) addAssetToTimeline(firstVideo, 0);
}

/** Pick files with the File System Access API so they can be re-opened after a reload. */
export async function pickFiles(): Promise<IncomingFile[] | null> {
  if (!window.showOpenFilePicker) return null;
  try {
    const handles = await window.showOpenFilePicker({
      multiple: true,
      types: [{ description: 'Video, audio and images', accept: { 'video/*': ['.mp4', '.mov', '.webm', '.mkv', '.m4v'], 'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus'], 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'] } }],
    });
    return Promise.all(handles.map(async (h) => ({ file: await h.getFile(), handle: h })));
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return [];
    return null;
  }
}

/** Collect drops synchronously: DataTransfer items die when the event handler returns. */
export function filesFromDrop(dt: DataTransfer): Promise<IncomingFile[]> {
  const items = [...dt.items].filter((i) => i.kind === 'file');
  const jobs = items.map((item) => {
    const file = item.getAsFile();
    const handleP = item.getAsFileSystemHandle?.() ?? Promise.resolve(null);
    return handleP
      .then((h) => ({ file: file!, handle: h && h.kind === 'file' ? (h as FileSystemFileHandle) : null }))
      .catch(() => ({ file: file!, handle: null }));
  });
  return Promise.all(jobs).then((r) => r.filter((x) => x.file));
}

function setThumbs(id: Id, a: AssetAnalysis) {
  const old = getState().thumbs[id];
  if (old?.poster) URL.revokeObjectURL(old.poster);
  if (old?.strip) URL.revokeObjectURL(old.strip);
  const t: ThumbUrls | undefined = a.thumbs
    ? {
        poster: URL.createObjectURL(a.thumbs.poster),
        strip: a.thumbs.strip ? URL.createObjectURL(a.thumbs.strip) : undefined,
        stripCount: a.thumbs.stripCount,
        frameW: a.thumbs.frameW,
        frameH: a.thumbs.frameH,
      }
    : undefined;
  setState((s) => ({ analyses: { ...s.analyses, [id]: a }, thumbs: { ...s.thumbs, [id]: t } }));
}

export async function analyzeAsset(id: Id) {
  const asset = doc().assets[id];
  if (!asset || !getFile(id)) return;
  const job = startJob(`Analysing ${asset.name}`);
  try {
    const thumbs = await computeThumbs(id, asset).catch((e) => {
      console.warn('thumbnails failed', e);
      return null;
    });
    setThumbs(id, { envelope: null, thumbs });
    const envelope = await computeEnvelope(id, asset, (f) => job.update(f, 'Reading audio levels'));
    const a: AssetAnalysis = { envelope, thumbs };
    setThumbs(id, a);
    await saveAnalysis(id, a);
  } catch (e) {
    toast(`Could not analyse ${asset.name}: ${e instanceof Error ? e.message : e}`, 'error');
  } finally {
    job.done();
  }
}

export async function removeAsset(id: Id) {
  const r = dispatch({ type: 'remove_asset', assetId: id });
  if (!r.ok) return;
  removeFile(id);
  await forgetAsset(id);
  setState((s) => {
    const media = { ...s.media };
    delete media[id];
    return { media };
  });
}

/** Restore the last project and re-open its media where the browser still allows it. */
export async function boot() {
  try {
    const saved = await loadProject();
    if (saved?.schema === 1) {
      setState({ ed: createEditorDoc(saved) });
      await restoreMedia(saved);
    }
  } catch (e) {
    console.error(e);
    toast('Could not restore the last project', 'error');
  }
  setState({ booted: true });
  startAutosave();
}

async function restoreMedia(p: Project) {
  const media: Record<Id, 'ready' | 'missing' | 'needs-permission'> = {};
  for (const id of Object.keys(p.assets)) {
    const rec = await loadMedia(id).catch(() => undefined);
    const r = rec ? await reopenMedia(rec, false) : null;
    if (r instanceof File) {
      setFile(id, r);
      media[id] = 'ready';
    } else media[id] = r === 'prompt' ? 'needs-permission' : 'missing';
    const a = await loadAnalysis(id).catch(() => undefined);
    if (a) setThumbs(id, a);
    else if (media[id] === 'ready') void analyzeAsset(id);
    const t = await loadTranscript(id).catch(() => undefined);
    if (t) setState((s) => ({ transcripts: { ...s.transcripts, [id]: t } }));
  }
  setState({ media });
}

/** Needs a click: browsers only grant file access again from a user gesture. */
export async function reconnectMedia() {
  const states = { ...getState().media };
  for (const [id, st] of Object.entries(states)) {
    if (st !== 'needs-permission') continue;
    const rec = await loadMedia(id);
    const r = rec ? await reopenMedia(rec, true) : null;
    if (r instanceof File) {
      setFile(id, r);
      states[id] = 'ready';
      if (!getState().analyses[id]) void analyzeAsset(id);
    } else states[id] = 'missing';
  }
  setState({ media: states });
  player.invalidate();
}

/** Point a missing asset at a file on disk. */
export async function relinkAsset(id: Id, item: IncomingFile) {
  const asset = doc().assets[id];
  if (!asset) return;
  if (item.file.size !== asset.size) toast(`${item.file.name} is not the same size as the original ${asset.name}; using it anyway`, 'info');
  setFile(id, item.file);
  await saveMedia(id, item.file, item.handle);
  setState((s) => ({ media: { ...s.media, [id]: 'ready' } }));
  if (!getState().analyses[id]?.envelope) void analyzeAsset(id);
}

let saveTimer = 0;
function startAutosave() {
  let last = getState().ed.doc;
  useStore.subscribe((s) => {
    const d = s.ed.doc;
    if (d === last) return;
    last = d;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveProject(d).catch(() => toast('Autosave failed — is browser storage full?', 'error'));
    }, 500);
  });
}

export async function newProjectAction() {
  for (const id of Object.keys(doc().assets)) removeFile(id);
  const p = newProject(`proj_${Date.now().toString(36)}`);
  setState({ ed: createEditorDoc(p), selection: [], analyses: {}, thumbs: {}, transcripts: {}, media: {} });
  select([]);
  player.seek(0);
  await saveProject(p);
  await pruneOrphans(p);
}

export function downloadProjectFile() {
  const d = doc();
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${d.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}.beproj.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function openProjectFile(file: File) {
  try {
    const p = JSON.parse(await file.text()) as Project;
    if (p.schema !== 1 || !p.tracks || !p.clips) throw new Error('Not a Be an Engineer project file');
    for (const id of Object.keys(doc().assets)) removeFile(id);
    setState({ ed: createEditorDoc(p), selection: [], analyses: {}, thumbs: {}, transcripts: {}, media: {} });
    await restoreMedia(p);
    toast(`Opened ${p.name}. Relink any media marked missing.`, 'ok');
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  }
}
