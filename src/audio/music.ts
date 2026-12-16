// Royalty-free background music, composed and rendered on this computer.
// Each style is a small arrangement (chords, bass, drums, a seeded melody)
// played by the instruments in synth.ts. Same style + seed = same track, so a
// "variation" is just another seed.

import { CHORD, Kit, rng, SR, voice } from './synth';
import { normalize } from './wav';

export interface MusicStyle {
  id: string;
  name: string;
  mood: string;
  bpm: number;
  tags: string[];
  /** Two colours for the cover art. */
  hue: [string, string];
}

export const MUSIC_STYLES: MusicStyle[] = [
  { id: 'tech', name: 'Tech Pulse', mood: 'Driving, focused', bpm: 122, tags: ['Tech', 'Explainer'], hue: ['#0ea5b7', '#1e3a8a'] },
  { id: 'lofi', name: 'Late Commit', mood: 'Lo-fi, relaxed', bpm: 78, tags: ['Chill', 'Vlog'], hue: ['#f59e0b', '#7c2d12'] },
  { id: 'pop', name: 'Ship It', mood: 'Upbeat, bright', bpm: 116, tags: ['Happy', 'Promo'], hue: ['#facc15', '#db2777'] },
  { id: 'ambient', name: 'Deep Focus', mood: 'Calm, spacious', bpm: 64, tags: ['Ambient', 'Talking head'], hue: ['#5eead4', '#312e81'] },
  { id: 'cinematic', name: 'The Reveal', mood: 'Epic, building', bpm: 92, tags: ['Cinematic', 'Intro'], hue: ['#fb7185', '#1f2937'] },
  { id: 'trap', name: 'Night Deploy', mood: 'Dark, confident', bpm: 140, tags: ['Trap', 'Hype'], hue: ['#a78bfa', '#0f172a'] },
];

type Chord = { root: number; q: readonly number[] };
const ch = (root: number, q: readonly number[]): Chord => ({ root, q });

interface BarInfo {
  i: number;
  t: number;
  intro: boolean;
  /** Lighter bars inside each 16-bar phrase. */
  breakdown: boolean;
  /** Last bar before a phrase or the drop. */
  fill: boolean;
  chord: Chord;
  next: Chord;
}

interface Arrangement {
  progs: Chord[][];
  barsPerChord?: number;
  introBars: number;
  sidechain: number;
  reverb: number;
  /** Lowpass on the master (lo-fi). */
  master?: number;
  vinyl?: boolean;
  bar: (k: Kit, b: BarInfo, beat: number, r: () => number, motif: number[], duck: (t: number) => void) => void;
}

const bassNote = (root: number) => (root % 12) + 36;

