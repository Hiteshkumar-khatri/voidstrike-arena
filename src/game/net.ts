/**
 * net.ts — WebSocket client + the two halves of good netcode:
 *  1. client-side prediction for the own ship (shared physics step + input replay)
 *  2. interpolation buffers for remote ships (render 110ms behind reality)
 */

import type { ClientMsg, ServerMsg, ShipSnap } from "@contracts/protocol";
import type { Quat, V3 } from "@contracts/math";
import { quat, v3 } from "@contracts/math";
import { PHYS, stepShipWorld, type MoveInput, type ShipBody } from "@contracts/physics";
import type { FieldSpec } from "@contracts/field";

/** Game socket lives on the same host:port as the page in both dev and production (path /ws). */
export function wsUrl(): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  connected = false;

  onWelcome: ((playerId: string) => void) | null = null;
  onRoom: ((msg: ServerMsg) => void) | null = null;
  onSnap: ((msg: ServerMsg) => void) | null = null;
  onEvent: ((msg: ServerMsg) => void) | null = null;
  onEnded: ((msg: ServerMsg) => void) | null = null;
  onErrorMsg: ((message: string) => void) | null = null;
  onClose: (() => void) | null = null;

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      try {
        this.ws = new WebSocket(wsUrl());
      } catch (err) {
        reject(err);
        return;
      }
      this.ws.onopen = () => {
        this.connected = true;
        settled = true;
        resolve();
      };
      this.ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("connection failed"));
        }
      };
      this.ws.onclose = () => {
        this.connected = false;
        if (!settled) {
          settled = true;
          reject(new Error("connection closed"));
        }
        this.onClose?.();
      };
      this.ws.onmessage = (e) => {
        let msg: ServerMsg;
        try {
          msg = JSON.parse(String(e.data)) as ServerMsg;
        } catch {
          return;
        }
        switch (msg.t) {
          case "welcome":
            this.onWelcome?.(msg.playerId);
            this.onRoom?.(msg);
            break;
          case "room":
          case "countdown":
            this.onRoom?.(msg);
            break;
          case "snap":
            this.onSnap?.(msg);
            break;
          case "event":
            this.onEvent?.(msg);
            break;
          case "ended":
            this.onEnded?.(msg);
            break;
          case "error":
            this.onErrorMsg?.(msg.message);
            break;
          case "ping":
            this.send({ t: "pong", ts: msg.ts });
            break;
          case "pong":
            break;
        }
      };
    });
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  /** Build + send an input message; returns it (for local prediction). */
  sendInput(t: [number, number, number], q: Quat, boost: boolean, fire: boolean): MoveInput {
    const input: MoveInput = { seq: ++this.seq, t, q, boost, fire };
    this.send({ t: "input", seq: input.seq, t3: t, q, boost, fire });
    return input;
  }

  dispose(): void {
    this.connected = false;
    this.ws?.close();
    this.ws = null;
  }
}

type ServerMsgHandler = (msg: ServerMsg) => void;

const INPUT_HISTORY = 90;

/** Own-ship predictor: steps local physics, replays unacked inputs on each snapshot. */
export class Predictor {
  body: ShipBody = {
    pos: [0, 0, 0],
    vel: [0, 0, 0],
    q: quat.identity(),
    boost: PHYS.BOOST_MAX,
    alive: true,
    respawnAt: 0,
  };
  private history: MoveInput[] = [];
  private lastAck = 0;
  private field: FieldSpec | null = null;
  private wasAlive = true;
  boosting = false;
  /** strongest asteroid impact during the last step (for camera shake / sfx) */
  lastImpact = 0;
  /** visual-only smoothing: reconciliation error that decays to zero */
  errorOffset: V3 = [0, 0, 0];
  /** set when the server teleported us (spawn/respawn) — caller re-syncs aim to body.q */
  needsAimSync = false;
  /** authoritative health mirrors (server-owned) */
  shield: number = PHYS.SHIELD_MAX;
  hull: number = PHYS.HULL_MAX;
  overchargeUntil = 0;

  setField(field: FieldSpec | null): void {
    this.field = field;
  }

  /** position to render (prediction + decaying correction) */
  renderPos(): V3 {
    return [
      this.body.pos[0] + this.errorOffset[0],
      this.body.pos[1] + this.errorOffset[1],
      this.body.pos[2] + this.errorOffset[2],
    ];
  }

  decayError(dt: number): void {
    const k = Math.exp(-10 * dt);
    this.errorOffset[0] *= k;
    this.errorOffset[1] *= k;
    this.errorOffset[2] *= k;
  }

  reset(pos: V3, q: Quat): void {
    this.body.pos = [pos[0], pos[1], pos[2]];
    this.body.vel = [0, 0, 0];
    this.body.q = q;
    this.body.boost = PHYS.BOOST_MAX;
    this.body.alive = true;
    this.history = [];
    this.lastAck = 0;
    this.errorOffset = [0, 0, 0];
  }

