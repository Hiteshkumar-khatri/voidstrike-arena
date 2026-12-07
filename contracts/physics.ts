/**
 * physics.ts — shared flight model + combat constants. THE SAME CODE runs in the
 * authoritative server tick and in the client-side predictor, so local prediction
 * and server truth never diverge.
 */

import { clamp, quat, v3, type Quat, type V3 } from "./math";
import type { WeaponDef } from "./weapons";

export const PHYS = {
  SHIP_RADIUS: 2.4,

  MAIN_THRUST: 60, // m/s^2 forward
  STRAFE_THRUST: 40, // lateral / vertical
  REVERSE_MULT: 0.55,

  BOOST_MULT: 1.85,
  BOOST_DRAIN: 22, // energy per second
  BOOST_REGEN: 20, // per second, not while boosting
  BOOST_MAX: 100,

  // Drag = linear + quadratic (aerodynamic-style): terminal speed emerges from
  // thrust vs drag (~56 m/s normal, ~78 m/s boosted) instead of a hard wall.
  DRAG: 0.15,
  DRAG_QUAD: 0.0165,
  MAX_SPEED: 62, // safety clamp only
  BOOST_SPEED: 88, // safety clamp only

  // Flight assist (inertial dampeners): kills drift on axes the pilot isn't thrusting.
  ASSIST_STRAFE: 2.4, // 1/s braking on strafe/vertical axes with no input
  ASSIST_GRIP: 0.5, // 1/s sideways grip while thrusting (ship turns where it points)
  ASSIST_COAST: 0.45, // 1/s forward braking when throttle released
  ASSIST_BRAKE: 3.4, // 1/s extra braking while S is held and the ship is still moving forward
  BOOST_TURN_MULT: 0.78, // boosting makes the ship heavier to steer

  // Angular limits — the server enforces these, so aim can't teleport.
  MAX_TURN_RATE: 6.5, // rad/s
  MAX_TARGET_LEAD: 1.1, // rad the aim target may lead the ship (client feel only)
  SUBSTEP: 1 / 60,
  SHIP_RESTITUTION: 0.55,

  // weapon stats (speed, damage, fire rate...) live in weapons.ts
  OVERCHARGE_DAMAGE_MULT: 1.6,
  OVERCHARGE_RATE_MULT: 1.45,
  OVERCHARGE_TIME: 15,

  SHIELD_MAX: 40,
  HULL_MAX: 60,
  SHIELD_REGEN: 10, // per second
  SHIELD_DELAY: 4, // seconds after damage before regen

  RESPAWN_TIME: 5, // seconds — long enough to pick a weapon
  COLLISION_DMG_FACTOR: 0.5, // damage = impactSpeed * factor, capped
  COLLISION_DMG_CAP: 28,
  SHIP_BUMP_DMG: 6,

  ARENA_WARN: 0.86, // fraction of bound where the warning zone starts
} as const;

/** Per-player movement intent, sent client → server (and replayed locally). */
export interface MoveInput {
  seq: number;
  /** local-space thrust: [strafe(+right), vertical(+up), forward(+ahead)] each in [-1,1] */
  t: [number, number, number];
  /** unit orientation quaternion (client-authoritative aim) */
  q: Quat;
  boost: boolean;
  fire: boolean;
}

export interface ShipBody {
  pos: V3;
  vel: V3;
  q: Quat;
  boost: number; // energy 0..100
  alive: boolean;
  /** server-assigned respawn-at timestamp (ms epoch), 0 when alive */
  respawnAt: number;
}

/** Rotate `from` toward `to` by at most `maxAngle` radians. */
export function limitTurn(from: Quat, to: Quat, maxAngle: number): Quat {
  const dot = Math.abs(from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + from[3] * to[3]);
  const angle = 2 * Math.acos(Math.min(1, dot));
  if (angle <= maxAngle || angle < 1e-6) return to;
  return quat.slerp(from, to, maxAngle / angle);
}

/** Angle in radians between two orientations. */
export function quatAngle(a: Quat, b: Quat): number {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot));
}

