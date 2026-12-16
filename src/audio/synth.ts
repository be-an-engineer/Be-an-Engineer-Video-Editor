// Small Web Audio instrument kit used by the music and sound-effect generators.
// Everything renders in an OfflineAudioContext, so it is deterministic for a
// given seed and never touches the network.

export const SR = 44100;

export const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Seeded PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Ctx = OfflineAudioContext;

export class Kit {
  readonly noise: AudioBuffer;
  readonly reverb: ConvolverNode;
  readonly delay: DelayNode;
  /** Shared high-pass buses (one filter for every hit instead of one per hit). */
  private hatBus: AudioNode[];
  private snareBus: AudioNode;
  constructor(
    readonly ctx: Ctx,
    /** Melodic bus (ducked by the kick when sidechain is on). */
    readonly music: AudioNode,
    readonly drums: AudioNode,
    reverbSeconds = 2.6,
    delayTime = 0.375,
  ) {
    const r = rng(7);
    this.noise = ctx.createBuffer(1, SR * 2, SR);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = r() * 2 - 1;

    this.reverb = ctx.createConvolver();
    const len = Math.round(SR * reverbSeconds);
    const ir = ctx.createBuffer(2, len, SR);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      const rr = rng(11 + c);
      for (let i = 0; i < len; i++) d[i] = (rr() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    this.reverb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    this.reverb.connect(wet).connect(music);

    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = delayTime;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2600;
    this.delay.connect(tone).connect(fb).connect(this.delay);
    const dwet = ctx.createGain();
    dwet.gain.value = 0.28;
    tone.connect(dwet).connect(music);

    this.hatBus = [-0.25, 0.25].map((pan) => {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      hp.connect(pn).connect(drums);
      return hp;
    });
    const shp = ctx.createBiquadFilter();
    shp.type = 'highpass';
    shp.frequency.value = 1100;
    shp.connect(drums);
    this.snareBus = shp;
  }

  private env(g: AudioParam, t: number, peak: number, attack: number, decay: number, sustain = 0, release = 0.05, hold = 0) {
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + attack);
    if (sustain > 0) {
      g.setTargetAtTime(peak * sustain, t + attack, decay / 3);
      g.setValueAtTime(peak * sustain, t + attack + hold);
      g.linearRampToValueAtTime(0, t + attack + hold + release);
    } else {
      g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    }
  }