  /** advance local simulation by one fixed step */
  step(input: MoveInput, dt: number): void {
    this.history.push(input);
    if (this.history.length > INPUT_HISTORY) this.history.shift();
    const r = stepShipWorld(this.body, input, dt, this.field);
    this.boosting = r.boosting;
    this.lastImpact = r.impact;
  }

  /**
   * Server reconciliation: adopt the authoritative state at the acked input, replay
   * every input the server hasn't seen yet, and hide the resulting correction in a
   * decaying visual offset (no rubber-banding for small errors).
   */
  reconcile(snap: ShipSnap): void {
    this.shield = snap.shield;
    this.hull = snap.hull;
    this.overchargeUntil = snap.overchargeUntil;
    this.body.alive = snap.alive;
    this.body.respawnAt = snap.respawnAt;
    if (!snap.alive) {
      this.body.vel = [0, 0, 0];
      this.wasAlive = false;
      return;
    }
    const respawned = !this.wasAlive;
    this.wasAlive = true;
    if (snap.ack < this.lastAck && !respawned) return;
    this.lastAck = snap.ack;

    const before = this.body.pos;
    const error = v3.dist(before, snap.pos);

    // authoritative state at ack time
    this.body.pos = [snap.pos[0], snap.pos[1], snap.pos[2]];
    this.body.vel = [snap.vel[0], snap.vel[1], snap.vel[2]];
    this.body.q = [snap.q[0], snap.q[1], snap.q[2], snap.q[3]];
    this.body.boost = snap.boost;

    if (error > 12 || respawned) {
      // teleport / respawn: hard snap, drop stale inputs, re-sync aim
      this.history = [];
      this.errorOffset = [0, 0, 0];
      this.needsAimSync = true;
      return;
    }

    // replay everything the server hasn't processed yet
    const pending = this.history.filter((i) => i.seq > snap.ack);
    this.history = pending;
    for (const input of pending) {
      const r = stepShipWorld(this.body, input, 1 / 60, this.field);
      this.boosting = r.boosting;
    }

    // keep what the player sees continuous: park the jump in a decaying offset
    this.errorOffset = [
      before[0] + this.errorOffset[0] - this.body.pos[0],
      before[1] + this.errorOffset[1] - this.body.pos[1],
      before[2] + this.errorOffset[2] - this.body.pos[2],
    ];
  }
}

interface SnapEntry {
  t: number;
  pos: V3;
  q: Quat;
  vel: V3;
  alive: boolean;
}

const INTERP_DELAY = 110; // ms behind the freshest snapshot

/** Interpolated remote ship. */
export class RemoteShip {
  private buf: SnapEntry[] = [];
  pos: V3 = [0, 0, 0];
  vel: V3 = [0, 0, 0];
  q: Quat = quat.identity();
  alive = true;
  boosting = false;
  boost = 100;
  shield: number = PHYS.SHIELD_MAX;
  hull: number = PHYS.HULL_MAX;
  overchargeUntil = 0;

  push(s: ShipSnap, now: number): void {
    this.buf.push({ t: now, pos: s.pos, q: s.q, vel: s.vel, alive: s.alive });
    if (this.buf.length > 12) this.buf.shift();
    this.boosting = s.boosting;
    this.boost = s.boost;
    this.shield = s.shield;
    this.hull = s.hull;
    this.overchargeUntil = s.overchargeUntil;
  }

  /** sample interpolated state at render time */
  sample(renderTime: number): void {
    const b = this.buf;
    if (b.length === 0) return;
    if (b.length === 1 || renderTime <= b[0].t) {
      const e = b[0];
      this.pos = e.pos;
      this.q = e.q;
      this.vel = e.vel;
      this.alive = e.alive;
      return;
    }
    const last = b[b.length - 1];
    if (renderTime >= last.t) {
      // extrapolate slightly along velocity (bounded)
      const over = Math.min(120, renderTime - last.t) / 1000;
      this.pos = [
        last.pos[0] + last.vel[0] * over,
        last.pos[1] + last.vel[1] * over,
        last.pos[2] + last.vel[2] * over,
      ];
      this.q = last.q;
      this.vel = last.vel;
      this.alive = last.alive;
      return;
    }
    let i = b.length - 2;
    while (i > 0 && b[i].t > renderTime) i--;
    const a = b[i];
    const c = b[i + 1];
    const span = Math.max(1, c.t - a.t);
    const f = (renderTime - a.t) / span;
    this.pos = [
      a.pos[0] + (c.pos[0] - a.pos[0]) * f,
      a.pos[1] + (c.pos[1] - a.pos[1]) * f,
      a.pos[2] + (c.pos[2] - a.pos[2]) * f,
    ];
    this.vel = c.vel;
    this.q = quat.slerp(a.q, c.q, f);
    this.alive = c.alive;
  }

  get interpTime(): number {
    return Date.now() - INTERP_DELAY;
  }

  clear(): void {
    this.buf = [];
  }
}
