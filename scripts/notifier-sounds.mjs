#!/usr/bin/env node
// The sounds of pi-notifier, made here from sine waves, noise and a plucked-string model: no recording, nothing of
// anyone else's, under this repository's licence. Each event has several sounds made for it, and each is its own idea
// (a tune, a rhythm and a way of making the sound), so that they can be told apart; the settings choose one for each
// event, and its names and defaults are in extensions/pi-notifier/sounds.ts.
//
//   node scripts/notifier-sounds.mjs [folder]   every sound as <name>.wav, into extensions/pi-notifier/sounds/ by default
//
// 32 kHz, 16-bit, mono WAV, as `afplay` plays them. 32 kHz holds everything up to 16 kHz, which a laptop's speakers barely
// play and few ears hear; it keeps the files a third smaller than 48 kHz would.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RATE = 32_000;
const TAU = 2 * Math.PI;
// Overtones above this are left out: a WAV of this rate cannot hold them, and they would fold back as other pitches.
const HIGHEST = RATE / 2.2;

/** A note's pitch by name, equal temperament from A4 = 440 Hz. */
const pitch = (name) => {
  const [, letter, accidental, octave] = /^([A-G])(#|b)?(\d)$/.exec(name);
  const step = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0);
  return 440 * 2 ** ((step + (Number(octave) - 4) * 12) / 12);
};

const samples = (seconds) => new Float64Array(Math.round(seconds * RATE));
/** 0 before 0, 1 after 1, an S-curve between: a glide that starts and ends gently. */
const smooth = (x) => { const y = Math.min(1, Math.max(0, x)); return y * y * (3 - 2 * y); };

/** White noise from a fixed seed, so a candidate sounds the same each time it is made. */
function noise(seconds, seed) {
  let state = seed >>> 0 || 1;
  return samples(seconds).map(() => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 31 - 1; });
}

/** `part` added into `out` from `start` seconds, at `gain`. */
function mix(out, part, start = 0, gain = 1) {
  const from = Math.round(start * RATE);
  for (let i = 0; i < part.length && from + i < out.length; i++) out[from + i] += part[i] * gain;
  return out;
}

/** Each sample times `shape(t)`. */
const shaped = (signal, shape) => signal.map((value, i) => value * shape(i / RATE));
/** Up in `attack` seconds, then away with a time constant of `ring`. */
const strike = (attack, ring) => (t) => Math.min(1, t / attack) * Math.exp(-t / ring);

/**
 * A pitched voice: overtones as [ratio to the pitch, loudness, how long it rings in seconds], with a glide of the pitch
 * over time, vibrato [rate, depth, seconds before it is full], tremolo [rate, depth], or frequency modulation
 * { ratio, index, ring } for the bright edge of a strike (an electric piano, a steel drum).
 */
function voice(frequency, seconds, { partials = [[1, 1, 1]], attack = 0.002, release = 0.015, glide, vibrato, tremolo, fm } = {}) {
  const out = samples(seconds);
  const phases = partials.map(() => 0);
  const fade = Math.max(1, Math.round(release * RATE));
  let modulator = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    let base = frequency * (glide ? glide(t) : 1);
    if (vibrato) base *= 1 + vibrato[1] * Math.sin(TAU * vibrato[0] * t) * (vibrato[2] ? Math.min(1, t / vibrato[2]) : 1);
    let bend = 0;
    if (fm) { modulator += (TAU * base * fm.ratio) / RATE; bend = fm.index * Math.exp(-t / fm.ring) * Math.sin(modulator); }
    let value = 0;
    partials.forEach(([ratio, level, ring], k) => {
      if (base * ratio >= HIGHEST) return;
      phases[k] += (TAU * base * ratio) / RATE;
      value += level * Math.exp(-t / ring) * Math.sin(phases[k] + bend);
    });
    const swell = tremolo ? 1 - tremolo[1] * (0.5 - 0.5 * Math.cos(TAU * tremolo[0] * t)) : 1;
    out[i] = value * swell * Math.min(1, t / attack) * Math.min(1, (out.length - 1 - i) / fade);
  }
  return out;
}

