// 16-bit PCM WAV encoding and a single shared preview player.

export function encodeWav(buffer: AudioBuffer): Blob {
  const ch = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const sr = buffer.sampleRate;
  const bytes = 44 + len * ch * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const str = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, ch, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * ch * 2, true);
  view.setUint16(32, ch * 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, len * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export function wavFile(buffer: AudioBuffer, name: string): File {
  return new File([encodeWav(buffer)], name.endsWith('.wav') ? name : `${name}.wav`, { type: 'audio/wav' });
}

/** Scale so the loudest sample sits at `peak` (linear). */
export function normalize(buffer: AudioBuffer, peak = 0.89): AudioBuffer {
  let max = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > max) max = a;
    }
  }
  if (max < 1e-6) return buffer;
  const k = peak / max;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// Preview: one sound at a time, outside the timeline player.

let ctx: AudioContext | null = null;
let current: { src: AudioBufferSourceNode; key: string } | null = null;
const listeners = new Set<(key: string | null) => void>();

export function onPreviewChange(fn: (key: string | null) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function stopPreview() {
  if (!current) return;
  const c = current;
  current = null;
  try {
    c.src.stop();
  } catch {
    /* already stopped */
  }
  listeners.forEach((f) => f(null));
}

export function playPreview(buffer: AudioBuffer, key: string) {
  stopPreview();
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const g = ctx.createGain();
  g.gain.value = 0.9;
  src.connect(g).connect(ctx.destination);
  src.onended = () => {
    if (current?.src === src) {
      current = null;
      listeners.forEach((f) => f(null));
    }
  };
  src.start();
  current = { src, key };
  listeners.forEach((f) => f(key));
}

export const previewKey = () => current?.key ?? null;
