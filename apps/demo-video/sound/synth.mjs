// A small stereo synthesizer: enough for the film's score, and no samples.
import { Buffer } from 'node:buffer';

export const RATE = 48_000;
const TAU = Math.PI * 2;

/** A stereo buffer that sounds are added to. */
export class Track {
  constructor(seconds) {
    this.length = Math.ceil(seconds * RATE);
    this.left = new Float32Array(this.length);
    this.right = new Float32Array(this.length);
  }

  /** Adds `sound(t, i)`, a mono voice `seconds` long, at `at`, panned -1 to 1. */
  add(at, seconds, sound, { gain = 1, pan = 0 } = {}) {
    const start = Math.round(at * RATE);
    const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
    const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = 0; i < seconds * RATE; i++) {
      const j = start + i;
      if (j < 0 || j >= this.length) continue;
      const v = sound(i / RATE, i);
      this.left[j] += v * l;
      this.right[j] += v * r;
    }
  }

  /** Adds another track, shaped over time by `level(t)`. */
  mix(other, level = () => 1) {
    for (let i = 0; i < this.length; i++) {
      const g = level(i / RATE);
      this.left[i] += other.left[i] * g;
      this.right[i] += other.right[i] * g;
    }
  }

  each(change) {
    for (const side of [this.left, this.right]) change(side);
    return this;
  }
}

// Repeatable noise, so a render sounds the same every time.
let seed = 7;
export const noise = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
};

export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const sine = (f, t) => Math.sin(TAU * f * t);

/** Attack, then an exponential fall. */
export const hit = (t, attack, fall) => (t < attack ? t / attack : Math.exp(-(t - attack) / fall));

/** Rises over `a`, holds, and falls over the last `r` of `length`. */
export const swell = (t, length, a, r) => Math.min(1, t / a, Math.max(0, (length - t) / r)) ** 1.5;

/** A two-pole resonant filter whose cutoff can move. */
export function filter(kind, q = 0.7) {
  let low = 0;
  let band = 0;
  return (v, cutoff) => {
    const f = 2 * Math.sin((Math.PI * Math.min(cutoff, RATE / 6.5)) / RATE);
    const high = v - low - band / q;
    band += f * high;
    low += f * band;
    return kind === 'low' ? low : kind === 'high' ? high : band;
  };
}

/** A saw without the harsh top: its corner is rounded to a sample. */
export function saw(f, phase = 0) {
  let p = phase;
  const step = f / RATE;
  return () => {
    p += step;
    if (p >= 1) p -= 1;
    let v = 2 * p - 1;
    if (p < step) v -= (p / step) * 2 - (p / step) ** 2 - 1;
    else if (p > 1 - step) v -= ((p - 1) / step) ** 2 + 2 * ((p - 1) / step) + 1;
    return v;
  };
}

/** A hall: eight damped delay lines that feed one another. */
export function reverb(track, { decay = 0.84, damp = 0.35 } = {}) {
  const out = new Track(track.length / RATE);
  const sizes = [1557, 1867, 2203, 2539, 2903, 3251, 3571, 4001].map((n) => Math.round(n * 1.35));
  const lines = sizes.map((n) => new Float32Array(n));
  const at = sizes.map(() => 0);
  const dull = sizes.map(() => 0);
  for (let i = 0; i < track.length; i++) {
    let sum = 0;
    const taps = lines.map((line, n) => {
      dull[n] += (line[at[n]] - dull[n]) * (1 - damp);
      sum += dull[n];
      return dull[n];
    });
    const back = sum * 0.25;
    let l = 0;
    let r = 0;
    for (let n = 0; n < 8; n++) {
      const input = n % 2 ? track.right[i] : track.left[i];
      lines[n][at[n]] = input * 0.35 + (taps[n] - back) * decay;
      at[n] = (at[n] + 1) % sizes[n];
      if (n % 2) r += taps[n];
      else l += taps[n];
    }
    out.left[i] = l * 0.5;
    out.right[i] = r * 0.5;
  }
  return out;
}

/** An echo that crosses from side to side. */
export function echo(track, time, feedback = 0.42) {
  const out = new Track(track.length / RATE);
  const n = Math.round(time * RATE);
  for (let i = n; i < track.length; i++) {
    out.left[i] = track.right[i - n] + out.right[i - n] * feedback;
    out.right[i] = track.left[i - n] * 0.6 + out.left[i - n] * feedback;
  }
  return out;
}

/** 16-bit stereo WAV. */
export function wav({ left, right, length }) {
  const data = Buffer.alloc(44 + length * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + length * 4, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(length * 4, 40);
  for (let i = 0; i < length; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  return data;
}