/** A sawtooth (every overtone), or with `odd` a square wave, at `frequencyOf(t)`. */
function wave(frequencyOf, seconds, odd = false) {
  const out = samples(seconds);
  const phases = new Float64Array(61);
  for (let i = 0; i < out.length; i++) {
    const frequency = frequencyOf(i / RATE);
    let value = 0;
    for (let k = 1; k <= 60 && frequency * k < HIGHEST; k += odd ? 2 : 1) {
      phases[k] += (TAU * frequency * k) / RATE;
      value += Math.sin(phases[k]) / k;
    }
    out[i] = value;
  }
  return out;
}

/** A two-pole filter ("lowpass", "highpass" or "bandpass"), its frequency a number or a function of time. */
function filter(signal, type, frequency, q = 0.707) {
  const out = new Float64Array(signal.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0, b1, b2, a1, a2;
  for (let i = 0; i < signal.length; i++) {
    if (i % 16 === 0) {
      const f = Math.min(HIGHEST, Math.max(20, typeof frequency === "function" ? frequency(i / RATE) : frequency));
      const w = (TAU * f) / RATE, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
      [b0, b1, b2] = type === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : type === "highpass" ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
      [b0, b1, b2, a1, a2] = [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
    }
    const y = b0 * signal[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, signal[i], y1, y];
    out[i] = y;
  }
  return out;
}

/**
 * A plucked string (Karplus-Strong): a burst of noise goes round a delay one period long and loses its highs each
 * time, as a string does. `damp` is how much of it survives each round.
 */
function pluck(frequency, seconds, { seed, damp = 0.996, bright = 0.6 }) {
  const out = samples(seconds);
  const period = RATE / frequency - 0.5;
  const burst = filter(noise(Math.ceil(period) / RATE + 1 / RATE, seed), "lowpass", 1500 + 9000 * bright);
  const at = (x) => { if (x < 0) return 0; const a = Math.floor(x), part = x - a; return out[a] * (1 - part) + out[a + 1] * part; };
  for (let i = 0; i < out.length; i++) out[i] = (burst[i] ?? 0) + damp * 0.5 * (at(i - period) + at(i - period - 1));
  // The noise burst has a little DC in it, which the loop keeps; the highpass takes it out.
  return shaped(filter(out, "highpass", 30), (t) => Math.min(1, (seconds - t) / 0.03));
}

/** The signal again every `delay` seconds, softer and darker each time, for `tail` seconds more. */
function echo(signal, delay, feedback, tail) {
  const out = new Float64Array(signal.length + Math.round(tail * RATE));
  out.set(signal);
  const d = Math.round(delay * RATE);
  let soft = 0;
  for (let i = d; i < out.length; i++) { soft += 0.45 * (out[i - d] - soft); out[i] += feedback * soft; }
  return out;
}

/** A small room: four feedback delays in parallel, then two all-pass filters (Schroeder), mixed in at `amount`. */
function room(dry, amount) {
  const combs = [0.0297, 0.0371, 0.0411, 0.0437].map((seconds) => Math.round(seconds * RATE));
  const wet = new Float64Array(dry.length);
  for (const delay of combs) {
    const line = new Float64Array(dry.length);
    for (let i = 0; i < dry.length; i++) line[i] = dry[i] + (i >= delay ? 0.72 * line[i - delay] : 0);
    for (let i = 0; i < dry.length; i++) wet[i] += line[i] / combs.length;
  }
  let signal = wet;
  for (const [seconds, gain] of [[0.005, 0.7], [0.0017, 0.7]]) {
    const delay = Math.round(seconds * RATE);
    const next = new Float64Array(signal.length);
    for (let i = 0; i < signal.length; i++) next[i] = -gain * signal[i] + (i >= delay ? signal[i - delay] + gain * next[i - delay] : 0);
    signal = next;
  }
  return dry.map((value, i) => value + amount * signal[i]);
}

/** Fewer samples a second and fewer steps of loudness, as an old game console's sound chip had. */
function crush(signal, hold, steps) {
  const peak = signal.reduce((most, value) => Math.max(most, Math.abs(value)), 0) || 1;
  let kept = 0;
  return signal.map((value, i) => { if (i % hold === 0) kept = (Math.round((value / peak) * steps) / steps) * peak; return kept; });
}

// The instruments the candidates share.
const kalimba = (name, seconds) => mix(voice(pitch(name), seconds, { partials: [[1, 1, 0.45], [2, 0.06, 0.2], [5.93, 0.28, 0.03]], attack: 0.0015 }), shaped(filter(noise(0.01, 7), "bandpass", 4000, 1), strike(0.0005, 0.002)), 0, 0.3);
const marimba = (name, seconds) => voice(pitch(name), seconds, { partials: [[1, 1, 0.32], [3.93, 0.3, 0.05], [9.4, 0.06, 0.015]], attack: 0.0015 });
const glass = (name, seconds) => voice(pitch(name), seconds, { partials: [[1, 1, 1.1], [2.76, 0.45, 0.45], [5.4, 0.2, 0.22], [8.93, 0.08, 0.1]], attack: 0.003 });
// A drop of water: the pitch leaps up as the bubble closes.
const drop = (frequency, seconds) => voice(frequency, seconds, { partials: [[1, 1, 0.045]], attack: 0.001, glide: (t) => 1 + 1.3 * (1 - Math.exp(-t / 0.018)) });
const chip = (frequency, seconds, ring = 10) => voice(frequency, seconds, { partials: [1, 3, 5, 7, 9, 11, 13].map((k) => [k, 1 / k, ring]), attack: 0.001, release: 0.005 });
const steel = (name, seconds) => voice(pitch(name), seconds, { partials: [[1, 1, 0.5], [2, 0.55, 0.25], [3, 0.3, 0.12], [4.17, 0.12, 0.06]], attack: 0.002, fm: { ratio: 1, index: 1.2, ring: 0.05 } });
const piano = (name, seconds, glide) => voice(pitch(name), seconds, { partials: [[1, 1, 0.8], [2, 0.2, 0.4], [14, 0.05, 0.02]], attack: 0.002, glide, fm: { ratio: 1, index: 1.6, ring: 0.3 } });
const vibe = (name, seconds) => voice(pitch(name), seconds, { partials: [[1, 1, 1.3], [4, 0.22, 0.2], [10.2, 0.04, 0.04]], attack: 0.002, tremolo: [5.5, 0.5] });
const click = (frequency, seed) => mix(voice(frequency, 0.06, { partials: [[1, 1, 0.012], [2.7, 0.35, 0.006]], attack: 0.0005 }), shaped(filter(noise(0.02, seed), "bandpass", frequency * 1.6, 2), strike(0.0003, 0.003)), 0, 1.5);
const knock = (seed) => mix(voice(210, 0.16, { partials: [[1, 1, 0.035], [2.3, 0.6, 0.025], [3.9, 0.3, 0.015]], attack: 0.0008, glide: (t) => 1 - 0.12 * Math.min(1, t / 0.04) }), shaped(filter(noise(0.04, seed), "bandpass", 1200, 1.5), strike(0.0005, 0.006)), 0, 1.2);
const deskBell = (seed) => mix(voice(pitch("G6"), 1.3, { partials: [[1, 1, 1], [2.61, 0.45, 0.4], [4.8, 0.2, 0.2], [7.4, 0.07, 0.08]], attack: 0.001 }), shaped(filter(noise(0.01, seed), "bandpass", 7000, 1), strike(0.0002, 0.0015)), 0, 0.6);
const drum = (frequency, seed) => mix(voice(frequency, 0.4, { partials: [[1, 1, 0.13], [1.59, 0.5, 0.06], [2.14, 0.35, 0.04], [2.65, 0.2, 0.03]], attack: 0.001, glide: (t) => 1 - 0.3 * Math.min(1, t / 0.08) }), shaped(filter(noise(0.05, seed), "lowpass", 1200), strike(0.0005, 0.01)), 0, 0.6);
const whistle = (frequencyOf, seconds, seed) => shaped(mix(voice(1, seconds, { partials: [[1, 1, 100], [2, 0.04, 100]], glide: frequencyOf }), filter(noise(seconds, seed), "bandpass", frequencyOf, 12), 0, 0.5), (t) => Math.min(1, t / 0.03) * Math.min(1, (seconds - t) / 0.06));
const buzz = (from, to, seconds) => shaped(filter(wave((t) => from * (to / from) ** (t / seconds), seconds), "lowpass", 1300, 0.8), (t) => Math.min(1, t / 0.012) * Math.min(1, (seconds - t) / 0.04));
/** Notes as [name, start, length, gain] played on `instrument`, into a track `seconds` long. */
const tune = (seconds, instrument, notes) => notes.reduce((out, [name, start, length, gain = 1]) => mix(out, instrument(name, length), start, gain), samples(seconds));

/**
 * The sounds made for each event, and the event's loudness in dBFS (a subagent quieter than Pi itself). The loudness
 * is the same for every sound of an event, so that none is chosen for being louder.
 */
export const SOUNDS = {
  complete: {
    level: -14,
    sounds: {
      kalimba: () => room(tune(1.4, kalimba, [["C6", 0, 0.7, 0.8], ["E6", 0.075, 0.7, 0.8], ["G6", 0.15, 0.7, 0.8], ["C7", 0.225, 1.1]]), 0.2),
      bloom: () => {
        // A chord of detuned sawtooth pairs, its filter opening and closing again: a pad that blooms.
        const chord = samples(1.7);
        ["C5", "E5", "G5", "D6"].forEach((name, i) => { for (const cents of [-6, 6]) mix(chord, wave(() => pitch(name) * 2 ** (cents / 1200), 1.7 - i * 0.04), i * 0.04, 0.25); });
        const opened = filter(chord, "lowpass", (t) => 400 + 3200 * Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 0.35) / 0.5), 0.9);
        return room(shaped(opened, (t) => Math.min(1, t / 0.2) * Math.exp(-Math.max(0, t - 0.3) / 0.45) * Math.min(1, (1.7 - t) / 0.1)), 0.35);
      },
      coin: () => mix(mix(samples(0.7), chip(pitch("B5"), 0.075), 0, 0.8), chip(pitch("E6"), 0.6, 0.18), 0.075),
      drops: () => room([[600, 0], [820, 0.09], [1050, 0.18], [1450, 0.3]].reduce((out, [frequency, at]) => mix(out, drop(frequency, 0.2), at), samples(0.9)), 0.3),
      steel: () => {
        const out = tune(1.4, steel, [["E5", 0, 0.9, 0.8], ["G5", 0.11, 0.9, 0.8]]);
        // The last note rolled, as a steel drum player holds a note.
        [1, 0.55, 0.45, 0.4].forEach((gain, i) => mix(out, steel("C6", 1), 0.22 + i * 0.065, gain));
        return room(out, 0.18);
      },
      swoosh: () => {
        const out = samples(1.6);
        const rise = filter(noise(0.42, 3), "bandpass", (t) => 300 * 2 ** ((t / 0.42) * 4), 1.4);
        mix(out, shaped(rise, (t) => (t / 0.42) ** 2 * Math.min(1, (0.42 - t) / 0.02)), 0, 2);
        mix(out, glass("E6", 1.2), 0.4);
        mix(out, glass("B6", 1.2), 0.4, 0.5);
        return room(out, 0.25);
      },
    },
  },
  subagent_complete: {
    level: -17,
    sounds: {
      tick: () => room(mix(mix(samples(0.4), click(2600, 1), 0), click(1900, 2), 0.1), 0.15),
      bubble: () => room(mix(mix(samples(0.4), drop(900, 0.22), 0), drop(1500, 0.16), 0.075, 0.45), 0.25),
      pluck: () => room(mix(mix(samples(0.9), pluck(pitch("E5"), 0.9, { seed: 2 }), 0), pluck(pitch("B5"), 0.83, { seed: 5 }), 0.07, 0.8), 0.15),
      sparkle: () => room([["E7", 0, 1], ["C7", 0.03, 0.85], ["A6", 0.065, 0.75], ["G7", 0.1, 0.6], ["D7", 0.14, 0.5], ["E7", 0.19, 0.4]].reduce((out, [name, at, gain]) => mix(out, voice(pitch(name), 0.25, { partials: [[1, 1, 0.045]], attack: 0.001 }), at, gain), samples(0.6)), 0.4),
      echo: () => room(echo(voice(pitch("G6"), 0.12, { partials: [[1, 1, 0.04], [2, 0.15, 0.02]] }), 0.11, 0.5, 0.5), 0.1),
    },
  },
  question: {
    level: -14,
    sounds: {
      hum: () => {
        // A sawtooth through the resonances of a voice saying "uh", its pitch rising a fifth: a hummed "hm?".
        const source = wave((t) => pitch("D4") * 2 ** ((7 / 12) * smooth((t - 0.12) / 0.4)) * (1 + 0.006 * Math.sin(TAU * 5.5 * t)), 0.62);
        const vowel = samples(0.62);
        for (const [frequency, q, gain] of [[650, 6, 1], [1100, 7, 0.6], [2500, 9, 0.25]]) mix(vowel, filter(source, "bandpass", frequency, q), 0, gain);
        return room(shaped(vowel, (t) => Math.min(1, t / 0.05) * Math.min(1, (0.62 - t) / 0.12)), 0.12);
      },
      piano: () => room(mix(mix(samples(1.1), piano("D5", 0.5), 0, 0.8), piano("A5", 0.9, (t) => 2 ** ((2 / 12) * smooth((t - 0.25) / 0.25))), 0.17), 0.2),
      sonar: () => {
        const ping = (name) => voice(pitch(name), 0.35, { partials: [[1, 1, 0.12], [2, 0.1, 0.05]], attack: 0.004, glide: (t) => 1 + 0.015 * Math.min(1, t / 0.3) });
        return room(echo(mix(mix(samples(0.5), ping("A5"), 0, 0.7), ping("E6"), 0.13), 0.19, 0.45, 0.9), 0.2);
      },
      whistle: () => {
        const out = mix(samples(0.85), whistle(() => pitch("D6"), 0.12, 4), 0);
        const rising = (t) => pitch("G5") * 2 ** ((7 / 12) * smooth(t / 0.3)) * (1 + 0.01 * Math.sin(TAU * 6 * t) * smooth((t - 0.25) / 0.1));
        return room(mix(out, whistle(rising, 0.5, 9), 0.2), 0.15);
      },
      marimba: () => room(tune(1, marimba, [["G5", 0, 0.5], ["A5", 0.09, 0.5], ["D6", 0.18, 0.8]]), 0.12),
      vibes: () => room(tune(1.6, vibe, [["E5", 0, 1.4, 0.8], ["B5", 0.2, 1.4]]), 0.25),
    },
  },
  permission: {
    level: -14,
    sounds: {
      knock: () => room([0, 0.13, 0.26].reduce((out, at, i) => mix(out, knock(11 + i), at, i ? 1 : 0.85), samples(0.6)), 0.12),
      bell: () => room(mix(mix(samples(1.6), deskBell(21), 0), deskBell(22), 0.17, 0.8), 0.12),
      trill: () => {
        // Two pitches swapped sixteen times a second, as a phone rings.
        const ring = () => voice(pitch("E6"), 0.32, { partials: [[1, 1, 10], [3, 0.12, 10]], attack: 0.008, release: 0.03, glide: (t) => (Math.sin(TAU * 16 * t) >= 0 ? 1 : pitch("C#6") / pitch("E6")) });
        return room(mix(mix(samples(0.9), ring(), 0), ring(), 0.45), 0.1);
      },
      pulse: () => {
        const out = samples(0.9);
        // Three pulses, the filter more open on each.
        for (const [at, cutoff, length] of [[0, 700, 0.12], [0.15, 1500, 0.12], [0.3, 3200, 0.5]]) {
          const tone = mix(wave(() => pitch("A4"), length), wave(() => pitch("E5"), length), 0, 0.7);
          mix(out, shaped(filter(tone, "lowpass", cutoff, 4), (t) => Math.min(1, t / 0.004) * Math.exp(-t / (length > 0.2 ? 0.2 : 0.06)) * Math.min(1, (length - t) / 0.01)), at);
        }
        return room(out, 0.15);
      },
      harp: () => room(["C5", "D5", "E5", "G5", "A5", "C6", "E6"].reduce((out, name, i) => mix(out, pluck(pitch(name), 1.1, { seed: 30 + i, damp: 0.997 }), i * 0.035, 0.7), samples(1.4)), 0.3),
    },
  },
  error: {
    level: -14,
    sounds: {
      thud: () => room(mix(mix(samples(0.75), drum(250, 41), 0), drum(185, 42), 0.17), 0.15),
      nope: () => room(mix(mix(samples(0.6), buzz(pitch("A3"), pitch("A3"), 0.13), 0), buzz(pitch("E3"), pitch("D3"), 0.24), 0.2), 0.08),
      trombone: () => {
        const out = samples(1.35);
        // Four notes a semitone apart going down, the filter following the breath, the last with vibrato.
        for (const [name, at, length] of [["D4", 0, 0.22], ["C#4", 0.21, 0.22], ["C4", 0.42, 0.22], ["B3", 0.63, 0.65]]) {
          const last = length > 0.3;
          const tone = wave((t) => pitch(name) * (last ? 1 + 0.018 * Math.sin(TAU * 5 * t) * Math.min(1, t / 0.2) : 1), length);
          const breath = (t) => Math.min(1, t / 0.04) * (last ? Math.exp(-t / 0.5) : 0.85) * Math.min(1, (length - t) / 0.05);
          mix(out, shaped(filter(tone, "lowpass", (t) => 350 + 1500 * breath(t), 1.5), breath), at);
        }
        return room(out, 0.12);
      },
      deflate: () => room(voice(760, 0.62, { partials: [[1, 1, 10], [2, 0.3, 10], [3, 0.12, 10]], attack: 0.01, release: 0.25, glide: (t) => Math.exp(-t * 2.3), vibrato: [11, 0.035, 0.35] }), 0.1),
      glitch: () => {
        const out = samples(0.65);
        for (const [frequency, at, length] of [[880, 0, 0.035], [880, 0.05, 0.035], [1320, 0.1, 0.025], [440, 0.135, 0.03]]) mix(out, chip(frequency, length), at, 0.6);
        mix(out, chip(196, 0.14), 0.2);
        mix(out, chip(147, 0.26), 0.34);
        return crush(out, 6, 10);
      },
      minor: () => room(tune(1.5, (name, length) => pluck(pitch(name), length, { seed: name.length + name.charCodeAt(0) }), [["A4", 0, 1.1], ["F4", 0.13, 1.1], ["D4", 0.26, 1.1]]), 0.2),
    },
  },
};

