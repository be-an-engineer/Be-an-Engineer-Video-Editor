// Background analysis of imported media: loudness envelope (waveforms and
// silence detection), a poster frame and a filmstrip for the timeline, and
// 16 kHz mono PCM for speech recognition. All decoding is WebCodecs via
// Mediabunny, on this machine.

import { AudioBufferSink, CanvasSink } from 'mediabunny';
import type { Envelope } from '../ai/silence';
import type { Asset, Id } from '../core/types';
import { getFile, openInput } from './library';

export interface Thumbs {
  poster: Blob;
  strip: Blob | null;
  stripCount: number;
  frameW: number;
  frameH: number;
}

export interface AssetAnalysis {
  envelope: Envelope | null;
  thumbs: Thumbs | null;
}

type Progress = (fraction: number) => void;

function abortable(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

/** 100 Hz RMS + peak envelope of the primary audio track, mixed to mono. */
export async function computeEnvelope(id: Id, asset: Asset, onProgress?: Progress, signal?: AbortSignal): Promise<Envelope | null> {
  if (!asset.hasAudio) return null;
  const input = openInput(id);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    const rate = 100;
    const n = Math.ceil(asset.duration * rate) + 1;
    const sumSq = new Float64Array(n);
    const count = new Uint32Array(n);
    const peak = new Float32Array(n);
    let lastReport = 0;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      abortable(signal);
      const sr = buffer.sampleRate;
      const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
      const nc = chans.length;
      const t0 = timestamp - asset.timeOffset;
      const len = buffer.length;
      let i = 0;
      while (i < len) {
        const w = Math.floor((t0 + i / sr) * rate);
        // One past the last sample inside window w (always moves forward, even on float edge cases).
        const iEnd = Math.max(i + 1, Math.min(len, Math.ceil(((w + 1) / rate - t0) * sr)));
        if (w < 0 || w >= n) {
          i = iEnd;
          continue;
        }
        const iStart = i;
        let ss = 0;
        let pk = peak[w];
        for (; i < iEnd; i++) {
          let v = 0;
          for (let c = 0; c < nc; c++) v += chans[c][i];
          v /= nc;
          ss += v * v;
          const a = v < 0 ? -v : v;
          if (a > pk) pk = a;
        }
        sumSq[w] += ss;
        count[w] += iEnd - iStart;
        peak[w] = pk;
      }
      if (onProgress && t0 - lastReport > 5) {
        lastReport = t0;
        onProgress(Math.min(1, t0 / Math.max(0.01, asset.duration)));
      }
    }
    const rms = new Float32Array(n);
    for (let w = 0; w < n; w++) rms[w] = count[w] ? Math.sqrt(sumSq[w] / count[w]) : 0;
    onProgress?.(1);
    return { rate, rms, peak, duration: asset.duration };
  } finally {
    input.dispose();
  }
}

async function toBlob(canvas: OffscreenCanvas, quality = 0.72): Promise<Blob> {
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

/** Poster frame plus a filmstrip sprite (one frame every ~2 s, up to 48). */
export async function computeThumbs(id: Id, asset: Asset, signal?: AbortSignal): Promise<Thumbs | null> {
  const frameH = 64;
  if (asset.kind === 'image') {
    const file = getFile(id);
    if (!file) return null;
    const bmp = await createImageBitmap(file);
    const pw = 320;
    const ph = Math.max(1, Math.round((pw * bmp.height) / bmp.width));
    const c = new OffscreenCanvas(pw, ph);
    c.getContext('2d')!.drawImage(bmp, 0, 0, pw, ph);
    const frameW = Math.max(24, Math.min(200, Math.round((frameH * bmp.width) / bmp.height)));
    const s = new OffscreenCanvas(frameW, frameH);
    s.getContext('2d')!.drawImage(bmp, 0, 0, frameW, frameH);
    bmp.close();
    return { poster: await toBlob(c), strip: await toBlob(s), stripCount: 1, frameW, frameH };
  }
  if (!asset.hasVideo) return null;
  const input = openInput(id);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const aspect = asset.width / Math.max(1, asset.height);
    const frameW = Math.max(24, Math.min(160, Math.round(frameH * aspect)));
    const pw = 320;
    const ph = Math.max(1, Math.round(pw / aspect));
    const posterSink = new CanvasSink(track, { width: pw, height: ph, fit: 'cover', poolSize: 1 });
    const posterAt = asset.timeOffset + Math.min(1, asset.duration * 0.1);
    const pc = await posterSink.getCanvas(posterAt);
    const poster = new OffscreenCanvas(pw, ph);
    if (pc) poster.getContext('2d')!.drawImage(pc.canvas, 0, 0);
    abortable(signal);
    const stripCount = Math.max(1, Math.min(48, Math.ceil(asset.duration / 2)));
    const interval = asset.duration / stripCount;
    const strip = new OffscreenCanvas(frameW * stripCount, frameH);
    const sctx = strip.getContext('2d')!;
    const sink = new CanvasSink(track, { width: frameW, height: frameH, fit: 'cover', poolSize: 1 });
    const times = Array.from({ length: stripCount }, (_, i) => asset.timeOffset + (i + 0.5) * interval);
    let i = 0;
    for await (const wc of sink.canvasesAtTimestamps(times)) {
      abortable(signal);
      if (wc) sctx.drawImage(wc.canvas, i * frameW, 0);
      i++;
    }
    return { poster: await toBlob(poster), strip: await toBlob(strip, 0.6), stripCount, frameW, frameH };
  } finally {
    input.dispose();
  }
}

/**
 * The whole audio track as 16 kHz mono float PCM, the format Whisper wants.
 * Box-filter decimation: good enough for speech and cheap.
 */
export async function extractPcm16k(id: Id, asset: Asset, onProgress?: Progress, signal?: AbortSignal): Promise<Float32Array> {
  const SR = 16000;
  const input = openInput(id);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('No audio track');
    const n = Math.ceil(asset.duration * SR) + SR;
    const acc = new Float32Array(n);
    const cnt = new Uint16Array(n);
    let lastReport = 0;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      abortable(signal);
      const sr = buffer.sampleRate;
      const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
      const nc = chans.length;
      const t0 = timestamp - asset.timeOffset;
      const ratio = SR / sr;
      const base = t0 * SR;
      for (let i = 0; i < buffer.length; i++) {
        const j = Math.floor(base + i * ratio);
        if (j < 0 || j >= n) continue;
        let v = 0;
        for (let c = 0; c < nc; c++) v += chans[c][i];
        acc[j] += v / nc;
        cnt[j]++;
      }
      if (onProgress && t0 - lastReport > 5) {
        lastReport = t0;
        onProgress(Math.min(1, t0 / Math.max(0.01, asset.duration)));
      }
    }
    let prev = 0;
    for (let j = 0; j < n; j++) {
      if (cnt[j]) prev = acc[j] = acc[j] / cnt[j];
      else acc[j] = prev;
    }
    onProgress?.(1);
    return acc.subarray(0, Math.ceil(asset.duration * SR));
  } finally {
    input.dispose();
  }
}
