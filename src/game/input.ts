/**
 * input.ts — pointer-lock keyboard/mouse flight input.
 *
 * Fixed conventions (verify-game.mjs asserts the W/D directions):
 *   W / S = forward / reverse thrust      A / D = lateral strafe
 *   R / F = vertical up / down            Shift = boost
 *   Q / E = roll                          Mouse = steer (yaw/pitch)
 *   LMB or Space = fire                   Esc = pause/menu    M = mute
 */

import { INPUT_CONFIG } from "./config";
import { settings } from "./settings";

export class Input {
  /** local-space thrust axes: [strafe(+D/right), vertical(+R/up), forward(+W)] */
  t: [number, number, number] = [0, 0, 0];
  /** steering deltas accumulated this frame (radians) */
  yawDelta = 0;
  pitchDelta = 0;
  boost = false;
  fire = false;
  /** one-shot actions, consumed by game code */
  readonly actions = new Set<string>();

  private held = new Set<string>();
  private unsubscribe: Array<() => void> = [];
  /** true while the pointer is locked to the canvas */
  pointerLocked = false;
  /** fire held via mouse button */
  private mouseFire = false;
  /** fire held via Space */
  private spaceFire = false;
  /** set by aim assist each frame: <1 slows the mouse slightly while a target is near the crosshair */
  assistScale = 1;
  /** set by the game: true while a match is live and the pointer should be captured */
  wantLock = false;
  /** mouse movement waiting to be released (smoothing keeps the total, only spreads it over frames) */
  private pendYaw = 0;
  private pendPitch = 0;
  /** how long an arrow key has been held (gentle start for fine aim, full speed after ~0.3 s) */
  private arrowHold = 0;
  private lockRetries = 0;
  private kbYaw = 0;
  private kbPitch = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const on = <T extends Event>(
      el: Window | Document | HTMLElement,
      type: string,
      fn: (e: T) => void,
      opts?: AddEventListenerOptions,
    ) => {
      const handler = fn as EventListener;
      el.addEventListener(type, handler, opts);
      this.unsubscribe.push(() => el.removeEventListener(type, handler, opts));
    };

