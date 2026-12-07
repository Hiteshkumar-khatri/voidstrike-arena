/**
 * aimassist.ts — pure aim-assist math (no DOM, no game state) so it can be unit-tested.
 *
 * Finds the enemy whose lead point (where a bolt will actually meet it) is closest to the aim
 * direction, inside a small cone. Then it (a) eases the aim toward that lead point and (b) returns
 * a mouse slow-down factor. The pull fades to zero at the cone edge, never overshoots, and is weak
 * enough that the player still does the aiming.
 */
import * as THREE from "three";
import type { Quat, V3 } from "@contracts/math";

export interface AssistEnemy {
  pos: V3;
  vel: V3;
}

export interface AssistResult {
  quat: Quat;
  /** multiply mouse movement by this (1 = no slow-down) */
  scale: number;
  /** an enemy is inside the assist cone */
  engaged: boolean;
}

const _aim = new THREE.Vector3();
const _lead = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _dq = new THREE.Quaternion();

/** half-angle of the assist cone in radians for a strength in 0..1 (~3° .. ~8.5°) */
export function assistCone(strength: number): number {
  return 0.05 + 0.1 * strength;
}

export function computeAssist(
  target: Quat,
  shipPos: V3,
  shipVel: V3,
  enemies: AssistEnemy[],
  strength: number,
  dt: number,
  boltSpeed: number,
  maxRange: number,
): AssistResult {
  const none: AssistResult = { quat: target, scale: 1, engaged: false };
  if (strength <= 0) return none;

  _q.set(target[0], target[1], target[2], target[3]);
  _aim.set(0, 0, -1).applyQuaternion(_q);
  const cone = assistCone(strength);
  let bestAng = cone;
  let found = false;
  for (const e of enemies) {
    const dx = e.pos[0] - shipPos[0];
    const dy = e.pos[1] - shipPos[1];
    const dz = e.pos[2] - shipPos[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 20 || dist > maxRange) continue;
    const t = dist / boltSpeed;
    // bolts inherit the shooter's velocity, so only the *relative* velocity matters
    const lx = dx + (e.vel[0] - shipVel[0]) * t;
    const ly = dy + (e.vel[1] - shipVel[1]) * t;
    const lz = dz + (e.vel[2] - shipVel[2]) * t;
    const ll = Math.hypot(lx, ly, lz) || 1;
    const cos = (lx * _aim.x + ly * _aim.y + lz * _aim.z) / ll;
    const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
    if (ang < bestAng) {
      bestAng = ang;
      found = true;
      _lead.set(lx / ll, ly / ll, lz / ll);
    }
  }
  if (!found) return none;

  const closeness = 1 - bestAng / cone; // 0 at the cone edge .. 1 on the lead point
  const scale = 1 - 0.4 * strength * closeness;
  _axis.crossVectors(_aim, _lead);
  const s = _axis.length();
  if (s < 1e-6) return { quat: target, scale, engaged: true };
  _axis.divideScalar(s);
  const step = bestAng * (1 - Math.exp(-8 * strength * closeness * dt)); // never more than bestAng
  _dq.setFromAxisAngle(_axis, step);
  _q.premultiply(_dq).normalize();
  return { quat: [_q.x, _q.y, _q.z, _q.w], scale, engaged: true };
}
