/**
 * sim.ts — authoritative room simulation. One Room per match; ticks at a fixed
 * 30Hz; owns ships, bolts, pickups, scores, phase machine, and the event queue
 * that gets flushed to clients every snapshot.
 */

import { generateField, spawnPoint, spawnYaw, type FieldSpec } from "@contracts/field";
import {
  PHYS,
  applyDamage,
  clampThrust,
  collideShips,
  regenShield,
  spawnBolt,
  stepBolt,
  stepShipWorld,
  type Bolt,
  type Damageable,
  type MoveInput,
  type ShipBody,
} from "@contracts/physics";
import { clamp, quat, v3, type Quat, type V3 } from "@contracts/math";
import type {
  PickupSnap,
  PlayerInfo,
  RoomInfo,
  RoomPhase,
  ServerMsg,
  ShipSnap,
  Difficulty,
} from "@contracts/protocol";

export const TICK_RATE = 30;
export const SNAP_RATE = 20;
const PICKUP_MAX = 6;
const PICKUP_INTERVAL = 11;

import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId, DEFAULT_WEAPON } from "@contracts/weapons";

export interface Player {
  id: string;
  name: string;
  isBot: boolean;
  host: boolean;
  connected: boolean;
  body: ShipBody;
  dmg: Damageable;
  kills: number;
  deaths: number;
  /** last input we applied + acked */
  lastSeq: number;
  pending: MoveInput | null;
  fireCooldown: number;
  overchargeUntil: number;
  boostingNow: boolean;
  bot: BotBrain | null;
  /** weapon in use this life */
  weapon: WeaponId;
  /** weapon chosen for the next life (applies at respawn) */
  nextWeapon: WeaponId;
}

export interface BotBrain {
  /** smoothed aim angles (bots turn at a difficulty-dependent rate) */
  yaw: number | null;
  pitch: number;
  targetId: string | null;
  retargetAt: number;
  wanderYaw: number;
  avoidUntil: number;
  avoidDir: V3;
  aimNoise: number;
  burstUntil: number;
  pauseUntil: number;
  orbitSign: 1 | -1;
  orbitFlipAt: number;
}

/**
 * Bot difficulty. "high" is the original behaviour; low/medium dull it down.
 *  noise     – multiplier on aim error
 *  lead      – 0 = aim at where you are, 1 = perfect bullet lead
 *  turnRate  – max aim turn speed (rad/s)
 *  cone      – how well lined up a bot must be before it shoots (dot product, lower = sloppier)
 *  burstOn / pause – [base, random extra] ms of shooting / holding fire
 *  range     – max firing distance
 *  boost     – may use boost
 *  thrust    – multiplier on flight thrust (slower ships)
 *  damage    – multiplier on bolt damage dealt by bots
 */
export interface BotTuning {
  noise: number;
  lead: number;
  turnRate: number;
  cone: number;
  burstOn: [number, number];
  pause: [number, number];
  range: number;
  boost: boolean;
  thrust: number;
  damage: number;
  soloBots: number;
}
export const BOT_TUNING: Record<Difficulty, BotTuning> = {
  low: { noise: 4, lead: 0.25, turnRate: 0.8, cone: 0.94, burstOn: [250, 150], pause: [1200, 800], range: 100, boost: false, thrust: 0.5, damage: 0.4, soloBots: 3 },
  medium: { noise: 1.8, lead: 0.7, turnRate: 2.2, cone: 0.975, burstOn: [400, 200], pause: [650, 450], range: 180, boost: true, thrust: 0.8, damage: 0.8, soloBots: 4 },
  high: { noise: 1, lead: 1, turnRate: 7, cone: 0.988, burstOn: [550, 250], pause: [400, 350], range: 240, boost: true, thrust: 1, damage: 1, soloBots: 5 },
};

export type PickupKind = "repair" | "overcharge" | "shield";
export interface Pickup {
  id: number;
  kind: PickupKind;
  pos: V3;
}

let nextPickupId = 1;

