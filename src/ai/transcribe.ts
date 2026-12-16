// Local transcription with word-level timestamps. Long audio is cut into
// windows of ≤28 s at the quietest moment near each boundary (so words are
// not sliced in half), each window goes through Whisper, and timestamps are
// shifted back onto the source timeline.

import type { Asset, Id } from '../core/types';
import { extractPcm16k } from '../media/analysis';
import type { Transcript, TranscriptWord } from './captions';
import type { Envelope } from './silence';

export const WHISPER_MODELS = [
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Tiny — fastest, rough' },
  { id: 'onnx-community/whisper-base_timestamped', label: 'Base — good English' },
  { id: 'onnx-community/whisper-small_timestamped', label: 'Small — best for other languages (large download)' },
] as const;

export const LANGUAGES: [string, string][] = [
  ['', 'Auto-detect'], ['english', 'English'], ['croatian', 'Croatian'], ['serbian', 'Serbian'], ['bosnian', 'Bosnian'],
  ['slovenian', 'Slovenian'], ['german', 'German'], ['french', 'French'], ['spanish', 'Spanish'], ['italian', 'Italian'],
  ['portuguese', 'Portuguese'], ['dutch', 'Dutch'], ['polish', 'Polish'],
];

const SR = 16000;
const MAX_WINDOW = 28;
const MIN_WINDOW = 18;

export interface Window {
  start: number;
  end: number;
}

/** Split [0, duration) into ≤28 s windows, cutting at the quietest 100 ms in the last 10 s of each. */
export function planWindows(duration: number, env: Envelope | null): Window[] {
  const out: Window[] = [];
  let s = 0;
  while (s < duration - 0.05) {
    if (duration - s <= MAX_WINDOW) {
      out.push({ start: s, end: duration });
      break;
    }
    let cut = s + MAX_WINDOW;
    if (env) {
      const a = Math.floor((s + MIN_WINDOW) * env.rate);
      const b = Math.floor((s + MAX_WINDOW) * env.rate);
      let best = Infinity;
      for (let i = a; i < b - 10 && i + 10 < env.rms.length; i++) {
        let sum = 0;
        for (let j = 0; j < 10; j++) sum += env.rms[i + j];
        if (sum < best) {
          best = sum;
          cut = (i + 5) / env.rate;
        }
      }
    }
    out.push({ start: s, end: cut });
    s = cut;
  }
  return out;
}

interface Pending {
  resolve: (v: { chunks: { text: string; timestamp: [number, number | null] }[] }) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();
let downloadListener: ((p: { file?: string; progress?: number; status?: string }) => void) | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'download') {
      downloadListener?.(m.progress);
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'result') p.resolve(m);
    else p.reject(new Error(m.message));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'Transcription worker crashed'));
    pending.clear();
    worker = null;
  };
  return worker;
}

let deviceChoice: Promise<'webgpu' | 'wasm'> | null = null;
export function pickDevice(): Promise<'webgpu' | 'wasm'> {
  deviceChoice ??= (async () => {
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return gpu && (await gpu.requestAdapter()) ? 'webgpu' : 'wasm';
    } catch {
      return 'wasm';
    }
  })();
  return deviceChoice;
}

export interface TranscribeOptions {
  model: string;
  language: string;
  onProgress?: (fraction: number, label: string) => void;
  signal?: AbortSignal;
}

export async function transcribeAsset(id: Id, asset: Asset, env: Envelope | null, opts: TranscribeOptions): Promise<Transcript> {
  const report = opts.onProgress ?? (() => {});
  report(0, 'Reading audio');
  const pcm = await extractPcm16k(id, asset, (f) => report(f * 0.1, 'Reading audio'), opts.signal);
  const windows = planWindows(asset.duration, env);
  const device = await pickDevice();
  const w = getWorker();
  const files = new Map<string, number>();
  downloadListener = (p) => {
    if (p.status === 'progress' && p.file) {
      files.set(p.file, p.progress ?? 0);
      const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
      report(0.1, `Downloading model ${Math.round(avg)}% (first time only)`);
    }
  };
  const words: TranscriptWord[] = [];
  try {
    for (let i = 0; i < windows.length; i++) {
      if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const win = windows[i];
      const audio = pcm.slice(Math.floor(win.start * SR), Math.ceil(win.end * SR));
      const reqId = ++seq;
      const result = await new Promise<{ chunks: { text: string; timestamp: [number, number | null] }[] }>((resolve, reject) => {
        pending.set(reqId, { resolve, reject });
        w.postMessage({ id: reqId, model: opts.model, device, language: opts.language || null, audio }, [audio.buffer]);
      });
      const len = win.end - win.start;
      for (const c of result.chunks) {
        const text = c.text.trim();
        if (!text) continue;
        const s = Math.min(len, Math.max(0, c.timestamp[0] ?? 0));
        const e = Math.min(len, Math.max(s + 0.05, c.timestamp[1] ?? s + 0.3));
        words.push({ text, start: win.start + s, end: win.start + e });
      }
      report(0.1 + (0.9 * (i + 1)) / windows.length, `Transcribing ${Math.round(win.end)} / ${Math.round(asset.duration)} s (${device === 'webgpu' ? 'GPU' : 'CPU'})`);
    }
  } finally {
    downloadListener = null;
  }
  return { assetId: id, model: opts.model, language: opts.language || 'auto', words, createdAt: Date.now() };
}
