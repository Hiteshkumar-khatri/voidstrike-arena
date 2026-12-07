/**
 * settings.ts — player preferences (mouse sensitivity, invert Y, aim assist), persisted in
 * localStorage. Client-only: none of this changes what the server accepts.
 */

export interface Settings {
  /** mouse sensitivity multiplier on top of INPUT_CONFIG (1 = default) */
  sens: number;
  invertY: boolean;
  /** 0 = off .. 1 = strong. Gentle pull toward the lead point + a little mouse slow-down near a target. */
  assist: number;
  /** arrow-key steering speed multiplier (1 = default) */
  kbTurn: number;
  /** 0 = raw .. 1 = very smooth: evens out jittery touchpad movement (no lost motion, just a little lag) */
  smoothing: number;
  /** false = the mouse / touchpad button does NOT fire (Space only) — stops accidental taps firing */
  mouseFire: boolean;
}

const KEY = "voidstrike.settings.v1";
const DEFAULTS: Settings = { sens: 1, invertY: false, assist: 0.5, kbTurn: 1, smoothing: 0, mouseFire: true };
export const KB_MIN = 0.4;
export const KB_MAX = 2.5;
export const SENS_MIN = 0.3;
export const SENS_MAX = 2.5;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<Settings>;
    return {
      sens: clamp(Number(p.sens ?? DEFAULTS.sens), SENS_MIN, SENS_MAX),
      invertY: !!p.invertY,
      assist: clamp(Number(p.assist ?? DEFAULTS.assist), 0, 1),
      kbTurn: clamp(Number(p.kbTurn ?? DEFAULTS.kbTurn), KB_MIN, KB_MAX),
      smoothing: clamp(Number(p.smoothing ?? DEFAULTS.smoothing), 0, 1),
      mouseFire: p.mouseFire === undefined ? DEFAULTS.mouseFire : !!p.mouseFire,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let current: Settings = load();
const listeners = new Set<() => void>();

export const settings = {
  get(): Settings {
    return current;
  },
  set(patch: Partial<Settings>): void {
    current = {
      sens: clamp(patch.sens ?? current.sens, SENS_MIN, SENS_MAX),
      invertY: patch.invertY ?? current.invertY,
      assist: clamp(patch.assist ?? current.assist, 0, 1),
      kbTurn: clamp(patch.kbTurn ?? current.kbTurn, KB_MIN, KB_MAX),
      smoothing: clamp(patch.smoothing ?? current.smoothing, 0, 1),
      mouseFire: patch.mouseFire ?? current.mouseFire,
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* private mode: keep in memory only */
    }
    listeners.forEach((fn) => fn());
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