export class Room {
  readonly code: string;
  readonly seed: number;
  readonly field: FieldSpec;
  readonly createdAt = Date.now();
  phase: RoomPhase = "lobby";
  phaseEndsAt = 0;
  readonly matchLength = 180; // seconds
  readonly killTarget = 10;
  difficulty: Difficulty = "medium";
  players = new Map<string, Player>();
  bolts = new Map<number, Bolt>();
  pickups: Pickup[] = [];
  private events: ServerMsg[] = [];
  private tickCount = 0;
  private lastPickupAt = 0;
  private endedAt = 0;
  private spawnCounter = 0;

  constructor(code: string, seedNum: number) {
    this.code = code;
    this.seed = seedNum;
    this.field = generateField(seedNum);
  }

  // ── membership ──────────────────────────────────────────────────
  addPlayer(id: string, name: string, isBot: boolean): Player {
    const isFirst = this.players.size === 0;
    const p: Player = {
      id,
      name: name.slice(0, 16) || (isBot ? "Drone" : "Pilot"),
      isBot,
      host: isFirst,
      connected: true,
      body: {
        pos: [0, 0, 0],
        vel: [0, 0, 0],
        q: quat.identity(),
        boost: PHYS.BOOST_MAX,
        alive: true,
        respawnAt: 0,
      },
      dmg: { shield: PHYS.SHIELD_MAX, hull: PHYS.HULL_MAX, lastDamageAt: 0 },
      kills: 0,
      deaths: 0,
      lastSeq: 0,
      pending: null,
      fireCooldown: 0,
      overchargeUntil: 0,
      boostingNow: false,
      weapon: DEFAULT_WEAPON,
      nextWeapon: DEFAULT_WEAPON,
      bot: isBot
        ? {
            targetId: null,
            retargetAt: 0,
            yaw: null,
            pitch: 0,
            wanderYaw: Math.random() * Math.PI * 2,
            avoidUntil: 0,
            avoidDir: [0, 0, -1],
            aimNoise: 0.035 + Math.random() * 0.04,
            burstUntil: 0,
            pauseUntil: 0,
            orbitSign: Math.random() < 0.5 ? 1 : -1,
            orbitFlipAt: 0,
          }
        : null,
    };
    this.players.set(id, p);
    this.respawn(p, true);
    return p;
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    // promote a new host among connected humans
    if (p.host) {
      const next = [...this.players.values()].find((q) => !q.isBot && q.connected);
      if (next) next.host = true;
    }
  }

  humanCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot && p.connected) n++;
    return n;
  }

  get host(): Player | undefined {
    return [...this.players.values()].find((p) => p.host);
  }

  // ── phase control ───────────────────────────────────────────────
  start(now: number): boolean {
    if (this.phase !== "lobby" && this.phase !== "ended") return false;
    // reset scores + fleet (everyone is marked gone first, so spawn picks only avoid ships already placed)
    for (const p of this.players.values()) p.body.alive = false;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.overchargeUntil = 0;
      this.respawn(p, true);
      p.dmg.shield = PHYS.SHIELD_MAX;
      p.dmg.hull = PHYS.HULL_MAX;
    }
    this.bolts.clear();
    this.pickups = [];
    this.lastPickupAt = now;
    this.phase = "countdown";
    this.phaseEndsAt = now + 5200; // a few seconds to pick a weapon
    this.pushRoom();
    return true;
  }

  /** Player picks a weapon: takes effect immediately if they cannot fire right now, else at respawn. */
  setWeapon(p: Player, id: WeaponId): void {
    p.nextWeapon = id;
    if (this.phase !== "live" || !isAlive(p)) p.weapon = id;
  }

  // ── input ───────────────────────────────────────────────────────
  setInput(p: Player, msg: { seq: number; t3: [number, number, number]; q: Quat; boost: boolean; fire: boolean }) {
    if (msg.seq <= p.lastSeq) return;
    p.lastSeq = msg.seq;
    p.pending = {
      seq: msg.seq,
      t: clampThrust(msg.t3),
      q: quat.normalize(msg.q),
      boost: !!msg.boost,
      fire: !!msg.fire,
    };
  }

  // ── main tick ───────────────────────────────────────────────────
  step(now: number, dt: number): void {
    this.tickCount++;

    if (this.phase === "countdown" && now >= this.phaseEndsAt) {
      this.phase = "live";
      this.phaseEndsAt = now + this.matchLength * 1000;
      this.pushRoom();
    }

    if (this.phase === "live") {
      this.stepLive(now, dt);
      if (now >= this.phaseEndsAt) this.endMatch(now, "time");
      const leader = [...this.players.values()].find((p) => p.kills >= this.killTarget);
      if (leader) this.endMatch(now, "killTarget");
    }

    if (this.phase === "ended" && this.endedAt > 0 && now - this.endedAt > 60_000) {
      // idle on the results screen for a minute → back to lobby
      this.phase = "lobby";
      this.pushRoom();
    }
  }

  private stepLive(now: number, dt: number): void {
    // ── ships ──
    for (const p of this.players.values()) {
      if (!isAlive(p)) {
        if (p.body.respawnAt > 0 && now >= p.body.respawnAt && p.connected) this.respawn(p);
        continue;
      }
      let input = p.pending;
      if (p.bot) {
        input = this.botInput(p, now, dt);
      } else if (!input) {
        input = { seq: 0, t: [0, 0, 0], q: p.body.q, boost: false, fire: false };
      }
      p.pending = null;

      // firing
      const wdef = WEAPONS[p.weapon];
      const widx = WEAPON_ORDER.indexOf(p.weapon);
      p.fireCooldown -= dt;
      const heavy = now < p.overchargeUntil;
      const interval = heavy ? wdef.interval / PHYS.OVERCHARGE_RATE_MULT : wdef.interval;
      // several shots can fall inside one 30 Hz tick for fast weapons: fire them all, each advanced
      // by how long ago it "really" fired, so streams are evenly spaced instead of clumped
      let guard = 4;
      while (input.fire && p.fireCooldown <= 0 && guard-- > 0) {
        const bolt = spawnBolt(p.id, p.body, heavy, wdef, widx);
        bolt.extra = -p.fireCooldown;
        this.bolts.set(bolt.id, bolt);
        p.fireCooldown += interval;
      }
      if (!input.fire && p.fireCooldown < 0) p.fireCooldown = 0;

      // flight + asteroid/arena collisions, resolved per substep (shared with client prediction)
      const { boosting, impact } = stepShipWorld(p.body, input, dt, this.field);
      p.boostingNow = boosting;
      if (impact > 8) {
        const dmg = clamp(impact * PHYS.COLLISION_DMG_FACTOR, 0, PHYS.COLLISION_DMG_CAP);
        this.hurt(p, dmg, now, null);
      }

      regenShield(p.dmg, now, dt);

      // pickups (magnet + collect)
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const pk = this.pickups[i];
        const d = v3.dist(p.body.pos, pk.pos);
        if (d < 14) {
          // gentle magnet
          const pull = v3.scale(v3.norm(v3.sub(pk.pos, p.body.pos)), 26 * dt);
          pk.pos = v3.add(pk.pos, pull);
        }
        if (d < 4) {
          this.applyPickup(p, pk.kind, now);
          this.events.push({ t: "event", kind: "pickup", player: p.id, kind2: pk.kind });
          this.pickups.splice(i, 1);
        }
      }
    }

    // ship-vs-ship: momentum-conserving collision; damage scales with closing speed
    const arr = [...this.players.values()].filter((p) => isAlive(p));
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const closing = collideShips(arr[i].body, arr[j].body);
        if (closing > 4) {
          const dmg = clamp(PHYS.SHIP_BUMP_DMG + closing * 0.25, 0, 22);
          this.hurt(arr[i], dmg, now, arr[j]);
          this.hurt(arr[j], dmg, now, arr[i]);
        }
      }
    }

    // ── bolts (swept segment collision — no tunneling at 210 m/s) ──
    for (const [id, b] of this.bolts) {
      const px = b.pos[0];
      const py = b.pos[1];
      const pz = b.pos[2];
      stepBolt(b, dt + (b.extra ?? 0));
      b.extra = 0;
      let dead = b.life <= 0;
      if (!dead) {
        for (const a of this.field.asteroids) {
          if (segHitsSphere([px, py, pz], b.pos, [a.x, a.y, a.z], a.r * a.s + b.radius)) {
            dead = true;
            break;
          }
        }
      }
      if (!dead) {
        for (const p of this.players.values()) {
          if (p.id === b.owner || !isAlive(p)) continue;
          if (segHitsSphere([px, py, pz], b.pos, p.body.pos, PHYS.SHIP_RADIUS + b.radius)) {
            const shooter = this.players.get(b.owner) ?? null;
            let dmg = b.damage;
            if (shooter?.isBot) dmg *= BOT_TUNING[this.difficulty].damage;
            this.hurt(p, dmg, now, shooter);
            dead = true;
            break;
          }
        }
      }
      if (dead) this.bolts.delete(id);
    }

    // ── pickup spawner ──
    if (now - this.lastPickupAt > PICKUP_INTERVAL * 1000 && this.pickups.length < PICKUP_MAX) {
      this.lastPickupAt = now;
      this.spawnPickup();
    }
  }

  private spawnPickup(): void {
    const kinds: PickupKind[] = ["repair", "overcharge", "shield"];
    // rejection sample a clear spot
    for (let tries = 0; tries < 30; tries++) {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      const dist = 60 + Math.random() * (this.field.bound - 140);
      const pos: V3 = [rr * Math.cos(phi) * dist, u * dist, rr * Math.sin(phi) * dist];
      let clear = true;
      for (const a of this.field.asteroids) {
        if (v3.distSq(pos, [a.x, a.y, a.z]) < (a.r * a.s + 14) ** 2) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      this.pickups.push({ id: nextPickupId++, kind: kinds[Math.floor(Math.random() * kinds.length)], pos });
      return;
    }
  }

  private applyPickup(p: Player, kind: PickupKind, now: number): void {
    if (kind === "repair") p.dmg.hull = Math.min(PHYS.HULL_MAX, p.dmg.hull + 30);
    else if (kind === "shield") {
      p.dmg.shield = PHYS.SHIELD_MAX;
      p.dmg.lastDamageAt = 0; // regen clock reset
    } else p.overchargeUntil = now + PHYS.OVERCHARGE_TIME * 1000;
  }

  /** Damage a player; credit killer on destroy. */
  private hurt(p: Player, amount: number, now: number, killer: Player | null): void {
    if (!isAlive(p)) return;
    const result = applyDamage(p.dmg, amount, now);
    this.events.push({
      t: "event",
      kind: "hit",
      victim: p.id,
      amount,
      shield: result === "shield",
      by: killer?.id,
    });
    if (result === "destroyed") {
      p.deaths++;
      p.body.alive = false;
      p.body.respawnAt = now + PHYS.RESPAWN_TIME * 1000;
      p.body.vel = [0, 0, 0];
      if (killer && killer.id !== p.id) killer.kills++;
      this.events.push({ t: "event", kind: "kill", killer: killer?.id ?? "", victim: p.id });
    }
  }

  /**
   * Safest place to (re)spawn: try many spots on the spawn ring and take the one farthest from every
   * living ship, with clear space around it (no rocks). Facing the arena centre.
   */
  private pickSpawn(p: Player): { pos: V3; yaw: number } {
    const R = this.field.spawnRadius;
    const others: V3[] = [];
    for (const q of this.players.values()) if (q.id !== p.id && isAlive(q)) others.push(q.body.pos);
    let best: { pos: V3; yaw: number } | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const pos: V3 = [Math.cos(a) * R, (Math.random() * 2 - 1) * 40, Math.sin(a) * R];
      let rockGap = Infinity;
      for (const ast of this.field.asteroids) {
        const gap = Math.hypot(pos[0] - ast.x, pos[1] - ast.y, pos[2] - ast.z) - ast.r * ast.s;
        if (gap < rockGap) rockGap = gap;
      }
      if (rockGap < 25) continue; // too close to a rock
      let nearest = Infinity;
      for (const o of others) nearest = Math.min(nearest, Math.hypot(pos[0] - o[0], pos[1] - o[1], pos[2] - o[2]));
      // far from other ships matters most; a little extra credit for open space; tiny noise to vary spots
      const score = Math.min(nearest, 260) + Math.min(rockGap, 60) * 0.4 + Math.random() * 4;
      if (score > bestScore) {
        bestScore = score;
        best = { pos, yaw: Math.atan2(Math.cos(a), Math.sin(a)) };
      }
    }
    if (best) return best;
    // fallback (every candidate blocked): fixed ring slot
    const n = Math.max(1, this.players.size);
    const idx = (this.spawnCounter++ + n) % n;
    return { pos: spawnPoint(idx, n, R), yaw: spawnYaw(idx, n) };
  }

  private respawn(p: Player, instant = false): void {
    const { pos, yaw } = this.pickSpawn(p);
    p.body.pos = pos;
    p.body.vel = [0, 0, 0];
    p.body.q = quat.fromYawPitch(yaw, 0);
    p.body.alive = true;
    p.body.respawnAt = 0;
    if (p.isBot) p.nextWeapon = WEAPON_ORDER[Math.floor(Math.random() * WEAPON_ORDER.length)];
    p.weapon = p.nextWeapon;
    p.fireCooldown = 0;
    p.body.boost = PHYS.BOOST_MAX;
    p.dmg.shield = PHYS.SHIELD_MAX;
    p.dmg.hull = PHYS.HULL_MAX;
    if (!instant && this.phase === "live") this.events.push({ t: "event", kind: "spawn", player: p.id });
  }

  // ── bots ────────────────────────────────────────────────────────
  private botInput(p: Player, now: number, dt: number): MoveInput {
    const brain = p.bot!;
    const tune = BOT_TUNING[this.difficulty];
    if (now >= brain.retargetAt) {
      // hysteresis: stick with a living close target, otherwise re-pick nearest
      const cur = brain.targetId ? this.players.get(brain.targetId) : undefined;
      const keep =
        cur && isAlive(cur) && v3.distSq(p.body.pos, cur.body.pos) < 240 * 240;
      brain.retargetAt = keep
        ? now + 1500
        : now + 4500 + Math.random() * 2500;
      if (!keep) {
        let best: Player | null = null;
        let bestD = Infinity;
        for (const q of this.players.values()) {
          if (q.id === p.id || !isAlive(q) || !q.connected) continue;
          const d = v3.distSq(p.body.pos, q.body.pos);
          if (d < bestD) {
            bestD = d;
            best = q;
          }
        }
        brain.targetId = best?.id ?? null;
      }
    }

    const target = brain.targetId ? this.players.get(brain.targetId) : undefined;
    if (target && isAlive(target)) {
      const P = p.body.pos;
      const T = target.body.pos;
      const V = target.body.vel;
      const dist = v3.dist(P, T);

      // GUN solution: nose points where a 240 m/s bolt meets the target.
      // Aim noise scales with distance: tight up close, sprayy at range.
      const trueShoot = interceptDir(P, T, V, WEAPONS[p.weapon].speed);
      const direct = v3.norm(v3.sub(T, P));
      const shoot: V3 = v3.norm([
        direct[0] + (trueShoot[0] - direct[0]) * tune.lead,
        direct[1] + (trueShoot[1] - direct[1]) * tune.lead,
        direct[2] + (trueShoot[2] - direct[2]) * tune.lead,
      ]);
      const noise = brain.aimNoise * tune.noise * clamp(dist / 120, 0.3, 1);
      const noisyAim: V3 = v3.norm([
        shoot[0] + (Math.random() - 0.5) * noise * 2,
        shoot[1] + (Math.random() - 0.5) * noise * 2,
        shoot[2] + (Math.random() - 0.5) * noise * 2,
      ]);
      const wantYaw = Math.atan2(-noisyAim[0], -noisyAim[2]);
      const wantPitch = Math.asin(clamp(noisyAim[1], -1, 1));
      // limited turn speed: low-level bots swing slowly, so you can out-turn them
      if (brain.yaw === null) {
        brain.yaw = wantYaw;
        brain.pitch = wantPitch;
      } else {
        const maxStep = tune.turnRate * dt;
        let dy = wantYaw - brain.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        brain.yaw += clamp(dy, -maxStep, maxStep);
        brain.pitch += clamp(wantPitch - brain.pitch, -maxStep, maxStep);
      }
      const q = quat.fromYawPitch(brain.yaw, brain.pitch);

      // NAVIGATION solution: thrust follows the ship-speed intercept course,
      // decomposed into the nose frame — nose stays on the gun line while the
      // ship maneuvers toward the collision point
      const S = p.body.boost > 20 ? 88 : 57;
      let flight: V3 = interceptDir(P, T, V, S);

      // in the combat band, blend in an orbit direction so fights become
      // turning battles instead of joust pass-throughs
      const distNow = v3.dist(P, T);
      if (distNow > 24 && distNow < 130) {
        if (now >= brain.orbitFlipAt) {
          brain.orbitSign = Math.random() < 0.5 ? 1 : -1;
          brain.orbitFlipAt = now + 2200 + Math.random() * 2000;
        }
        const toT = v3.norm(v3.sub(T, P));
        const up: V3 = Math.abs(toT[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const tangent = v3.norm(v3.cross(toT, up));
        const orbit: V3 = v3.scale(tangent, brain.orbitSign);
        flight = v3.norm([
          flight[0] * 0.55 + orbit[0] * 0.45,
          flight[1] * 0.55 + orbit[1] * 0.45,
          flight[2] * 0.55 + orbit[2] * 0.45,
        ]);
      }

      // asteroid avoidance with memory (deflects the FLIGHT path only)
      if (now >= brain.avoidUntil) {
        brain.avoidDir = flight;
        const probe: V3 = v3.add(P, v3.scale(flight, 46));
        for (const a of this.field.asteroids) {
          const rr = a.r * a.s + 14;
          if (v3.distSq(probe, [a.x, a.y, a.z]) < rr * rr) {
            const away = v3.norm(v3.sub(probe, [a.x, a.y, a.z]));
            brain.avoidDir = v3.norm(v3.add(flight, v3.scale(away, 1.5)));
            brain.avoidUntil = now + 450;
            break;
          }
        }
      }
      if (brain.avoidUntil > now) {
        flight = brain.avoidDir;
      }
      const local = quat.rotate(quat.conj(q), flight);

      // throttle shaping on top of the intercept thrust; keep a standoff band
      // (30–120) — inside 30 units real dogfighters extend while shooting
      // local -Z is the nose, so forward thrust is the negated local z component
      let tz = clamp(-local[2], -1, 1);
      let boost = false;
      if (dist < 24) {
        tz = -0.55;
      } else if (dist > 120) {
        tz = Math.max(tz, 0.9);
        boost = p.body.boost > 15;
      } else if (dist > 55) {
        boost = p.body.boost > 40 && Math.abs(local[2]) > 0.7;
      }
      if (!tune.boost) boost = false;
      tz *= tune.thrust;
      const tx = clamp(local[0], -0.8, 0.8) * tune.thrust;
      const ty = clamp(local[1], -0.8, 0.8) * tune.thrust;

      // fire only with the bolt-solution in the crosshair
      const facing = quat.rotate(q, [0, 0, -1]);
      const tof = dist / WEAPONS[p.weapon].speed;
      const lead = v3.norm(v3.sub(v3.add(T, v3.scale(V, tof)), P));
      // tighter trigger up close (high); lower levels shoot when only roughly lined up
      const cone = dist < 60 ? Math.min(0.999, tune.cone + 0.006) : tune.cone;
      const onTarget = v3.dot(facing, lead) > cone;
      // burst discipline: short bursts then a pause (longer pauses on low)
      if (onTarget && now >= brain.pauseUntil && now >= brain.burstUntil) {
        brain.burstUntil = now + tune.burstOn[0] + Math.random() * tune.burstOn[1];
      }
      if (now >= brain.burstUntil && brain.burstUntil > 0) {
        brain.pauseUntil = now + tune.pause[0] + Math.random() * tune.pause[1];
        brain.burstUntil = 0;
      }
      const wRange = WEAPONS[p.weapon].speed * WEAPONS[p.weapon].life;
      const fire = onTarget && dist < Math.min(tune.range, wRange * 0.9) && dist > 10 && now < brain.burstUntil;

      return { seq: p.lastSeq, t: [tx, ty, tz], q, boost, fire };
    }

    // no target: wander back toward the action
    brain.wanderYaw += (Math.random() - 0.5) * 0.9 * dt;
    const aim: V3 = [-Math.sin(brain.wanderYaw), 0, -Math.cos(brain.wanderYaw)];
    const q = quat.fromYawPitch(Math.atan2(-aim[0], -aim[2]), 0);
    return { seq: p.lastSeq, t: [0, 0, 0.6], q, boost: false, fire: false };
  }

  // ── snapshots ───────────────────────────────────────────────────
  shouldSnap(): boolean {
    return this.tickCount % Math.round(TICK_RATE / SNAP_RATE) === 0;
  }

  snapshot(now: number): ServerMsg {
    const ships: ShipSnap[] = [];
    for (const p of this.players.values()) {
      ships.push({
        id: p.id,
        pos: [p.body.pos[0], p.body.pos[1], p.body.pos[2]],
        vel: [p.body.vel[0], p.body.vel[1], p.body.vel[2]],
        q: p.body.q,
        ack: p.lastSeq,
        boost: Math.round(p.body.boost),
        shield: Math.round(p.dmg.shield),
        hull: Math.round(p.dmg.hull),
        alive: p.body.alive,
        boosting: p.boostingNow,
        overchargeUntil: p.overchargeUntil,
        respawnAt: p.body.respawnAt,
      });
    }
    const msg: ServerMsg = {
      t: "snap",
      now,
      ships,
      bolts: [...this.bolts.values()].map((b) => ({ id: b.id, pos: [b.pos[0], b.pos[1], b.pos[2]], heavy: b.heavy, w: b.w })),
      pickups: this.pickups.map((pk): PickupSnap => ({ id: pk.id, kind: pk.kind, pos: [pk.pos[0], pk.pos[1], pk.pos[2]] })),
      endsAt: this.phase === "live" ? this.phaseEndsAt : 0,
    };
    return msg;
  }

  /** Drain queued events (call right after broadcasting the snapshot). */
  drainEvents(): ServerMsg[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private endMatch(now: number, reason: "time" | "killTarget"): void {
    this.phase = "ended";
    this.endedAt = now;
    const results = this.roomInfo().players;
    const winner =
      results.reduce((a, b) => (b.kills > a.kills ? b : a), results[0])?.id ?? "";
    this.events.push({ t: "ended", results, reason, winner });
    this.pushRoom();
  }

  private pushRoom(): void {
    this.events.push({ t: "room", room: this.roomInfo() });
  }

  /** Public: queue a room-info refresh (joins, leaves, phase changes). */
  notifyChange(): void {
    this.pushRoom();
  }

  roomInfo(): RoomInfo {
    const players: PlayerInfo[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      kills: p.kills,
      deaths: p.deaths,
      isBot: p.isBot,
      host: p.host,
      connected: p.connected,
    }));
    // sort: humans first, then by kills
    players.sort((a, b) => Number(b.isBot) - Number(a.isBot) || b.kills - a.kills);
    return {
      code: this.code,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      players,
      seed: this.seed,
      matchLength: this.matchLength,
      killTarget: this.killTarget,
      difficulty: this.difficulty,
    };
  }
}

