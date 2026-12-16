// Runtime media registry. The project document only holds asset metadata;
// the actual File objects (and decoded helpers) live here, keyed by asset id.
// Media never leaves the machine.

import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import type { Id } from '../core/types';

const files = new Map<Id, File>();
const urls = new Map<Id, string>();
const bitmaps = new Map<Id, Promise<ImageBitmap>>();
const decoded = new Map<Id, Promise<AudioBuffer | null>>();
const listeners = new Set<() => void>();

export function setFile(id: Id, file: File) {
  files.set(id, file);
  const old = urls.get(id);
  if (old) URL.revokeObjectURL(old);
  urls.delete(id);
  bitmaps.delete(id);
  decoded.delete(id);
  listeners.forEach((l) => l());
}

export function getFile(id: Id): File | undefined {
  return files.get(id);
}

export function hasFile(id: Id): boolean {
  return files.has(id);
}

export function removeFile(id: Id) {
  files.delete(id);
  const u = urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
  bitmaps.delete(id);
  decoded.delete(id);
  listeners.forEach((l) => l());
}

export function onLibraryChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function objectUrl(id: Id): string | undefined {
  const f = files.get(id);
  if (!f) return undefined;
  let u = urls.get(id);
  if (!u) {
    u = URL.createObjectURL(f);
    urls.set(id, u);
  }
  return u;
}

export function imageBitmap(id: Id): Promise<ImageBitmap> | undefined {
  const f = files.get(id);
  if (!f) return undefined;
  let p = bitmaps.get(id);
  if (!p) {
    p = createImageBitmap(f);
    bitmaps.set(id, p);
  }
  return p;
}

/** A fresh demuxer for the file. Callers dispose it. */
export function openInput(id: Id): Input {
  const f = files.get(id);
  if (!f) throw new Error('Media file is not connected');
  return new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
}

/** The file's whole audio track as one buffer (sample 0 = source time 0), decoded once and kept. Null when there is no
 *  audio or it can't be decoded. The preview plays sound from these buffers, so it never waits on a video decoder. */
export function decodedAudio(id: Id, timeOffset = 0): Promise<AudioBuffer | null> {
  let p = decoded.get(id);
  if (p) return p;
  p = (async () => {
    const input = openInput(id);
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) return null;
      const parts: { buffer: AudioBuffer; timestamp: number }[] = [];
      for await (const part of new AudioBufferSink(track).buffers()) parts.push(part);
      if (!parts.length) return null;
      const sr = parts[0].buffer.sampleRate;
      const channels = Math.min(2, parts[0].buffer.numberOfChannels);
      const last = parts[parts.length - 1];
      const length = Math.max(1, Math.ceil((last.timestamp + last.buffer.duration - timeOffset) * sr));
      const out = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: sr });
      for (const { buffer, timestamp } of parts) {
        const at = Math.round((timestamp - timeOffset) * sr);
        if (at < 0 || at >= length) continue;
        for (let c = 0; c < channels; c++) out.copyToChannel(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), c, at);
      }
      return out;
    } finally {
      input.dispose();
    }
  })().catch((e) => {
    console.error('Audio decode failed', e);
    return null;
  });
  decoded.set(id, p);
  return p;
}