/** How loud a sound is heard, in dBFS: its loudest 0.3 s, without what is below 250 Hz (a laptop's speakers barely play it). */
export function loudness(signal) {
  const heard = filter(signal, "highpass", 250);
  const window = Math.round(0.3 * RATE);
  const sums = new Float64Array(heard.length + 1);
  for (let i = 0; i < heard.length; i++) sums[i + 1] = sums[i] + heard[i] * heard[i];
  let loudest = 0;
  for (let start = 0; start < heard.length; start += Math.round(0.01 * RATE)) loudest = Math.max(loudest, (sums[Math.min(heard.length, start + window)] - sums[start]) / window);
  return 10 * Math.log10(loudest || 1e-12);
}

/**
 * One sound as samples from -1 to 1, as loud as its event's level. A sharp sound (a pluck, a tick) whose peak would
 * pass 0.95 first has its peaks rounded off softly, by at most 6 dB, rather than all of it turned down.
 */
export function render(event, id) {
  const { level, sounds } = SOUNDS[event];
  const made = sounds[id]();
  const peak = made.reduce((most, value) => Math.max(most, Math.abs(value)), 0) || 1;
  const gain = Math.min(10 ** ((level - loudness(made)) / 20), (2 * 0.95) / peak);
  const fade = Math.round(0.02 * RATE);
  return made.map((value, i) => {
    let out = value * gain;
    if (Math.abs(out) > 0.7) out = Math.sign(out) * (0.7 + 0.25 * Math.tanh((Math.abs(out) - 0.7) / 0.25));
    return out * Math.min(1, (made.length - 1 - i) / fade);
  });
}

/** Samples as a 16-bit mono WAV file. */
export function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

// As a URL, so that a path with a space or a letter outside ASCII is the same on both sides.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../extensions/pi-notifier/sounds"));
  mkdirSync(folder, { recursive: true });
  for (const [event, { sounds }] of Object.entries(SOUNDS)) for (const id of Object.keys(sounds)) {
    const made = render(event, id);
    writeFileSync(join(folder, `${id}.wav`), wav(made));
    console.log(`${`${id}.wav`.padEnd(14)} ${event.padEnd(18)} ${(made.length / RATE).toFixed(2)} s  ${loudness(made).toFixed(1)} dBFS`);
  }
}