export function isAlive(p: Player): boolean {
  return p.body.alive && p.connected;
}

/** Intercept course: unit direction from P that meets target (pos T, vel V) at constant speed S. */
function interceptDir(P: V3, T: V3, V: V3, S: number): V3 {
  const dx = T[0] - P[0];
  const dy = T[1] - P[1];
  const dz = T[2] - P[2];
  const a = v3.dot(V, V) - S * S;
  const b = 2 * (dx * V[0] + dy * V[1] + dz * V[2]);
  const c = dx * dx + dy * dy + dz * dz;
  let t: number;
  if (Math.abs(a) < 1e-6) {
    t = b !== 0 ? -c / b : Math.sqrt(c) / S;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) {
      t = Math.sqrt(c) / S;
    } else {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / (2 * a);
      const t2 = (-b + sq) / (2 * a);
      t = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
      if (!isFinite(t)) t = Math.sqrt(c) / S;
    }
  }
  t = clamp(t, 0, 12); // cap look-ahead: stale solutions near zero range
  return v3.norm([dx + V[0] * t, dy + V[1] * t, dz + V[2] * t]);
}

/** Segment-vs-sphere test: does segment p0→p1 pass within r of c? */
function segHitsSphere(p0: V3, p1: V3, c: V3, r: number): boolean {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  const lenSq = dx * dx + dy * dy + dz * dz;
  let t = 0;
  if (lenSq > 0) {
    t = ((c[0] - p0[0]) * dx + (c[1] - p0[1]) * dy + (c[2] - p0[2]) * dz) / lenSq;
    t = clamp(t, 0, 1);
  }
  const qx = p0[0] + dx * t - c[0];
  const qy = p0[1] + dy * t - c[1];
  const qz = p0[2] + dz * t - c[2];
  return qx * qx + qy * qy + qz * qz <= r * r;
}