const ARR: Record<string, Arrangement> = {
  tech: {
    progs: [
      [ch(57, CHORD.min), ch(53, CHORD.maj), ch(48, CHORD.maj), ch(55, CHORD.maj)],
      [ch(57, CHORD.min7), ch(55, CHORD.maj), ch(53, CHORD.maj7), ch(52, CHORD.min)],
    ],
    introBars: 2, sidechain: 0.55, reverb: 2.2,
    bar(k, b, beat, r, motif, duck) {
      const { t, chord } = b;
      const s16 = beat / 4;
      k.pad(t, beat * 4, voice(chord.root, chord.q, 62), b.breakdown ? 1.3 : 0.7, b.breakdown ? 1800 : 1000);
      const tones = voice(chord.root, [...chord.q, 12], 72);
      motif.forEach((on, step) => {
        if (on < 0) return;
        k.pluck(t + step * s16, tones[on % tones.length], 0.85, { bright: b.intro ? 0.5 : 1, pan: step % 2 ? 0.25 : -0.25 });
      });
      if (b.intro) return;
      const bn = bassNote(chord.root);
      if (!b.breakdown) {
        for (let q = 0; q < 16; q++) if (q % 4) k.bass(t + q * s16, s16 * 0.8, bn, q % 4 === 2 ? 1 : 0.75, { cutoff: 420 + r() * 380 });
        for (let q = 0; q < 4; q++) {
          k.kick(t + q * beat);
          duck(t + q * beat);
        }
        k.clap(t + beat, 0.8);
        k.clap(t + beat * 3, 0.8);
      } else {
        k.bass(t, beat * 4, bn, 0.7, { cutoff: 300 });
      }
      for (let q = 0; q < 16; q++) k.hat(t + q * s16, q % 4 === 2 ? 0.9 : 0.35 + r() * 0.25, q % 4 === 2 && !b.breakdown, (r() - 0.5) * 0.4);
      if (b.fill) k.riser(t + beat * 2, t + beat * 4, 0.8);
    },
  },
  lofi: {
    progs: [
      [ch(53, CHORD.maj7), ch(52, CHORD.min7), ch(50, CHORD.min7), ch(48, CHORD.maj7)],
      [ch(50, CHORD.min9), ch(55, CHORD.dom7), ch(48, CHORD.maj9), ch(57, CHORD.min7)],
    ],
    introBars: 2, sidechain: 0.18, reverb: 2.4, master: 4600, vinyl: true,
    bar(k, b, beat, r, motif) {
      const { t, chord } = b;
      const sw = beat * 0.08;
      const off = (x: number) => (x % 1 === 0.5 ? sw : 0);
      k.keys(t, beat * 2.4, voice(chord.root, chord.q, 62), 0.95);
      if (r() < 0.55) k.keys(t + beat * 2.5 + sw, beat * 1.2, voice(chord.root, chord.q, 64), 0.6);
      const bn = bassNote(chord.root);
      k.bass(t, beat * 1.5, bn, 0.9, { type: 'triangle', cutoff: 520 });
      if (r() < 0.7) k.bass(t + beat * 2.5 + sw, beat * 0.9, bn, 0.8, { type: 'triangle', cutoff: 520 });
      if (r() < 0.35) k.bass(t + beat * 3.5 + sw, beat * 0.4, bn + 7, 0.6, { type: 'triangle', cutoff: 520 });
      const scale = [72, 74, 76, 79, 81, 84];
      motif.forEach((on, step) => {
        if (on < 0 || r() < 0.3) return;
        k.keys(t + step * beat * 0.5 + off(step * 0.5), beat * 0.6, [scale[on % scale.length]], 0.55, 0.5);
      });
      if (b.intro) return;
      k.kick(t, 0.95, 0.9);
      if (r() < 0.5) k.kick(t + beat * 1.75, 0.6, 0.9);
      k.kick(t + beat * 2.5 + sw, 0.8, 0.9);
      k.snare(t + beat, 0.75, 0.2);
      k.snare(t + beat * 3, 0.8, 0.2);
      for (let q = 0; q < 8; q++) k.hat(t + q * beat * 0.5 + off(q * 0.5), 0.4 + r() * 0.35);
    },
  },
  pop: {
    progs: [
      [ch(48, CHORD.add9), ch(55, CHORD.maj), ch(57, CHORD.min7), ch(53, CHORD.maj7)],
      [ch(53, CHORD.maj7), ch(55, CHORD.maj), ch(52, CHORD.min7), ch(57, CHORD.min)],
    ],
    introBars: 2, sidechain: 0.35, reverb: 1.8,
    bar(k, b, beat, r, motif, duck) {
      const { t, chord } = b;
      const e = beat / 2;
      k.pad(t, beat * 4, voice(chord.root, chord.q, 64), 0.6, 2400, 0.4);
      const tones = voice(chord.root, CHORD.add9, 74);
      for (let q = 0; q < 8; q++) {
        const idx = motif[q] < 0 ? q : motif[q];
        k.pluck(t + q * e, tones[idx % tones.length], q % 2 ? 0.7 : 1, { bright: 1.2, pan: q % 2 ? 0.3 : -0.3, delay: 0.2 });
      }
      if (b.intro) return;
      const bn = bassNote(chord.root);
      for (let q = 0; q < 8; q++) k.bass(t + q * e, e * 0.85, q % 2 ? bn + 12 : bn, 0.9, { cutoff: 900 });
      for (let q = 0; q < 4; q++) {
        k.kick(t + q * beat, 0.95);
        duck(t + q * beat);
        k.hat(t + q * beat + e, 0.55, true, 0.15);
      }
      k.clap(t + beat, 0.9);
      k.clap(t + beat * 3, 0.9);
      for (let q = 0; q < 16; q++) k.hat(t + q * (beat / 4), 0.18 + r() * 0.12, false, -0.25);
      if (b.fill) for (let q = 8; q < 16; q++) k.snare(t + q * (beat / 4), 0.25 + (q - 8) * 0.08, 0.1);
    },
  },
  ambient: {
    progs: [
      [ch(48, CHORD.maj9), ch(57, CHORD.min9), ch(53, CHORD.maj9), ch(55, CHORD.sus2)],
      [ch(53, CHORD.maj9), ch(48, CHORD.add9), ch(57, CHORD.min9), ch(52, CHORD.min7)],
    ],
    barsPerChord: 2, introBars: 0, sidechain: 0, reverb: 4.2,
    bar(k, b, beat, r) {
      const { t, chord } = b;
      if (b.i % 2 === 0) {
        k.pad(t, beat * 8, voice(chord.root, chord.q, 60), 1.15, 1300, 0.75);
        k.bass(t, beat * 8, bassNote(chord.root), 0.55, { type: 'sine', cutoff: 400 });
      }
      const tones = voice(chord.root, chord.q, 76);
      for (let q = 0; q < 8; q++) {
        if (r() < 0.24) k.bell(t + q * beat * 0.5, tones[Math.floor(r() * tones.length)] + (r() < 0.3 ? 12 : 0), 0.55, 2.6, { delay: 0.5, verb: 0.7, pan: (r() - 0.5) * 1.2 });
      }
    },
  },
  cinematic: {
    progs: [
      [ch(50, CHORD.min), ch(58, CHORD.maj), ch(53, CHORD.maj), ch(48, CHORD.maj)],
      [ch(50, CHORD.min), ch(53, CHORD.maj), ch(55, CHORD.maj), ch(57, CHORD.min)],
    ],
    introBars: 2, sidechain: 0, reverb: 3.4,
    bar(k, b, beat, r) {
      const { t, chord, i } = b;
      k.pad(t, beat * 4, voice(chord.root, chord.q, 57), 1.2, 1100, 0.6);
      k.pad(t, beat * 4, voice(chord.root, chord.q, 69), 0.5, 2200, 0.7);
      k.bass(t, beat * 4, bassNote(chord.root), 0.8, { cutoff: 260 });
      const tones = [chord.root + 12, chord.root + 19];
      for (let q = 0; q < 8; q++) k.pluck(t + q * beat * 0.5, tones[q % 2], q % 2 ? 0.55 : 0.8, { bright: 0.55, delay: 0.15, verb: 0.35 });
      if (b.intro) {
        if (b.fill) k.riser(t, t + beat * 4, 1);
        return;
      }
      const phraseStart = (i - 2) % 8 === 0;
      if (phraseStart) k.impact(t, 0.9);
      const big = (i - 2) % 16 >= 8;
      k.tom(t, 70, 0.8);
      k.tom(t + beat * 2.5, 70, 0.6);
      if (big) {
        k.kick(t, 0.9, 0.8);
        k.kick(t + beat * 2, 0.8, 0.8);
        k.snare(t + beat, 0.7, 0.45);
        k.snare(t + beat * 3, 0.75, 0.45);
        for (let q = 0; q < 8; q++) k.hat(t + q * beat * 0.5, 0.3 + r() * 0.2);
      }
      if (b.fill) {
        for (let q = 0; q < 8; q++) k.tom(t + beat * 2 + q * (beat / 4), q < 4 ? 110 : 80, 0.4 + q * 0.07);
        k.riser(t, t + beat * 4, 0.8);
      }
    },
  },
  trap: {
    progs: [
      [ch(48, CHORD.min), ch(56, CHORD.maj), ch(51, CHORD.maj), ch(58, CHORD.maj)],
      [ch(48, CHORD.min7), ch(53, CHORD.min), ch(56, CHORD.maj7), ch(55, CHORD.min)],
    ],
    introBars: 2, sidechain: 0.25, reverb: 2.6,
    bar(k, b, beat, r, motif, duck) {
      const { t, chord } = b;
      k.pad(t, beat * 4, voice(chord.root, chord.q, 60), 0.6, 800, 0.6);
      const scale = [72, 75, 77, 79, 82, 84];
      motif.forEach((on, step) => {
        if (on < 0) return;
        k.bell(t + step * beat * 0.5, scale[on % scale.length], 0.75, 1.2, { delay: 0.35, pan: step % 2 ? 0.3 : -0.3 });
      });
      if (b.intro) return;
      const bn = bassNote(chord.root);
      const hits: [number, number, number?][] = [[0, bn], [1.5, bn], [2.75, r() < 0.5 ? bn + 7 : bn + 12, bn]];
      for (const [pos, note, glide] of hits) {
        k.sub808(t + pos * beat, beat * 1.2, note, 1, glide);
        k.kick(t + pos * beat, 0.85, 1.1);
        duck(t + pos * beat);
      }
      k.clap(t + beat * 2, 1, 0.25);
      k.snare(t + beat * 2, 0.6, 0.2);
      for (let q = 0; q < 8; q++) {
        const at = t + q * beat * 0.5;
        if (r() < 0.22) {
          const n = r() < 0.5 ? 3 : 4;
          for (let x = 0; x < n; x++) k.hat(at + (x * beat * 0.5) / n, 0.35 + x * 0.12, false, 0.2);
        } else k.hat(at, q % 2 ? 0.45 : 0.7, false, 0.2);
      }
      if (b.fill) k.hat(t + beat * 3.5, 0.6, true);
    },
  },
};

