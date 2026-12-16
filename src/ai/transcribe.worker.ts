/// <reference lib="webworker" />
// Whisper speech recognition inside a worker, on WebGPU when the machine has
// it and WASM otherwise. Models download once from the Hugging Face hub and
// are cached by the browser; audio never leaves the device.

import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

interface TranscribeMsg {
  id: number;
  model: string;
  device: 'webgpu' | 'wasm';
  language: string | null;
  audio: Float32Array;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let asr: any = null;
let loadedKey = '';

self.onmessage = async (e: MessageEvent<TranscribeMsg>) => {
  const m = e.data;
  try {
    const key = `${m.model}|${m.device}`;
    if (key !== loadedKey) {
      if (asr?.dispose) await asr.dispose();
      asr = null;
      loadedKey = '';
      asr = await pipeline('automatic-speech-recognition', m.model, {
        device: m.device,
        dtype: m.device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
        progress_callback: (p: unknown) => self.postMessage({ type: 'download', id: m.id, progress: p }),
      });
      loadedKey = key;
    }
    const englishOnly = /\.en(_|$)/.test(m.model);
    const out = await asr(m.audio, {
      return_timestamps: 'word',
      ...(englishOnly ? {} : { task: 'transcribe', ...(m.language ? { language: m.language } : {}) }),
    });
    self.postMessage({ type: 'result', id: m.id, text: out.text ?? '', chunks: out.chunks ?? [] });
  } catch (err) {
    loadedKey = loadedKey === `${m.model}|${m.device}` ? loadedKey : '';
    self.postMessage({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
