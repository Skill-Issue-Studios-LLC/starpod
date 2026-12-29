// Writes the film's soundtrack to out/score.wav: the music, the interface
// sounds, and the hosts' voices from the episode on screen.
// Usage: node sound/score.mjs
//
// 120 beats a minute, so a beat is half a second and a bar two, on the same
// grid as the cuts in src/Film.tsx.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SECONDS } from '../src/length.ts';
import { echo, filter, hit, hz, noise, RATE, reverb, saw, sine, swell, Track, wav } from './synth.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const BEAT = 0.5;

const pads = new Track(SECONDS);
const plucks = new Track(SECONDS);
const bass = new Track(SECONDS);
const drums = new Track(SECONDS);
const touches = new Track(SECONDS);
const air = new Track(SECONDS);
const voices = new Track(SECONDS);

const between = (t, ...spans) => spans.some(([from, to]) => t >= from && t < to);

// Two bars each. The film ends at home, on C.
const CHORDS = [
  { root: 45, notes: [57, 60, 64, 67, 71] },
  { root: 41, notes: [53, 60, 64, 67, 69] },
  { root: 48, notes: [55, 60, 64, 67, 74] },
  { root: 43, notes: [55, 59, 62, 69, 74] }
];
const chordAt = (t) => CHORDS[Math.floor((t + 0.001) / 4 + 3.5) % 4];

// ---- Music

// The filter opens with the film: closed under the voice, wide at the drop.
const openness = (t) =>
  t < 10 ? 420 + t * 25 : t < 16 ? 900 : t < 18 ? 900 + (t - 16) * 900 : t < 28 ? 3000 : t < 32 ? 700 + (t - 28) * 500 : t < 50 ? 3200 : t < 53 ? 2400 : 1500;

const changes = [0, 2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 53, 55.5];
changes.forEach((from, i) => {
  const length = (changes[i + 1] ?? SECONDS) - from + 0.7;
  const { notes } = i >= changes.length - 1 ? CHORDS[2] : from === 53 ? CHORDS[3] : chordAt(from);
  notes.forEach((note, n) => {
    for (const [cents, pan] of [[-7, -0.8], [6, 0.8]]) {
      const wave = saw(hz(note) * 2 ** (cents / 1200), (n * 0.37 + pan) % 1 < 0 ? 0.5 : 0.2);
      const tone = filter('low', 0.8);
      pads.add(from, length, (t) => tone(wave(), openness(from + t)) * swell(t, length, from === 18 ? 0.02 : 0.6, 0.9), {
        gain: 0.05,
        pan
      });
    }
  });
});

const PATTERN = [0, 2, 4, 1, 3, 2, 4, 3];
for (let step = 0; step * (BEAT / 2) < 55; step++) {
  const at = step * (BEAT / 2);
  const quiet = between(at, [0, 10], [27, 32]);
  if (quiet && step % 4 !== 0) continue;
  if (between(at, [10, 12], [53, 55])) continue;
  const { notes } = chordAt(at);
  const note = notes[PATTERN[step % 8]] + (between(at, [18, 27], [32, 50]) && step % 3 === 0 ? 24 : 12);
  const f = hz(note);
  const bright = quiet ? 0.7 : 1.5;
  plucks.add(at, 0.9, (t) => Math.sin(Math.PI * 2 * f * t + bright * Math.exp(-t * 22) * sine(f * 2.001, t)) * hit(t, 0.002, 0.16), {
    gain: quiet ? 0.05 : 0.075,
    pan: ((step % 5) - 2) * 0.32
  });
}

