/**
 * sfx.ts — tiny synthesized UI sounds for the landing page (WebAudio, no assets).
 * Off by default; the nav toggle turns it on (persisted). Audio only starts after a user gesture.
 */
const KEY = "voidstrike.landing.sfx";
let ctx: AudioContext | null = null;
let enabled = false;
try {
  enabled = localStorage.getItem(KEY) === "1";
} catch {
  /* storage blocked */
}

export const sfxEnabled = () => enabled;

export function setSfx(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  if (on) blip(660, 0.08, "triangle", 0.05);
}

function ac(): AudioContext | null {
  if (!enabled) return null;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function blip(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number) {
  const a = ac();
  if (!a) return;
  const t = a.currentTime;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol: number, from: number, to: number) {
  const a = ac();
  if (!a) return;
  const t = a.currentTime;
  const buf = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * dur)), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = a.createBufferSource();
  s.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(a.destination);
  s.start(t);
}

export const sfx = {
  shoot: () => blip(900, 0.12, "square", 0.04, 220),
  hit: () => noise(0.45, 0.14, 2400, 120),
  miss: () => blip(300, 0.06, "sine", 0.03, 150),
  tick: () => blip(1200, 0.03, "sine", 0.015),
  warp: () => {
    blip(120, 0.85, "sawtooth", 0.05, 1400);
    noise(0.85, 0.08, 400, 6000);
  },
  win: () => {
    blip(523, 0.12, "triangle", 0.05);
    window.setTimeout(() => blip(659, 0.12, "triangle", 0.05), 110);
    window.setTimeout(() => blip(784, 0.2, "triangle", 0.05), 220);
  },
};