  private noiseSrc(t: number, dur: number) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.start(t, (t * 7.31) % 1.5);
    s.stop(t + dur + 0.05);
    return s;
  }

  private send(node: AudioNode, reverb: number, delay = 0) {
    if (reverb > 0) {
      const g = this.ctx.createGain();
      g.gain.value = reverb;
      node.connect(g).connect(this.reverb);
    }
    if (delay > 0) {
      const g = this.ctx.createGain();
      g.gain.value = delay;
      node.connect(g).connect(this.delay);
    }
  }

  // ── drums ──────────────────────────────────────────────────────────────
  kick(t: number, vel = 1, tune = 1) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(155 * tune, t);
    o.frequency.exponentialRampToValueAtTime(46 * tune, t + 0.11);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.95 * vel, 0.002, 0.42);
    o.connect(g).connect(this.drums);
    o.start(t);
    o.stop(t + 0.5);
    const n = this.noiseSrc(t, 0.02);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const ng = ctx.createGain();
    this.env(ng.gain, t, 0.12 * vel, 0.001, 0.012);
    n.connect(hp).connect(ng).connect(this.drums);
  }

  snare(t: number, vel = 1, verb = 0.12) {
    const { ctx } = this;
    const n = this.noiseSrc(t, 0.25);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.42 * vel, 0.001, 0.19);
    n.connect(g).connect(this.snareBus);
    this.send(g, verb);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(205, t);
    o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    const og = ctx.createGain();
    this.env(og.gain, t, 0.35 * vel, 0.001, 0.1);
    o.connect(og).connect(this.drums);
    o.start(t);
    o.stop(t + 0.15);
  }

  clap(t: number, vel = 1, verb = 0.18) {
    const { ctx } = this;
    const n = this.noiseSrc(t, 0.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    const p = g.gain;
    p.setValueAtTime(0, t);
    for (const k of [0, 0.011, 0.022]) {
      p.setValueAtTime(0.55 * vel, t + k);
      p.exponentialRampToValueAtTime(0.08 * vel, t + k + 0.009);
    }
    p.setValueAtTime(0.5 * vel, t + 0.033);
    p.exponentialRampToValueAtTime(0.0001, t + 0.22);
    n.connect(bp).connect(g).connect(this.drums);
    this.send(g, verb);
  }

  hat(t: number, vel = 1, open = false, pan = 0) {
    const { ctx } = this;
    const n = this.noiseSrc(t, open ? 0.35 : 0.06);
    const g = ctx.createGain();
    this.env(g.gain, t, (open ? 0.16 : 0.13) * vel, 0.001, open ? 0.28 : 0.045);
    n.connect(g).connect(this.hatBus[pan < 0 ? 0 : 1]);
  }

  tom(t: number, freq: number, vel = 1) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(freq * 1.7, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.7 * vel, 0.002, 0.55);
    o.connect(g).connect(this.drums);
    this.send(g, 0.35);
    o.start(t);
    o.stop(t + 0.7);
  }

  impact(t: number, vel = 1) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(30, t + 1.4);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.9 * vel, 0.004, 1.8);
    o.connect(g).connect(this.drums);
    o.start(t);
    o.stop(t + 2);
    const n = this.noiseSrc(t, 1.2);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3000, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 0.9);
    const ng = ctx.createGain();
    this.env(ng.gain, t, 0.35 * vel, 0.002, 1);
    n.connect(lp).connect(ng).connect(this.drums);
    this.send(ng, 0.6);
  }

  /** Rising filtered noise ending at `end`. */
  riser(start: number, end: number, vel = 1) {
    const { ctx } = this;
    const n = this.noiseSrc(start, end - start);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(300, start);
    bp.frequency.exponentialRampToValueAtTime(7000, end);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.25 * vel, end - 0.02);
    g.gain.linearRampToValueAtTime(0, end);
    n.connect(bp).connect(g).connect(this.drums);
    this.send(g, 0.4);
  }

  // ── tonal ──────────────────────────────────────────────────────────────
  bass(t: number, dur: number, midi: number, vel = 1, opts: { type?: OscillatorType; cutoff?: number; glideFrom?: number } = {}) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = opts.type ?? 'sawtooth';
    if (opts.glideFrom !== undefined) {
      o.frequency.setValueAtTime(hz(opts.glideFrom), t);
      o.frequency.exponentialRampToValueAtTime(hz(midi), t + 0.08);
    } else o.frequency.value = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 3;
    const c = opts.cutoff ?? 700;
    lp.frequency.setValueAtTime(c * 2.2, t);
    lp.frequency.exponentialRampToValueAtTime(c, t + 0.12);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.36 * vel, 0.006, 0.15, 0.75, 0.06, Math.max(0, dur - 0.07));
    o.connect(lp).connect(g).connect(this.music);
    o.start(t);
    o.stop(t + dur + 0.1);
  }

  /** Sine 808 with soft saturation and a long tail. */
  sub808(t: number, dur: number, midi: number, vel = 1, glideFrom?: number) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    if (glideFrom !== undefined) {
      o.frequency.setValueAtTime(hz(glideFrom), t);
      o.frequency.exponentialRampToValueAtTime(hz(midi), t + 0.09);
    } else o.frequency.value = hz(midi);
    const sh = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2);
    }
    sh.curve = curve;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.55 * vel, t + 0.005);
    g.gain.setTargetAtTime(0.0001, t + 0.05, Math.max(0.15, dur / 2.5));
    o.connect(sh).connect(g).connect(this.music);
    o.start(t);
    o.stop(t + dur + 0.6);
  }

  pad(t: number, dur: number, notes: number[], vel = 1, cutoff = 1500, verb = 0.55) {
    const { ctx } = this;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    lp.Q.value = 0.4;
    const g = ctx.createGain();
    const atk = Math.min(0.7, dur * 0.3);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.055 * vel, t + atk);
    g.gain.setValueAtTime(0.055 * vel, t + dur - 0.05);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.6);
    lp.connect(g).connect(this.music);
    this.send(g, verb);
    const sides = [-0.35, 0.35].map((v) => {
      const pn = ctx.createStereoPanner();
      pn.pan.value = v;
      pn.connect(lp);
      return pn;
    });
    for (const n of notes) {
      for (const det of [-8, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(n);
        o.detune.value = det;
        o.connect(sides[det < 0 ? 0 : 1]);
        o.start(t);
        o.stop(t + dur + 0.7);
      }
    }
  }

  /** Electric-piano-ish: sine + octave partial with a little tremolo. */
  keys(t: number, dur: number, notes: number[], vel = 1, verb = 0.35) {
    const { ctx } = this;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.13 * vel, t + 0.006);
    g.gain.setTargetAtTime(0.05 * vel, t + 0.02, 0.5);
    g.gain.setValueAtTime(0.05 * vel, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.35);
    const trem = ctx.createGain();
    trem.gain.value = 1;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.6;
    const depth = ctx.createGain();
    depth.gain.value = 0.18;
    lfo.connect(depth).connect(trem.gain);
    lfo.start(t);
    lfo.stop(t + dur + 0.4);
    g.connect(trem).connect(this.music);
    this.send(trem, verb);
    for (const n of notes) {
      for (const [mult, amp] of [[1, 1], [2, 0.22], [3, 0.06]] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = hz(n) * mult;
        const a = ctx.createGain();
        a.gain.value = amp / notes.length ** 0.5;
        o.connect(a).connect(g);
        o.start(t);
        o.stop(t + dur + 0.4);
      }
    }
  }

  pluck(t: number, midi: number, vel = 1, opts: { delay?: number; verb?: number; bright?: number; pan?: number } = {}) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = hz(midi);
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = hz(midi) * 1.002;
    const m2 = ctx.createGain();
    m2.gain.value = 0.35;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    const b = opts.bright ?? 1;
    lp.frequency.setValueAtTime(5200 * b, t);
    lp.frequency.exponentialRampToValueAtTime(700, t + 0.22);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.12 * vel, 0.003, 0.32);
    const pn = ctx.createStereoPanner();
    pn.pan.value = opts.pan ?? 0;
    o.connect(lp);
    o2.connect(m2).connect(lp);
    lp.connect(g).connect(pn).connect(this.music);
    this.send(pn, opts.verb ?? 0.25, opts.delay ?? 0.35);
    o.start(t);
    o2.start(t);
    o.stop(t + 0.45);
    o2.stop(t + 0.45);
  }

  /** FM bell. */
  bell(t: number, midi: number, vel = 1, decay = 1.6, opts: { delay?: number; verb?: number; pan?: number } = {}) {
    const { ctx } = this;
    const car = ctx.createOscillator();
    car.frequency.value = hz(midi);
    const mod = ctx.createOscillator();
    mod.frequency.value = hz(midi) * 3.5;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(hz(midi) * 2.2, t);
    idx.gain.exponentialRampToValueAtTime(hz(midi) * 0.05, t + decay * 0.6);
    mod.connect(idx).connect(car.frequency);
    const g = ctx.createGain();
    this.env(g.gain, t, 0.1 * vel, 0.002, decay);
    const pn = ctx.createStereoPanner();
    pn.pan.value = opts.pan ?? 0;
    car.connect(g).connect(pn).connect(this.music);
    this.send(pn, opts.verb ?? 0.45, opts.delay ?? 0.3);
    car.start(t);
    mod.start(t);
    car.stop(t + decay + 0.1);
    mod.stop(t + decay + 0.1);
  }
}

/** Voice a chord (root + intervals) into a comfortable register around `centre`. */
export function voice(root: number, intervals: readonly number[], centre = 60): number[] {
  return intervals.map((iv) => {
    let n = root + iv;
    while (n < centre - 7) n += 12;
    while (n > centre + 8) n -= 12;
    return n;
  }).sort((a, b) => a - b);
}

export const CHORD = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  maj9: [0, 4, 7, 11, 14],
  min9: [0, 3, 7, 10, 14],
  sus2: [0, 2, 7],
  add9: [0, 4, 7, 14],
} as const;