const grooves = [[12, 18], [18, 27], [32, 50]];
for (let step = 0; step * (BEAT / 2) < SECONDS; step++) {
  const at = step * (BEAT / 2);
  const full = between(at, [18, 27], [32, 50]);
  if (full && step % 2 === 1) {
    const f = hz(chordAt(at).root - 12);
    const wave = saw(f);
    const tone = filter('low', 1.1);
    bass.add(at, 0.3, (t) => (tone(wave(), 180 + 900 * Math.exp(-t * 16)) * 0.7 + sine(f, t)) * hit(t, 0.004, 0.13), { gain: 0.24 });
  }
  if (!between(at, ...grooves)) continue;
  if (step % 2 === 0 && !between(at, [17, 18])) {
    const soft = at < 18;
    drums.add(at, 0.4, (t) => Math.sin(2 * Math.PI * (46 * t + 5.2 * (1 - Math.exp(-t * 32)))) * hit(t, 0.001, 0.12), { gain: soft ? 0.3 : 0.6 });
    if (!soft) drums.add(at, 0.012, (t) => noise() * (1 - t / 0.012), { gain: 0.1 });
  }
  if (full && step % 4 === 2) {
    const body = filter('band', 1.4);
    for (const late of [0, 0.011, 0.023]) {
      drums.add(at + late, 0.2, (t) => body(noise(), 1700) * hit(t, 0.001, late === 0.023 ? 0.07 : 0.008), { gain: 0.16, pan: 0.1 });
    }
  }
  const tick = filter('high', 0.7);
  drums.add(at, 0.09, (t) => tick(noise(), 7600) * hit(t, 0.001, step % 2 ? 0.032 : 0.012), { gain: full ? 0.075 : 0.03, pan: 0.28 });
}

// ---- Moves and cuts

/** Air that rises to `at`. */
const riser = (at, length, gain) => {
  const body = filter('band', 1.2);
  air.add(at - length, length, (t) => body(noise(), 350 + 5200 * (t / length) ** 2.4) * (t / length) ** 2.2, { gain });
};
/** Air that passes, as the camera does. */
const pass = (at, length = 0.6, gain = 0.13, way = 1) => {
  for (const side of [-1, 1]) {
    const body = filter('band', 0.9);
    air.add(at, length, (t) => {
      const k = t / length;
      return body(noise(), 300 + 1900 * Math.sin(Math.PI * k)) * Math.sin(Math.PI * k) ** 2 * (0.5 + side * way * (k - 0.5));
    }, { gain, pan: side * 0.9 });
  }
};
/** A deep landing. */
const land = (at, gain = 0.5) => {
  air.add(at, 1.8, (t) => Math.sin(2 * Math.PI * (34 * t + 3.4 * (1 - Math.exp(-t * 13)))) * hit(t, 0.002, 0.42), { gain });
  const body = filter('low', 0.7);
  air.add(at, 1.5, (t) => body(noise(), 300 + 4200 * Math.exp(-t * 7)) * hit(t, 0.001, 0.26), { gain: gain * 0.34 });
};

pass(1.55, 1.3, 0.14);
riser(10, 1.1, 0.2);
land(10, 0.55);
pass(12, 0.7, 0.1, -1);
pass(15, 0.6, 0.09);
riser(18, 2, 0.34);
land(18, 0.62);
pass(20.7, 0.7, 0.12, -1);
pass(24.2, 0.9, 0.12);
riser(32, 1, 0.24);
land(32, 0.45);
pass(32.55, 1, 0.18);
pass(34.4, 1.2, 0.1, -1);
for (const at of [37, 39, 41]) pass(at - 0.12, 0.5, 0.12, at === 39 ? -1 : 1);
for (const at of [43, 44, 45, 46]) pass(at, 0.55, 0.17, at % 2 ? 1 : -1);
pass(47, 1.5, 0.12);
riser(53, 2.4, 0.26);
pass(50.3, 1.8, 0.15, -1);
land(53, 0.6);
land(55.5, 0.4);

// ---- The interface

/** A button going down. */
const click = (at, gain = 0.5) => {
  touches.add(at, 0.05, (t) => sine(2100, t) * hit(t, 0.0006, 0.004) + noise() * 0.5 * hit(t, 0.0003, 0.002), { gain });
  touches.add(at + 0.075, 0.05, (t) => sine(1500, t) * hit(t, 0.0006, 0.005), { gain: gain * 0.4 });
  touches.add(at, 0.12, (t) => sine(170, t) * hit(t, 0.001, 0.025), { gain: gain * 0.8 });
};
const key = (at, i) => {
  const body = filter('band', 3);
  touches.add(at, 0.04, (t) => body(noise(), 1900 + (i % 4) * 330) * hit(t, 0.0005, 0.008), { gain: 0.34, pan: ((i % 5) - 2) * 0.12 });
};
/** A bright answer: something was found. */
const chime = (at, notes, gain = 0.09) =>
  notes.forEach((note, i) =>
    touches.add(at + i * 0.07, 1.6, (t) => (sine(hz(note), t) + 0.3 * sine(hz(note) * 2.76, t) * Math.exp(-t * 9)) * hit(t, 0.002, 0.4), {
      gain,
      pan: i * 0.3 - 0.3
    })
  );