function stepOnce(body: ShipBody, input: MoveInput, h: number): boolean {
  const [tx, ty, tz] = input.t;
  const boosting = input.boost && body.boost > 0.5 && (tz > 0.1 || v3.len(body.vel) > PHYS.MAX_SPEED * 0.9);
  if (boosting) body.boost = Math.max(0, body.boost - PHYS.BOOST_DRAIN * h);
  else body.boost = Math.min(PHYS.BOOST_MAX, body.boost + PHYS.BOOST_REGEN * h);

  // orientation: turn toward the aim target at a bounded angular rate
  body.q = limitTurn(body.q, input.q, PHYS.MAX_TURN_RATE * (boosting ? PHYS.BOOST_TURN_MULT : 1) * h);

  // thrust in the ship's real (rate-limited) frame
  // tz > 0 = forward = toward the nose, which is local -Z (matches bolts, camera, bots)
  const fwd = tz >= 0 ? tz : tz * PHYS.REVERSE_MULT;
  const worldAccel = quat.rotate(body.q, [
    tx * PHYS.STRAFE_THRUST,
    ty * PHYS.STRAFE_THRUST,
    -fwd * PHYS.MAIN_THRUST * (boosting ? PHYS.BOOST_MULT : 1),
  ]);
  body.vel[0] += worldAccel[0] * h;
  body.vel[1] += worldAccel[1] * h;
  body.vel[2] += worldAccel[2] * h;

  // flight assist in the local frame
  const lv = quat.rotate(quat.conj(body.q), body.vel);
  lv[0] *= Math.exp(-(Math.abs(tx) < 0.05 ? PHYS.ASSIST_STRAFE : PHYS.ASSIST_GRIP) * h);
  lv[1] *= Math.exp(-(Math.abs(ty) < 0.05 ? PHYS.ASSIST_STRAFE : PHYS.ASSIST_GRIP) * h);
  if (Math.abs(tz) < 0.05) lv[2] *= Math.exp(-PHYS.ASSIST_COAST * h);
  else if (tz < 0 && lv[2] < -1) lv[2] *= Math.exp(-PHYS.ASSIST_BRAKE * -tz * h); // S = real brake while moving forward
  const wv = quat.rotate(body.q, lv);
  body.vel[0] = wv[0];
  body.vel[1] = wv[1];
  body.vel[2] = wv[2];

  // drag: linear + speed-proportional (quadratic) term
  const speed = v3.len(body.vel);
  const drag = Math.exp(-(PHYS.DRAG + PHYS.DRAG_QUAD * speed) * h);
  body.vel[0] *= drag;
  body.vel[1] *= drag;
  body.vel[2] *= drag;

  // safety clamp
  const maxSpeed = boosting ? PHYS.BOOST_SPEED : PHYS.MAX_SPEED;
  const sp = v3.len(body.vel);
  if (sp > maxSpeed) {
    const k = maxSpeed / sp;
    body.vel[0] *= k;
    body.vel[1] *= k;
    body.vel[2] *= k;
  }

  body.pos[0] += body.vel[0] * h;
  body.pos[1] += body.vel[1] * h;
  body.pos[2] += body.vel[2] * h;
  return boosting;
}

/** Number of fixed substeps for a frame of length dt (server 30Hz → 2, client 60Hz → 1). */
function substeps(dt: number): number {
  return Math.max(1, Math.ceil(dt / PHYS.SUBSTEP - 1e-6));
}

/** Advance one ship by one fixed step (no world collisions). Mutates body in place. */
export function stepShip(body: ShipBody, input: MoveInput, dt: number): { boosting: boolean } {
  const n = substeps(dt);
  let boosting = false;
  for (let i = 0; i < n; i++) boosting = stepOnce(body, input, dt / n) || boosting;
  return { boosting };
}

export interface WorldStepResult {
  boosting: boolean;
  /** strongest asteroid impact speed this step (0 = none) */
  impact: number;
}

/**
 * Flight + world collisions, resolved on every substep so fast ships can't
 * tunnel through rocks. Shared verbatim by server tick and client predictor.
 */