    // never treat typing in a text field (pilot name, room code) as flight input or hotkeys
    const typing = (e: Event) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      return tag === "INPUT" || tag === "TEXTAREA";
    };
    on<KeyboardEvent>(window, "keydown", (e) => {
      if (typing(e)) return;
      // Auto-repeat events still mean "this key is down". If the game briefly lost focus or the mouse lock and
      // forgot the held keys, the very next repeat re-registers them — no need to release and press again.
      this.held.add(e.code);
      if (e.code === "Space") {
        this.spaceFire = true;
        e.preventDefault();
      }
      if (e.code === "Tab" || (e.code.startsWith("Arrow") && this.wantLock)) e.preventDefault(); // arrows must not scroll the page mid-match
      if (!e.repeat) {
        this.actions.add(e.code);
        // any key press (not Esc) takes control back — easier than aiming a touchpad tap
        if (this.wantLock && !this.pointerLocked && e.code !== "Escape") this.lock();
      }
      this.recompute();
    });
    on<KeyboardEvent>(window, "keyup", (e) => {
      if (typing(e)) return;
      this.held.delete(e.code);
      if (e.code === "Space") this.spaceFire = false;
      this.recompute();
    });
    on(window, "blur", () => this.resetAll());
    on(document, "visibilitychange", () => {
      if (document.hidden) this.resetAll();
    });

    on<MouseEvent>(document, "mousemove", (e) => {
      if (!this.pointerLocked) return;
      const pref = settings.get();
      const k = pref.sens * this.assistScale;
      const sx = INPUT_CONFIG.MOUSE_SENS_X * (INPUT_CONFIG.INVERT_X ? -1 : 1) * k;
      const sy = INPUT_CONFIG.MOUSE_SENS_Y * (INPUT_CONFIG.INVERT_Y !== pref.invertY ? -1 : 1) * k;
      // mouse right => turn right; mouse up => look up
      this.yawDelta -= e.movementX * sx;
      this.pitchDelta += -e.movementY * sy;
    });
    on<MouseEvent>(canvas, "mousedown", (e) => {
      if (e.button === 0 && settings.get().mouseFire) this.mouseFire = true;
    });
    on<MouseEvent>(window, "mouseup", (e) => {
      if (e.button === 0) this.mouseFire = false;
    });
    on(document, "pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked) {
        this.lockRetries = 0;
      } else {
        this.actions.add("Unlock");
        // losing the mouse lock must NOT drop held keys (you are still holding W) — only the mouse button
        this.mouseFire = false;
        this.pendYaw = this.pendPitch = this.yawDelta = this.pitchDelta = 0;
        this.recompute();
      }
    });
    // Chrome can refuse a lock request that comes too soon after the last release: try again shortly
    on(document, "pointerlockerror", () => this.retryLockSoon());
  }

  /** Live key state for the HUD keycap legend ("Shift" matches either shift, "Mouse0" = fire button). */
  isHeld(code: string): boolean {
    if (code === "Shift") return this.held.has("ShiftLeft") || this.held.has("ShiftRight");
    if (code === "Mouse0") return this.mouseFire;
    return this.held.has(code);
  }

  /** Request pointer lock (call from a user gesture, e.g. canvas click). */
  lock(): void {
    if (this.pointerLocked) return;
    try {
      const r = this.canvas.requestPointerLock() as unknown;
      if (r && typeof (r as Promise<void>).catch === "function") (r as Promise<void>).catch(() => this.retryLockSoon());
    } catch {
      this.retryLockSoon();
    }
  }

  private retryLockSoon(): void {
    if (!this.wantLock || this.pointerLocked || this.lockRetries >= 3) return;
    this.lockRetries++;
    setTimeout(() => {
      if (this.wantLock && !this.pointerLocked) this.lock();
    }, 1100);
  }
  unlock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  private recompute(): void {
    const h = (c: string) => (this.held.has(c) ? 1 : 0);
    this.t = [
      h("KeyD") - h("KeyA"),
      h("KeyR") - h("KeyF"),
      h("KeyW") - h("KeyS"),
    ];
    this.boost = this.held.has("ShiftLeft") || this.held.has("ShiftRight");
    this.fire = this.mouseFire || this.spaceFire;
  }

  /** Roll input for this frame (radians, around forward axis). Call once per frame. */
  frame(dt: number): number {
    // arrow keys steer too (works alongside the mouse / touchpad, and without mouse capture)
    const left = (this.held.has("ArrowLeft") ? 1 : 0) - (this.held.has("ArrowRight") ? 1 : 0);
    const up = (this.held.has("ArrowUp") ? 1 : 0) - (this.held.has("ArrowDown") ? 1 : 0);
    if (left || up) {
      this.arrowHold += dt;
      const pref = settings.get();
      const ramp = Math.min(1, 0.35 + (this.arrowHold / 0.3) * 0.65);
      const rate = 1.9 * pref.kbTurn * ramp * dt; // radians this frame
      this.kbYaw += left * rate;
      this.kbPitch += up * rate * (INPUT_CONFIG.INVERT_Y !== pref.invertY ? -1 : 1);
    } else {
      this.arrowHold = 0;
    }
    const roll = ((this.held.has("KeyE") ? 1 : 0) - (this.held.has("KeyQ") ? 1 : 0)) * 2.2 * dt;
    this.fire = this.mouseFire || this.spaceFire;
    return roll;
  }

  /** Read-and-clear steering deltas. */
  takeDeltas(): { yaw: number; pitch: number } {
    // optional smoothing: release only part of the pending mouse movement each frame (nothing is lost)
    const release = 1 - settings.get().smoothing * 0.75;
    this.pendYaw += this.yawDelta;
    this.pendPitch += this.pitchDelta;
    this.yawDelta = 0;
    this.pitchDelta = 0;
    const y = this.pendYaw * release;
    const p = this.pendPitch * release;
    this.pendYaw -= y;
    this.pendPitch -= p;
    const d = { yaw: y + this.kbYaw, pitch: p + this.kbPitch };
    this.kbYaw = 0;
    this.kbPitch = 0;
    return d;
  }

  takeAction(code: string): boolean {
    if (this.actions.has(code)) {
      this.actions.delete(code);
      return true;
    }
    return false;
  }

  resetAll(): void {
    this.held.clear();
    this.mouseFire = false;
    this.spaceFire = false;
    this.t = [0, 0, 0];
    this.boost = false;
    this.fire = false;
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.actions.clear();
    this.resetAll();
  }
}