click(1.5);
for (let i = 0; i < 23; i++) key(12.03 + i * 0.062, i);
click(14.48, 0.4);
chime(15.05, [76, 79, 83]);
click(17.2, 0.4);
for (let i = 0; i < 3; i++) key(21.35 + i * 0.14, i);
click(24, 0.3);
for (let i = 0; i < 9; i++) key(24.52 + i * 0.1, i);
chime(25.75, [76, 81], 0.07);
click(27.2, 0.45);
click(32.48, 0.4);
click(37.5, 0.35);
click(39.9, 0.35);
click(41.5, 0.35);
chime(55.6, [72, 79, 84, 88], 0.1);

// ---- The hosts

const EPISODE = 'https://episode.flightcast.com/hls/v/01M7DY5A0MWAVSF36MT2CA45MT.m3u8';
/** Plays the episode from `cue` to `end` at `at`, as the picture does. */
function speak(at, cue, end) {
  const file = here(`../public/captures/voice-${cue}-${end}.raw`);
  if (!existsSync(file)) {
    execFileSync('ffmpeg', ['-v', 'error', '-ss', `${cue}`, '-t', `${end - cue}`, '-i', EPISODE, '-map', '0:a:0', '-af', 'highpass=f=70,loudnorm=I=-16:TP=-2', '-ac', '1', '-ar', `${RATE}`, '-f', 'f32le', `${file}.part`]);
    renameSync(`${file}.part`, file);
  }
  const samples = new Float32Array(execFileSync('cat', [file], { maxBuffer: 2 ** 26 }).buffer.slice(0));
  const length = end - cue;
  voices.add(at, length, (t, i) => (samples[i] ?? 0) * Math.min(1, t / 0.04, (length - t) / 0.12), { gain: 1.25 });
}
// Each line starts where its clip puts the playhead: see the `media` marks in
// the clips' JSON, and the paces in src/Film.tsx.
speak(1.574, 65.9, 73.55);
speak(28 + (42.6 - 43.24), 42.6, 45.05);

// ---- Mix

// The music breathes with the kick, and steps back for the voices.
const pump = (t) => (between(t, [18, 27], [32, 50]) ? 1 - 0.62 * Math.exp(-(t % BEAT) / 0.11) : 1);
const under = (t) => {
  const ramp = (from, to, low) => (t < from - 0.3 || t > to + 0.5 ? 1 : t < from ? 1 - (1 - low) * ((t - from + 0.3) / 0.3) : t > to ? low + (1 - low) * ((t - to) / 0.5) : low);
  return ramp(1.7, 9.2, 0.42) * ramp(27.5, 29.7, 0.4);
};

const wet = new Track(SECONDS);
wet.mix(pads, () => 0.35);
wet.mix(plucks, () => 0.9);
wet.mix(touches, () => 0.35);
wet.mix(air, () => 0.3);
wet.mix(drums, () => 0.06);
const hall = reverb(wet);
const echoes = echo(plucks, BEAT * 0.75);

const master = new Track(SECONDS);
master.mix(pads, (t) => pump(t) * under(t));
master.mix(plucks, (t) => under(t) * (0.6 + 0.4 * pump(t)));
master.mix(echoes, (t) => 0.42 * under(t) * pump(t));
master.mix(hall, (t) => 0.75 * under(t) * (0.5 + 0.5 * pump(t)));
master.mix(bass, pump);
master.mix(drums);
master.mix(air);
master.mix(touches);
master.each((side) => {
  for (let i = 0; i < side.length; i++) {
    const t = i / RATE;
    side[i] = Math.tanh(side[i] * 1.35) * Math.min(1, (SECONDS - t) / 1.6);
  }
});
master.mix(voices, () => 0.72);

mkdirSync(here('../out'), { recursive: true });
const raw = here('../out/score-raw.wav');
writeFileSync(raw, wav(master));
// Loud enough for a feed, with room left at the top for the encoders.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-af', 'highpass=f=28,loudnorm=I=-14:TP=-2:LRA=9', '-ar', `${RATE}`, here('../out/score.wav')]);
console.log('out/score.wav');