export function stepShipWorld(
  body: ShipBody,
  input: MoveInput,
  dt: number,
  field: { asteroids: ReadonlyArray<{ x: number; y: number; z: number; r: number; s: number }>; bound: number } | null,
): WorldStepResult {
  const n = substeps(dt);
  const h = dt / n;
  let boosting = false;
  let impact = 0;
  for (let i = 0; i < n; i++) {
    boosting = stepOnce(body, input, h) || boosting;
    if (!field) continue;
    for (const a of field.asteroids) {
      const dx = body.pos[0] - a.x;
      const dy = body.pos[1] - a.y;
      const dz = body.pos[2] - a.z;
      const reach = a.r * a.s + PHYS.SHIP_RADIUS;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach || dz > reach || dz < -reach) continue;
      const hit = collideSphere(body, [a.x, a.y, a.z], a.r * a.s);
      if (hit > impact) impact = hit;
    }
    collideArena(body, field.bound);
  }
  return { boosting, impact };
}

/**
 * Elastic-ish ship↔ship collision (equal mass). Separates the pair and exchanges
 * momentum along the contact normal. Returns the closing speed (0 = no contact).
 */
export function collideShips(a: ShipBody, b: ShipBody, restitution: number = PHYS.SHIP_RESTITUTION): number {
  const dx = a.pos[0] - b.pos[0];
  const dy = a.pos[1] - b.pos[1];
  const dz = a.pos[2] - b.pos[2];
  const d = Math.hypot(dx, dy, dz);
  const min = PHYS.SHIP_RADIUS * 2;
  if (d >= min || d === 0) return 0;
  const nx = dx / d;
  const ny = dy / d;
  const nz = dz / d;
  const push = (min - d) / 2;
  a.pos[0] += nx * push; a.pos[1] += ny * push; a.pos[2] += nz * push;
  b.pos[0] -= nx * push; b.pos[1] -= ny * push; b.pos[2] -= nz * push;
  const rel = (a.vel[0] - b.vel[0]) * nx + (a.vel[1] - b.vel[1]) * ny + (a.vel[2] - b.vel[2]) * nz;
  if (rel >= 0) return 0; // already separating
  const j = (-(1 + restitution) * rel) / 2; // equal masses
  a.vel[0] += j * nx; a.vel[1] += j * ny; a.vel[2] += j * nz;
  b.vel[0] -= j * nx; b.vel[1] -= j * ny; b.vel[2] -= j * nz;
  return -rel;
}

export interface Bolt {
  id: number;
  owner: string;
  pos: V3;
  vel: V3;
  life: number;
  /** true = overcharged bolt */
  heavy: boolean;
  /** weapon index (see weapons.ts WEAPON_ORDER) */
  w: number;
  /** damage this bolt deals on a hit (overcharge already applied) */
  damage: number;
  /** hit radius */
  radius: number;
  /** extra seconds to advance on its first step (sub-tick fire timing) */
  extra?: number;
}

let nextBoltId = 1;
export function spawnBolt(owner: string, ship: ShipBody, heavy: boolean, weapon: WeaponDef, widx: number): Bolt {
  let fwd = quat.rotate(ship.q, [0, 0, -1]);
  if (weapon.spread > 0) {
    // random point inside the weapon's accuracy cone
    const right = quat.rotate(ship.q, [1, 0, 0]);
    const up = quat.rotate(ship.q, [0, 1, 0]);
    const r = weapon.spread * Math.sqrt(Math.random());
    const phi = Math.random() * Math.PI * 2;
    const a = Math.cos(phi) * r;
    const b = Math.sin(phi) * r;
    fwd = v3.norm([
      fwd[0] + right[0] * a + up[0] * b,
      fwd[1] + right[1] * a + up[1] * b,
      fwd[2] + right[2] * a + up[2] * b,
    ]);
  }
  const nose: V3 = [
    ship.pos[0] + fwd[0] * (PHYS.SHIP_RADIUS + 0.6),
    ship.pos[1] + fwd[1] * (PHYS.SHIP_RADIUS + 0.6),
    ship.pos[2] + fwd[2] * (PHYS.SHIP_RADIUS + 0.6),
  ];
  return {
    id: nextBoltId++,
    owner,
    pos: nose,
    vel: [
      fwd[0] * weapon.speed + ship.vel[0],
      fwd[1] * weapon.speed + ship.vel[1],
      fwd[2] * weapon.speed + ship.vel[2],
    ],
    life: weapon.life,
    heavy,
    w: widx,
    damage: heavy ? weapon.damage * PHYS.OVERCHARGE_DAMAGE_MULT : weapon.damage,
    radius: weapon.radius,
  };
}

