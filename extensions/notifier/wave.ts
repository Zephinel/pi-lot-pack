/**
 * Sound as samples from -1 to 1, at the notifier's rate: how loud it is heard, how it is brought to a level, and how it
 * is read from and written to a WAV file. The sounds that come with the notifier (`scripts/notifier-sounds.mjs`) and the
 * sounds a user imports (`imported.ts`) both go through here, so that an imported sound is as loud as the others.
 */

/** 32 kHz holds everything up to 16 kHz, which a laptop's speakers barely play and few ears hear. */
export const RATE = 32_000;
const TAU = 2 * Math.PI;
/** Frequencies above this are left out: a WAV of this rate cannot hold them, and they would fold back as other pitches. */
export const HIGHEST = RATE / 2.2;

/** A two-pole filter ("lowpass", "highpass" or "bandpass"), its frequency a number or a function of time. */
export function filter(signal: ArrayLike<number>, type: "lowpass" | "highpass" | "bandpass", frequency: number | ((t: number) => number), q = 0.707): Float64Array {
  const out = new Float64Array(signal.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < signal.length; i++) {
    if (i % 16 === 0) {
      const f = Math.min(HIGHEST, Math.max(20, typeof frequency === "function" ? frequency(i / RATE) : frequency));
      const w = (TAU * f) / RATE, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
      [b0, b1, b2] = type === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : type === "highpass" ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
      [b0, b1, b2, a1, a2] = [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
    }
    const y = b0 * signal[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, signal[i]!, y1, y];
    out[i] = y;
  }
  return out;
}

/** How loud a sound is heard, in dBFS: its loudest 0.3 s, without what is below 250 Hz (a laptop's speakers barely play it). */
export function loudness(signal: ArrayLike<number>): number {
  const heard = filter(signal, "highpass", 250);
  const window = Math.round(0.3 * RATE);
  const sums = new Float64Array(heard.length + 1);
  for (let i = 0; i < heard.length; i++) sums[i + 1] = sums[i]! + heard[i]! * heard[i]!;
  let loudest = 0;
  for (let start = 0; start < heard.length; start += Math.round(0.01 * RATE)) loudest = Math.max(loudest, (sums[Math.min(heard.length, start + window)]! - sums[start]!) / window);
  return 10 * Math.log10(loudest || 1e-12);
}

/**
 * A sound brought to `level` dBFS. A sharp sound (a pluck, a tick) whose peak would pass 0.95 first has its peaks
 * rounded off softly, by at most 6 dB, rather than all of it turned down; the last 20 ms fade out, so it ends without a click.
 */
export function fit(made: ArrayLike<number>, level: number): Float64Array {
  let peak = 0;
  for (let i = 0; i < made.length; i++) peak = Math.max(peak, Math.abs(made[i]!));
  const gain = Math.min(10 ** ((level - loudness(made)) / 20), (2 * 0.95) / (peak || 1));
  const fade = Math.round(0.02 * RATE);
  const out = new Float64Array(made.length);
  for (let i = 0; i < made.length; i++) {
    let value = made[i]! * gain;
    if (Math.abs(value) > 0.7) value = Math.sign(value) * (0.7 + 0.25 * Math.tanh((Math.abs(value) - 0.7) / 0.25));
    out[i] = value * Math.min(1, (made.length - 1 - i) / fade);
  }
  return out;
}

/** Samples as a 16-bit mono WAV file at the notifier's rate. */
export function wav(samples: ArrayLike<number>): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** What a WAV file's format chunk says. */
export interface WavFormat { readonly encoding: "pcm" | "float"; readonly channels: number; readonly rate: number; readonly bits: number }

/** The format and the bytes of the samples of a WAV file, or `undefined` when it is not one this can read. */
function chunks(file: Buffer): { format: WavFormat; data: Buffer } | undefined {
  if (file.length < 12 || file.toString("latin1", 0, 4) !== "RIFF" || file.toString("latin1", 8, 12) !== "WAVE") return undefined;
  let format: WavFormat | undefined;
  let data: Buffer | undefined;
  for (let at = 12; at + 8 <= file.length;) {
    const id = file.toString("latin1", at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const body = file.subarray(at + 8, Math.min(file.length, at + 8 + size));
    if (id === "fmt " && body.length >= 16) {
      let tag = body.readUInt16LE(0);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of its sub-format.
      if (tag === 0xfffe && body.length >= 26) tag = body.readUInt16LE(24);
      const encoding = tag === 1 ? "pcm" : tag === 3 ? "float" : undefined;
      if (!encoding) return undefined;
      format = { encoding, channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
    } else if (id === "data") data = body;
    at += 8 + size + (size % 2);
  }
  if (!format || !data || format.channels < 1 || format.rate < 1) return undefined;
  const readable = format.encoding === "pcm" ? [8, 16, 24, 32].includes(format.bits) : [32, 64].includes(format.bits);
  return readable ? { format, data } : undefined;
}

/** The format of a WAV file, or `undefined` when it is not one this can read. */
export function wavFormat(file: Buffer): WavFormat | undefined {
  return chunks(file)?.format;
}

/** How long a WAV file plays, from its format and the size of its samples, without reading them. */
export function wavSeconds(file: Buffer): number | undefined {
  const read = chunks(file);
  if (!read) return undefined;
  const { format: { channels, rate, bits }, data } = read;
  return Math.floor(data.length / ((bits / 8) * channels)) / rate;
}

/** Whether a file is a WAV as the notifier writes it: 16-bit PCM, one channel, at its rate. */
export function isNotifierWav(file: Buffer): boolean {
  const format = wavFormat(file);
  return format?.encoding === "pcm" && format.channels === 1 && format.rate === RATE && format.bits === 16;
}

/**
 * The samples of a WAV file (PCM of 8 to 32 bits, or floats), its channels mixed into one and taken to the notifier's
 * rate; `undefined` when it is not a WAV this can read.
 */
export function readWav(file: Buffer): Float64Array | undefined {
  const read = chunks(file);
  if (!read) return undefined;
  const { format: { encoding, channels, rate, bits }, data } = read;
  const bytes = bits / 8;
  const frames = Math.floor(data.length / (bytes * channels));
  const sample = (at: number): number => {
    if (encoding === "float") return bits === 32 ? data.readFloatLE(at) : data.readDoubleLE(at);
    if (bits === 8) return (data.readUInt8(at) - 128) / 128;
    if (bits === 16) return data.readInt16LE(at) / 32768;
    if (bits === 24) return data.readIntLE(at, 3) / 8388608;
    return data.readInt32LE(at) / 2147483648;
  };
  const mixed = new Float64Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) sum += sample((frame * channels + channel) * bytes);
    mixed[frame] = sum / channels;
  }
  return resample(mixed, rate);
}

/** Samples at `rate` taken to the notifier's rate, by straight lines between them; a lowpass first when going down. */
function resample(samples: Float64Array, rate: number): Float64Array {
  if (rate === RATE) return samples;
  // The filter counts in the notifier's rate: a cut at HIGHEST in a signal at `rate` is this many of its hertz.
  const source = rate > RATE ? filter(samples, "lowpass", (HIGHEST * RATE) / rate) : samples;
  const length = Math.max(0, Math.round((samples.length * RATE) / rate));
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const at = (i * rate) / RATE;
    const from = Math.floor(at);
    const next = Math.min(source.length - 1, from + 1);
    out[i] = source[from]! + (source[next]! - source[from]!) * (at - from);
  }
  return out;
}
