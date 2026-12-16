// Short sound effects, synthesised on demand. Royalty-free by construction.

import { hz, rng, SR } from './synth';
import { normalize } from './wav';

export interface Sfx {
  id: string;
  name: string;
  seconds: number;
}

export const SFX: Sfx[] = [
  { id: 'whoosh', name: 'Whoosh', seconds: 0.9 },
  { id: 'swipe', name: 'Swipe', seconds: 0.35 },
  { id: 'pop', name: 'Pop', seconds: 0.18 },
  { id: 'click', name: 'Click', seconds: 0.08 },
  { id: 'ding', name: 'Ding', seconds: 1.6 },
  { id: 'success', name: 'Success', seconds: 1.2 },
  { id: 'notify', name: 'Notification', seconds: 0.6 },
  { id: 'riser', name: 'Riser', seconds: 2.6 },
  { id: 'impact', name: 'Impact', seconds: 2.2 },
  { id: 'glitch', name: 'Glitch', seconds: 0.55 },
  { id: 'typing', name: 'Typing', seconds: 1.3 },
  { id: 'error', name: 'Error buzz', seconds: 0.45 },
];

type Draw = (ctx: OfflineAudioContext, out: AudioNode, noise: (at?: number) => AudioBufferSourceNode) => void;

function verb(ctx: OfflineAudioContext, out: AudioNode, seconds = 1.6, amount = 0.25): AudioNode {
  const c = ctx.createConvolver();
  const len = Math.round(SR * seconds);
  const ir = ctx.createBuffer(2, len, SR);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    const r = rng(3 + ch);
    for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  c.buffer = ir;
  const g = ctx.createGain();
  g.gain.value = amount;
  c.connect(g).connect(out);
  const input = ctx.createGain();
  input.connect(out);
  input.connect(c);
  return input;
}

function tone(ctx: OfflineAudioContext, out: AudioNode, t: number, f0: number, f1: number, dur: number, peak: number, type: OscillatorType = 'sine') {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function bell(ctx: OfflineAudioContext, out: AudioNode, t: number, midi: number, decay: number, peak = 0.4) {
  const car = ctx.createOscillator();
  car.frequency.value = hz(midi);
  const mod = ctx.createOscillator();
  mod.frequency.value = hz(midi) * 3.5;
  const idx = ctx.createGain();
  idx.gain.setValueAtTime(hz(midi) * 1.8, t);
  idx.gain.exponentialRampToValueAtTime(1, t + decay * 0.7);
  mod.connect(idx).connect(car.frequency);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  car.connect(g).connect(out);
  car.start(t);
  mod.start(t);
  car.stop(t + decay);
  mod.stop(t + decay);
}

const DRAW: Record<string, Draw> = {
  whoosh(ctx, out, noise) {
    const n = noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(250, 0);
    bp.frequency.exponentialRampToValueAtTime(2800, 0.42);
    bp.frequency.exponentialRampToValueAtTime(500, 0.88);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.exponentialRampToValueAtTime(1, 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.88);
    const p = ctx.createStereoPanner();
    p.pan.setValueAtTime(-0.8, 0);
    p.pan.linearRampToValueAtTime(0.8, 0.88);
    n.connect(bp).connect(g).connect(p).connect(out);
  },
  swipe(ctx, out, noise) {
    const n = noise();
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.Q.value = 0.8;
    hp.frequency.setValueAtTime(1200, 0);
    hp.frequency.exponentialRampToValueAtTime(6000, 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.exponentialRampToValueAtTime(0.9, 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.33);
    n.connect(hp).connect(g).connect(out);
  },
  pop(ctx, out) {
    tone(ctx, out, 0, 950, 260, 0.12, 0.9);
    tone(ctx, out, 0, 2400, 1800, 0.03, 0.2, 'triangle');
  },
  click(ctx, out, noise) {
    const n = noise();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.8, 0);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.012);
    n.connect(hp).connect(g).connect(out);
    tone(ctx, out, 0, 2100, 1900, 0.025, 0.35);
  },
  ding(ctx, out) {
    const v = verb(ctx, out, 2, 0.3);
    bell(ctx, v, 0, 88, 1.5, 0.45);
    bell(ctx, v, 0.003, 100, 1.0, 0.12);
  },
  success(ctx, out) {
    const v = verb(ctx, out, 1.6, 0.3);
    bell(ctx, v, 0, 84, 0.9, 0.35);
    bell(ctx, v, 0.11, 88, 0.9, 0.35);
    bell(ctx, v, 0.22, 91, 0.95, 0.4);
  },
  notify(ctx, out) {
    const v = verb(ctx, out, 1, 0.2);
    tone(ctx, v, 0, 880, 880, 0.22, 0.4);
    tone(ctx, v, 0.14, 1318, 1318, 0.42, 0.4);
  },
  riser(ctx, out, noise) {
    const n = noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(200, 0);
    bp.frequency.exponentialRampToValueAtTime(9000, 2.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.exponentialRampToValueAtTime(0.8, 2.45);
    g.gain.linearRampToValueAtTime(0, 2.55);
    n.connect(bp).connect(g).connect(out);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(110, 0);
    o.frequency.exponentialRampToValueAtTime(880, 2.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(400, 0);
    lp.frequency.exponentialRampToValueAtTime(5000, 2.5);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, 0);
    og.gain.exponentialRampToValueAtTime(0.25, 2.45);
    og.gain.linearRampToValueAtTime(0, 2.55);
    o.connect(lp).connect(og).connect(out);
    o.start(0);
    o.stop(2.6);
  },
  impact(ctx, out, noise) {
    const v = verb(ctx, out, 2.2, 0.45);
    tone(ctx, v, 0, 75, 28, 2, 1);
    const n = noise();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, 0);
    lp.frequency.exponentialRampToValueAtTime(150, 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7, 0);
    g.gain.exponentialRampToValueAtTime(0.0001, 1);
    n.connect(lp).connect(g).connect(v);
  },
  glitch(ctx, out) {
    const r = rng(42);
    let t = 0;
    while (t < 0.5) {
      const d = 0.02 + r() * 0.05;
      tone(ctx, out, t, 80 + r() * 1800, 80 + r() * 1800, d, 0.25, r() < 0.5 ? 'square' : 'sawtooth');
      t += d + r() * 0.02;
    }
  },
  typing(ctx, out, noise) {
    const r = rng(9);
    let t = 0.02;
    while (t < 1.2) {
      const n = noise(t);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2500 + r() * 2500;
      bp.Q.value = 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.6 + r() * 0.4, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      n.connect(bp).connect(g).connect(out);
      tone(ctx, out, t, 180 + r() * 60, 120, 0.04, 0.15);
      t += 0.07 + r() * 0.1;
    }
  },
  error(ctx, out) {
    tone(ctx, out, 0, 140, 140, 0.18, 0.35, 'square');
    tone(ctx, out, 0.22, 110, 110, 0.2, 0.35, 'square');
  },
};

export async function renderSfx(id: string): Promise<AudioBuffer> {
  const fx = SFX.find((s) => s.id === id) ?? SFX[0];
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(SR * fx.seconds), sampleRate: SR });
  const noiseBuf = ctx.createBuffer(1, SR * 3, SR);
  const nd = noiseBuf.getChannelData(0);
  const r = rng(1);
  for (let i = 0; i < nd.length; i++) nd[i] = r() * 2 - 1;
  const noise = (at = 0) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.start(at, (at * 13.7) % 2);
    return s;
  };
  const out = ctx.createGain();
  out.connect(ctx.destination);
  DRAW[fx.id](ctx, out, noise);
  return normalize(await ctx.startRendering(), 0.8);
}
