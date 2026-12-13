import { createChoicePreference } from '../../platform/preferences.ts';

export type DialSound = 'tick' | 'notch' | 'release';
export const sampleRate = 48000;

// A short pawl strike, the spring seating against the housing, and the air
// displaced by the rotor. Pre-render once, with no loop or idle audio source.
export function renderDialSound(sound: DialSound, rate = sampleRate) {
  const release = sound === 'release';
  const heavy = sound === 'notch';
  const samples = new Float32Array(Math.ceil(rate * (release ? 0.38 : 0.055)));
  let seed = release ? 143 : heavy ? 89 : 179;
  let air = 0;
  let rumble = 0;
  let last = 0;
  const tau = 2 * Math.PI;
  const strike = (t: number, pitch: number) => {
    if (t < 0 || t > 0.06) return 0;
    const phase = tau * t * pitch;
    return (
      (1 - Math.exp(-t * 10000)) *
      (0.094 * Math.sin(phase) * Math.exp(-t * 163) +
        0.052 * Math.sin(phase * 2.39) * Math.exp(-t * 265) +
        0.026 * Math.sin(phase * 4.46) * Math.exp(-t * 477))
    );
  };
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2147483648 - 1;
    const click = (white - last) * 0.036 * Math.exp(-t * 680);
    last = white;
    if (release) {
      const sweep = Math.max(0, t - 0.012);
      const envelope = (1 - Math.exp(-sweep * 40)) * Math.exp(-sweep * 10);
      air += (white - air) * (0.034 + envelope * 0.16);
      rumble += (air - rumble) * 0.023;
      const wind = (air - rumble) * envelope * 0.31;
      const spring = Math.sin(tau * t * (325 - 640 * t)) * Math.exp(-t * 46);
      samples[i] =
        0.79 * strike(t, 755) +
        0.58 * strike(t - 0.024, 982) +
        click +
        0.055 * spring +
        wind * Math.min(1, (samples.length - i - 1) / (rate * 0.025));
    } else {
      samples[i] = (heavy ? 0.93 : 0.66) * (strike(t, heavy ? 1130 : 1570) + click);
    }
  }
  return samples;
}

const preference = createChoicePreference(
  () => window.localStorage,
  'cinna-fancon-dial-sound',
  (value): value is 'on' | 'off' => value === 'on' || value === 'off',
  'on',
);
let enabled: boolean | undefined;
let context: AudioContext | undefined;
let idle: number | undefined;
let lastTick = -Infinity;
const buffers = new Map<DialSound, AudioBuffer>();

export function dialSoundEnabled() {
  if (enabled === undefined) {
    const stored = preference.read();
    enabled = !stored.issue && stored.value === 'on';
  }
  return enabled;
}

export function silenceDial() {
  if (idle !== undefined) window.clearTimeout(idle);
  idle = undefined;
  const old = context;
  context = undefined;
  buffers.clear();
  lastTick = -Infinity;
  if (old && old.state !== 'closed') void old.close().catch(() => {});
}

export function setDialSound(value: boolean) {
  enabled = value;
  if (!value) silenceDial();
  return preference.write(value ? 'on' : 'off');
}

// Called only from a direct gesture. Never queue clicks for a suspended page.
export function soundDial(sound: DialSound, strength = 1) {
  if (!dialSoundEnabled() || document.hidden || !document.hasFocus() || !window.AudioContext)
    return;
  const now = performance.now();
  if (sound !== 'release' && now - lastTick < 25) return;
  lastTick = now;
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    const ctx = context;
    if (idle !== undefined) window.clearTimeout(idle);
    idle = window.setTimeout(silenceDial, 1600);
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    let buffer = buffers.get(sound);
    if (!buffer) {
      const wave = renderDialSound(sound);
      buffer = ctx.createBuffer(1, wave.length, sampleRate);
      buffer.copyToChannel(wave, 0);
      buffers.set(sound, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = 0.974 + 0.052 * Math.random();
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.32, Math.min(1, strength));
    source.connect(gain).connect(ctx.destination);
    source.start();
  } catch {
    // Output devices can disappear during a gesture. The dial remains usable.
    silenceDial();
  }
}
