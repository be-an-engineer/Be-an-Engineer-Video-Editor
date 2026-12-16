// The master bus: one volume for the whole mix and an optional limiter, built the same way for the live preview and
// for the export (so what you hear is what you export).
//
// The limiter is a soft clipper, not a compressor: below the knee the signal passes untouched, above it peaks are bent
// towards a ceiling just under full scale. It has no memory, so the export can render in separate windows and still
// come out sample-identical to one long render.

import type { Master } from '../core/types';

export const DEFAULT_MASTER: Master = { gainDb: 0, limiter: false };

const KNEE = 0.8; // about -1.9 dBFS: below this nothing is changed
const CEILING = 0.94; // about -0.5 dBFS
const RANGE = 4; // the curve covers inputs up to 4x full scale (+12 dB over)

let curve: Float32Array<ArrayBuffer> | null = null;
function limiterCurve(): Float32Array<ArrayBuffer> {
  if (curve) return curve;
  const n = 8193;
  curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * RANGE;
    const a = Math.abs(x);
    const y = a <= KNEE ? a : KNEE + (CEILING - KNEE) * Math.tanh((a - KNEE) / (CEILING - KNEE));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export interface MasterBus {
  /** Connect every source here. */
  input: GainNode;
  /** Connect this to the destination (and meters). */
  output: AudioNode;
  set(master: Master | undefined): void;
}

export function createMasterBus(ctx: BaseAudioContext, master?: Master): MasterBus {
  const input = ctx.createGain();
  const pre = ctx.createGain();
  const shaper = ctx.createWaveShaper();
  shaper.oversample = '4x';
  const post = ctx.createGain();
  input.connect(pre).connect(shaper).connect(post);
  const bus: MasterBus = {
    input,
    output: post,
    set(m) {
      const cur = m ?? DEFAULT_MASTER;
      input.gain.value = Math.pow(10, (cur.gainDb || 0) / 20);
      if (cur.limiter) {
        // The shaper reads its input as -1..1, so the signal goes in divided by RANGE and the curve is drawn over that span.
        pre.gain.value = 1 / RANGE;
        shaper.curve = limiterCurve();
      } else {
        pre.gain.value = 1;
        shaper.curve = null;
      }
    },
  };
  bus.set(master);
  return bus;
}