/**
 * Render `seconds` of a style. `preview` skips the intro and uses short fades.
 * The arrangement is rendered in 8-bar segments in parallel (each in its own
 * OfflineAudioContext, with room for reverb tails) and summed, which is several
 * times faster than one long render. The result is normalised to -1 dBFS.
 */
export async function renderMusic(styleId: string, seconds: number, seed = 1, preview = false): Promise<AudioBuffer> {
  const style = MUSIC_STYLES.find((s) => s.id === styleId) ?? MUSIC_STYLES[0];
  const arr = ARR[style.id];
  const beat = 60 / style.bpm;
  const barLen = beat * 4;
  const len = Math.max(2, seconds);
  const total = Math.ceil(SR * len);

  const top = rng(seed * 9973 + style.id.length * 131);
  const prog = arr.progs[seed % arr.progs.length];
  const motifSteps = style.id === 'tech' ? 16 : 8;
  const density = style.id === 'tech' ? 0.45 : 0.4;
  const makeMotif = () => Array.from({ length: motifSteps }, () => (top() < density ? Math.floor(top() * 5) : -1));
  const motifs = [makeMotif(), makeMotif()];

  const skipBars = preview ? arr.introBars : 0;
  const lastBar = skipBars + Math.ceil(len / barLen);
  const SEG = 8;
  const tail = arr.reverb + 1.2;
  const bpc = arr.barsPerChord ?? 1;

  const renderSegment = async (from: number, to: number) => {
    const segStart = (from - skipBars) * barLen;
    const segLen = Math.min(len - segStart, (to - from) * barLen) + tail;
    const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(SR * segLen), sampleRate: SR });
    const master = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = arr.master ?? 19000;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;
    comp.attack.value = 0.008;
    comp.release.value = 0.18;
    master.connect(tone).connect(comp).connect(ctx.destination);

    const musicBus = ctx.createGain();
    const sweep = ctx.createBiquadFilter();
    sweep.type = 'lowpass';
    sweep.Q.value = 0.6;
    const duckGain = ctx.createGain();
    musicBus.connect(sweep).connect(duckGain).connect(master);
    const drumBus = ctx.createGain();
    drumBus.gain.value = 0.9;
    drumBus.connect(master);

    // Intro filter sweep, expressed in this segment's local time.
    const introEnd = (arr.introBars - skipBars) * barLen - segStart;
    if (introEnd > 0) {
      const f0 = 650 * Math.pow(18000 / 650, Math.max(0, -segStart) / ((arr.introBars - skipBars) * barLen));
      sweep.frequency.setValueAtTime(f0, 0);
      sweep.frequency.exponentialRampToValueAtTime(18000, introEnd);
    } else sweep.frequency.value = 18000;

    const kit = new Kit(ctx, musicBus, drumBus, arr.reverb, beat * 0.75);
    let lastDuck = -1;
    const duck = (t: number) => {
      if (!arr.sidechain || t <= lastDuck) return;
      lastDuck = t;
      duckGain.gain.setValueAtTime(1 - arr.sidechain, t);
      duckGain.gain.setTargetAtTime(1, t + 0.015, 0.08);
    };
    for (let i = from; i < to; i++) {
      const t = (i - from) * barLen;
      if (segStart + t >= len) break;
      const intro = i < arr.introBars;
      const inPhrase = (i - arr.introBars) % 16;
      const breakdown = !intro && inPhrase >= 12 && inPhrase < 15 && len > barLen * 20;
      const fill = i === arr.introBars - 1 || (!intro && inPhrase === 15) || (breakdown && inPhrase === 14);
      const chord = prog[Math.floor(i / bpc) % prog.length];
      const next = prog[Math.floor((i + 1) / bpc) % prog.length];
      // Per-bar randomness, so segmenting never changes the result.
      const r = rng(seed * 7919 + i * 104729 + style.bpm);
      arr.bar(kit, { i, t, intro, breakdown, fill, chord, next }, beat, r, motifs[Math.floor(i / 4) % 2], duck);
    }
    return { offset: Math.round(segStart * SR), buf: await ctx.startRendering() };
  };

  const jobs: Promise<{ offset: number; buf: AudioBuffer }>[] = [];
  for (let from = skipBars; from < lastBar; from += SEG) jobs.push(renderSegment(from, Math.min(lastBar, from + SEG)));
  const segs = await Promise.all(jobs);

  const out = new AudioBuffer({ numberOfChannels: 2, length: total, sampleRate: SR });
  const L = out.getChannelData(0);
  const R = out.getChannelData(1);
  for (const { offset, buf } of segs) {
    const a = buf.getChannelData(0);
    const b = buf.getChannelData(1);
    const n = Math.min(a.length, total - offset);
    for (let i = 0; i < n; i++) {
      L[offset + i] += a[i];
      R[offset + i] += b[i];
    }
  }

  if (arr.vinyl) {
    const rv = rng(seed + 5);
    let lp = 0;
    for (let i = 0; i < total; i++) {
      let v = (rv() * 2 - 1) * 0.004;
      if (rv() < 0.00035) v += (rv() < 0.5 ? -1 : 1) * (0.08 + rv() * 0.18);
      lp += (v - lp) * 0.55;
      L[i] += lp;
      R[i] += lp * 0.9;
    }
  }

  // Master fades.
  const fadeIn = Math.round(SR * (preview ? 0.08 : 0.6));
  const fadeOut = Math.round(SR * (preview ? 1.2 : Math.min(3, len * 0.12)));
  for (let i = 0; i < fadeIn && i < total; i++) {
    const g = i / fadeIn;
    L[i] *= g;
    R[i] *= g;
  }
  for (let i = 0; i < fadeOut && i < total; i++) {
    const k = total - 1 - i;
    const g = i / fadeOut;
    L[k] *= g;
    R[k] *= g;
  }
  return normalize(out);
}