export function stepBolt(b: Bolt, dt: number): void {
  b.pos[0] += b.vel[0] * dt;
  b.pos[1] += b.vel[1] * dt;
  b.pos[2] += b.vel[2] * dt;
  b.life -= dt;
}

export interface Damageable {
  shield: number;
  hull: number;
  lastDamageAt: number; // ms epoch
}

/** Apply damage to shield-first model. Returns 'shield' | 'hull' | 'destroyed'. */
export function applyDamage(
  d: Damageable,
  amount: number,
  now: number,
): "shield" | "hull" | "destroyed" {
  d.lastDamageAt = now;
  let rest = amount;
  if (d.shield > 0) {
    const absorbed = Math.min(d.shield, rest);
    d.shield -= absorbed;
    rest -= absorbed;
  }
  if (rest > 0) d.hull -= rest;
  if (d.hull <= 0) {
    d.hull = 0;
    return "destroyed";
  }
  return d.shield > 0 || amount <= 0 ? "shield" : "hull";
}

export function regenShield(d: Damageable, now: number, dt: number): void {
  if (now - d.lastDamageAt < PHYS.SHIELD_DELAY * 1000) return;
  d.shield = Math.min(PHYS.SHIELD_MAX, d.shield + PHYS.SHIELD_REGEN * dt);
}

/** Push a ship out of a sphere (asteroid). Returns impact speed (0 if no hit). */
export function collideSphere(
  body: ShipBody,
  center: V3,
  radius: number,
  restitution = 0.45,
): number {
  const dx = body.pos[0] - center[0];
  const dy = body.pos[1] - center[1];
  const dz = body.pos[2] - center[2];
  const dist = Math.hypot(dx, dy, dz);
  const minDist = radius + PHYS.SHIP_RADIUS;
  if (dist >= minDist || dist === 0) return 0;
  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;
  // impact speed = velocity into the surface
  const vn = body.vel[0] * nx + body.vel[1] * ny + body.vel[2] * nz;
  const impact = vn < 0 ? -vn : 0;
  // push out
  const push = minDist - dist;
  body.pos[0] += nx * push;
  body.pos[1] += ny * push;
  body.pos[2] += nz * push;
  if (vn < 0) {
    // reflect with restitution
    const j = -(1 + restitution) * vn;
    body.vel[0] += j * nx;
    body.vel[1] += j * ny;
    body.vel[2] += j * nz;
  }
  return impact;
}

/** Soft arena boundary: reflect velocity near bound, hard-clamp at bound. */
export function collideArena(body: ShipBody, bound: number): number {
  const dist = v3.len(body.pos);
  const maxDist = bound - PHYS.SHIP_RADIUS;
  if (dist <= maxDist) return 0;
  const nx = body.pos[0] / (dist || 1);
  const ny = body.pos[1] / (dist || 1);
  const nz = body.pos[2] / (dist || 1);
  body.pos[0] = nx * maxDist;
  body.pos[1] = ny * maxDist;
  body.pos[2] = nz * maxDist;
  const vn = body.vel[0] * nx + body.vel[1] * ny + body.vel[2] * nz;
  if (vn > 0) {
    body.vel[0] -= 1.6 * vn * nx;
    body.vel[1] -= 1.6 * vn * ny;
    body.vel[2] -= 1.6 * vn * nz;
    return vn;
  }
  return 0;
}

export function clampThrust(t: [number, number, number]): [number, number, number] {
  return [clamp(t[0], -1, 1), clamp(t[1], -1, 1), clamp(t[2], -1, 1)];
}
