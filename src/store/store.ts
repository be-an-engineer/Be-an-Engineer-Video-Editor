import { create } from 'zustand';
import type { Transcript } from '../ai/captions';
import { createEditorDoc, type EditorDoc } from '../core/history';
import { newProject } from '../core/presets';
import type { Id } from '../core/types';
import type { AssetAnalysis } from '../media/analysis';

export interface Job {
  id: string;
  label: string;
  progress: number;
  detail?: string;
  cancel?: () => void;
}

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'ok';
  text: string;
}

export type MediaState = 'ready' | 'missing' | 'needs-permission';

export interface ThumbUrls {
  poster?: string;
  strip?: string;
  stripCount: number;
  frameW: number;
  frameH: number;
}

export type LeftTab = 'media' | 'audio' | 'text' | 'transcript' | 'agent';

export interface BridgeState {
  status: 'off' | 'connecting' | 'connected' | 'error';
  detail?: string;
  calls: number;
}

export interface State {
  ed: EditorDoc;
  selection: Id[];
  /** Pixels per second on the timeline. */
  zoom: number;
  playing: boolean;
  analyses: Record<Id, AssetAnalysis | undefined>;
  thumbs: Record<Id, ThumbUrls | undefined>;
  transcripts: Record<Id, Transcript | undefined>;
  media: Record<Id, MediaState>;
  jobs: Record<string, Job>;
  toasts: Toast[];
  leftTab: LeftTab;
  showSafeZones: boolean;
  bridge: BridgeState;
  exportOpen: boolean;
  booted: boolean;
  /** Voiceover in progress: timeline start and wall-clock start (ms). */
  recording: { start: number; since: number } | null;
  /** The browser offered to install the editor as an app. */
  installable: boolean;
}

export const useStore = create<State>(() => ({
  ed: createEditorDoc(newProject(`proj_${Date.now().toString(36)}`)),
  selection: [],
  zoom: 60,
  playing: false,
  analyses: {},
  thumbs: {},
  transcripts: {},
  media: {},
  jobs: {},
  toasts: [],
  leftTab: 'media',
  showSafeZones: true,
  bridge: { status: 'off', calls: 0 },
  exportOpen: false,
  booted: false,
  recording: null,
  installable: false,
}));

export const getState = useStore.getState;
export const setState = useStore.setState;
export const doc = () => useStore.getState().ed.doc;

let toastSeq = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastSeq;
  setState((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, text }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : 3500);
}

export function startJob(label: string, cancel?: () => void): { id: string; update: (p: number, detail?: string) => void; done: () => void } {
  const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  setState((s) => ({ jobs: { ...s.jobs, [id]: { id, label, progress: 0, cancel } } }));
  let last = 0;
  return {
    id,
    update: (progress, detail) => {
      const now = performance.now();
      if (now - last < 100 && progress < 1) return;
      last = now;
      setState((s) => (s.jobs[id] ? { jobs: { ...s.jobs, [id]: { ...s.jobs[id], progress, detail } } } : {}));
    },
    done: () =>
      setState((s) => {
        const jobs = { ...s.jobs };
        delete jobs[id];
        return { jobs };
      }),
  };
}
