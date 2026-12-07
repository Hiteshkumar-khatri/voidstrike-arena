/**
 * audio.ts — Web Audio synth: all SFX + adaptive ambient score generated in
 * code (no audio assets). Autoplay-compliant (context created on first user
 * gesture) and persistent mute.
 */

export type SfxId =
  | "laser"
  | "laserHeavy"
  | "cannon"
  | "plasma"
  | "hit"
  | "shieldHit"
  | "explosion"
  | "pickup"
  | "boost"
  | "ui"
  | "countdown"
  | "go"
  | "alarm"
  | "win"
  | "lose"
  | "spawn";

const MUTE_KEY = "voidstrike.muted";

const SFX_LEVEL: Partial<Record<SfxId, number>> = {
  laser: 1.4,
  laserHeavy: 1.3,
  cannon: 1.15,
  plasma: 1.3,
  hit: 1.8,
  shieldHit: 2.2,
  explosion: 0.9,
  pickup: 1.5,
  boost: 1.6,
  ui: 2,
  countdown: 2,
  go: 1.6,
  alarm: 1.3,
  spawn: 1.5,
};

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private boostNode: { src: AudioBufferSourceNode; osc: OscillatorNode; gain: GainNode } | null = null;
  private reverbIn: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private musicNodes: OscillatorNode[] = [];
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  muted = false;
  private disposed = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      this.muted = false;
    }
    const unlock = () => {
      this.ensureCtx();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
  }

  private ensureCtx(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return null;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      // glue compressor so layered explosions / rapid fire never clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      this.master.connect(comp).connect(this.ctx.destination);

      // short synthetic "big space" reverb for booms and stingers
      const rate = this.ctx.sampleRate;
      const irLen = Math.floor(rate * 1.3);
      const ir = this.ctx.createBuffer(2, irLen, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.6);
      }
      const conv = this.ctx.createConvolver();
      conv.buffer = ir;
      this.reverbIn = this.ctx.createGain();
      this.reverbIn.gain.value = 1;
      this.reverbIn.connect(conv).connect(this.master);

      // shared white-noise buffer (2 s) for every noise-based layer
      this.noiseBuf = this.ctx.createBuffer(1, rate * 2, rate);
      const nd = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.0;
      this.musicGain.connect(this.master);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0");
    } catch {
      /* private mode */
    }
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  }

  /** Continuous engine rumble while boosting: filtered brown noise + a low sub. */
  setBoost(on: boolean): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    if (on && !this.boostNode) {
      const rate = ctx.sampleRate;
      const buf = ctx.createBuffer(1, rate * 2, rate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        last = (last + 0.03 * (Math.random() * 2 - 1)) / 1.03; // brown noise
        d[i] = last * 6;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(140, ctx.currentTime);
      filter.frequency.linearRampToValueAtTime(420, ctx.currentTime + 0.5);
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(46, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(64, ctx.currentTime + 0.5);
      const oscGain = ctx.createGain();
      oscGain.gain.value = 0.35;
      const gain = ctx.createGain();
      gain.gain.value = 0.0;
      gain.gain.linearRampToValueAtTime(0.32, ctx.currentTime + 0.2);
      src.connect(filter).connect(gain);
      osc.connect(oscGain).connect(gain);
      gain.connect(this.master);
      src.start();
      osc.start();
      this.boostNode = { src, osc, gain };
    } else if (!on && this.boostNode) {
      const { src, osc, gain } = this.boostNode;
      this.boostNode = null;
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.25);
      setTimeout(() => {
        try {
          src.stop();
          osc.stop();
        } catch {
          /* already stopped */
        }
      }, 300);
    }
  }

  sfx(id: SfxId): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master || !this.reverbIn || !this.noiseBuf || this.muted) return;
    const master = this.master;
    const reverbIn = this.reverbIn;
    const noiseBuf = this.noiseBuf;
    const t = ctx.currentTime;

    // per-sound loudness balance so punchy hits are not buried under the big booms
    const level = SFX_LEVEL[id] ?? 1;
    const bus = ctx.createGain();
    bus.gain.value = level;
    bus.connect(master);

    /** route a node to the dry bus and (optionally) the reverb send */
    const out = (node: AudioNode, wet: number) => {
      node.connect(bus);
      if (wet > 0) {
        const send = ctx.createGain();
        send.gain.value = wet * level;
        node.connect(send).connect(reverbIn);
      }
    };

    /** pitched layer: oscillator with exp pitch sweep, optional low-pass sweep, snappy envelope */
    const tone = (
      type: OscillatorType,
      f0: number,
      f1: number,
      dur: number,
      gain: number,
      o: { delay?: number; attack?: number; lp?: [number, number]; wet?: number } = {},
    ) => {
      const delay = o.delay ?? 0;
      const attack = o.attack ?? 0.003;
      const st = t + delay;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, st);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), st + attack + dur);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, st);
      env.gain.exponentialRampToValueAtTime(gain, st + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, st + attack + dur);
      let node: AudioNode = osc;
      if (o.lp) {
        const f = ctx.createBiquadFilter();
        f.type = "lowpass";
        f.frequency.setValueAtTime(o.lp[0], st);
        f.frequency.exponentialRampToValueAtTime(Math.max(20, o.lp[1]), st + attack + dur);
        osc.connect(f);
        node = f;
      }
      node.connect(env);
      out(env, o.wet ?? 0);
      osc.start(st);
      osc.stop(st + attack + dur + 0.05);
    };

    /** noise layer: filtered white noise with a filter sweep and optional amplitude wobble */
    const noise = (
      dur: number,
      gain: number,
      o: {
        type?: BiquadFilterType;
        f0: number;
        f1?: number;
        q?: number;
        delay?: number;
        attack?: number;
        wet?: number;
        am?: number;
      },
    ) => {
      const delay = o.delay ?? 0;
      const attack = o.attack ?? 0.002;
      const st = t + delay;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = o.type ?? "lowpass";
      filter.Q.value = o.q ?? 0.8;
      filter.frequency.setValueAtTime(o.f0, st);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1 ?? o.f0), st + attack + dur);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, st);
      env.gain.exponentialRampToValueAtTime(gain, st + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, st + attack + dur);
      src.connect(filter);
      if (o.am) {
        // fast tremolo = electrical crackle
        const amGain = ctx.createGain();
        amGain.gain.value = 0.55;
        const lfo = ctx.createOscillator();
        lfo.type = "square";
        lfo.frequency.value = o.am;
        const depth = ctx.createGain();
        depth.gain.value = 0.45;
        lfo.connect(depth).connect(amGain.gain);
        lfo.start(st);
        lfo.stop(st + attack + dur + 0.05);
        filter.connect(amGain).connect(env);
      } else {
        filter.connect(env);
      }
      out(env, o.wet ?? 0);
      src.start(st, Math.random() * 0.8, attack + dur + 0.05);
    };

    // tiny random pitch change per shot so repeated sounds never feel like one looped beep
    const v = 0.94 + Math.random() * 0.12;

    switch (id) {
      case "laser":
        // pulse cannon: sharp crack + energy sweep + chest thump
        noise(0.035, 0.16, { type: "highpass", f0: 2600, attack: 0.001 });
        tone("sawtooth", 1050 * v, 150 * v, 0.14, 0.15, { lp: [5200, 420] });
        tone("square", 520 * v, 75 * v, 0.1, 0.05, { lp: [2400, 260] });
        tone("sine", 130 * v, 42, 0.13, 0.26);
        break;
      case "laserHeavy":
        // overcharged cannon: lower, longer, more weight
        noise(0.04, 0.22, { type: "highpass", f0: 1600, attack: 0.001 });
        noise(0.22, 0.2, { type: "lowpass", f0: 1500, f1: 180 });
        tone("sawtooth", 700 * v, 65 * v, 0.24, 0.2, { lp: [3600, 280], wet: 0.12 });
        tone("square", 340 * v, 48 * v, 0.2, 0.07, { lp: [1800, 200] });
        tone("sine", 100 * v, 30, 0.22, 0.4);
        break;
      case "cannon":
        // autocannon round: short, dry, punchy (fires ~12/s so it stays light)
        noise(0.03, 0.2, { type: "bandpass", f0: 2000 * v, f1: 800, q: 0.9, attack: 0.001 });
        tone("square", 300 * v, 90, 0.05, 0.1, { lp: [2400, 300] });
        tone("sine", 115 * v, 48, 0.06, 0.24);
        break;
      case "plasma":
        // plasma cannon: deep bloom + falling energy tone + heavy thump
        noise(0.25, 0.22, { type: "lowpass", f0: 3200, f1: 260, attack: 0.004, wet: 0.12 });
        tone("sawtooth", 430 * v, 85, 0.3, 0.17, { lp: [2300, 200], wet: 0.12 });
        tone("sine", 620 * v, 140, 0.2, 0.09);
        tone("sine", 95 * v, 32, 0.32, 0.45);
        break;
      case "hit":
        // hull impact: crunch + metal body + thud + faint ring
        noise(0.06, 0.34, { type: "bandpass", f0: 1900, f1: 500, q: 0.9 });
        noise(0.2, 0.28, { type: "lowpass", f0: 1500, f1: 180 });
        tone("sine", 150 * v, 42, 0.17, 0.45);
        tone("sine", 1130 * v, 1080 * v, 0.14, 0.04, { wet: 0.1 });
        tone("sine", 3120 * v, 3000 * v, 0.09, 0.025);
        break;
      case "shieldHit":
        // energy shield: electrical crackle + falling hum
        noise(0.22, 0.3, { type: "bandpass", f0: 4200, f1: 900, q: 2.4, am: 85 });
        tone("sawtooth", 320 * v, 105, 0.2, 0.11, { lp: [2600, 380] });
        tone("sine", 1700 * v, 480, 0.12, 0.07);
        break;
      case "explosion":
        // ship destroyed: crack, deep boom, sub, rumbling debris, long tail
        noise(0.05, 0.5, { type: "highpass", f0: 1300, attack: 0.001 });
        noise(1.5, 0.85, { type: "lowpass", f0: 2400, f1: 80, q: 0.7, attack: 0.004, wet: 0.28 });
        tone("sine", 88, 22, 1.3, 0.75, { attack: 0.005 });
        tone("sawtooth", 115, 30, 0.7, 0.18, { lp: [950, 80] });
        noise(0.9, 0.22, { type: "bandpass", f0: 420, f1: 110, q: 0.8, delay: 0.09, wet: 0.2 });
        break;
      case "pickup":
        // subtle tech chirp
        tone("triangle", 520, 780, 0.09, 0.11, { lp: [3200, 3200] });
        tone("triangle", 780, 1170, 0.13, 0.09, { delay: 0.08, lp: [3600, 3600], wet: 0.08 });
        break;
      case "boost":
        // afterburner kick: rising whoosh
        noise(0.45, 0.3, { type: "lowpass", f0: 250, f1: 2300, q: 1, attack: 0.06 });
        tone("sawtooth", 90, 250, 0.4, 0.09, { lp: [500, 1800] });
        break;
      case "ui":
        noise(0.015, 0.08, { type: "highpass", f0: 3000 });
        tone("sine", 900, 700, 0.045, 0.06);
        break;
      case "countdown":
        // radar-style blip
        tone("sine", 800, 800, 0.09, 0.17, { attack: 0.002 });
        tone("sine", 1600, 1600, 0.05, 0.035);
        break;
      case "go":
        // engage sweep
        noise(0.4, 0.2, { type: "bandpass", f0: 300, f1: 3200, q: 1.1, attack: 0.05 });
        tone("sawtooth", 165, 330, 0.42, 0.13, { lp: [700, 3200], wet: 0.12 });
        break;
      case "alarm":
        tone("square", 740, 740, 0.09, 0.08, { lp: [1800, 1800] });
        tone("square", 740, 740, 0.09, 0.08, { delay: 0.16, lp: [1800, 1800] });
        break;
      case "win":
        // slow cinematic swell instead of a jingle
        for (const f of [196, 246.9, 293.7, 392]) {
          tone("sawtooth", f, f, 1.9, 0.055, { attack: 0.45, lp: [500, 2400], wet: 0.35 });
          tone("sawtooth", f * 1.006, f * 1.006, 1.9, 0.045, { attack: 0.45, lp: [500, 2400], wet: 0.35 });
        }
        tone("sine", 98, 98, 2, 0.2, { attack: 0.3 });
        break;
      case "lose":
        // power-down drone
        tone("sawtooth", 146, 48, 1.6, 0.2, { attack: 0.02, lp: [1200, 100], wet: 0.3 });
        tone("sine", 60, 28, 1.5, 0.35);
        noise(1.2, 0.14, { type: "lowpass", f0: 800, f1: 80, wet: 0.25 });
        break;
      case "spawn":
        // warp-in whoosh
        noise(0.45, 0.22, { type: "bandpass", f0: 200, f1: 2400, q: 1.2, attack: 0.2, wet: 0.15 });
        tone("sine", 220, 880, 0.4, 0.07, { attack: 0.1 });
        break;
    }
  }

  /** Ambient pad: slow-detuned saw stack + sub, with a gentle pulse. */
  startMusic(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.musicGain || this.musicTimer) return;
    this.musicGain.gain.linearRampToValueAtTime(0.16, ctx.currentTime + 2);
    const freqs = [55, 55.4, 82.5, 110.3];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = f < 60 ? 0.5 : 0.16;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 300;
      osc.connect(filter).connect(g).connect(this.musicGain);
      osc.start();
      this.musicNodes.push(osc);
    }
    // slow LFO breathing on the filter
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 260;
    lfoGain.connect(filter.frequency);
    this.musicNodes.push(lfo);
    void filter;
  }

  stopMusic(): void {
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 1);
    }
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    setTimeout(() => {
      for (const o of this.musicNodes) {
        try {
          o.stop();
        } catch {
          /* already stopped */
        }
      }
      this.musicNodes = [];
    }, 1200);
  }

  dispose(): void {
    this.disposed = true;
    this.stopMusic();
    this.setBoost(false);
    if (this.ctx && this.ctx.state !== "closed") void this.ctx.close();
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.reverbIn = null;
    this.noiseBuf = null;
  }
}
