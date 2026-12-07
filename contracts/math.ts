/**
 * math.ts — minimal quaternion/vector helpers on plain number arrays.
 * Shared by the authoritative server sim and the client prediction, so both
 * sides integrate movement identically. No external deps (runs in Node + browser).
 */

export type V3 = [number, number, number];
export type Quat = [number, number, number, number]; // x, y, z, w

export const v3 = {
  add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  len: (a: V3): number => Math.hypot(a[0], a[1], a[2]),
  dist: (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  distSq: (a: V3, b: V3): number =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2,
  norm: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  cross: (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
};

export const quat = {
  identity: (): Quat => [0, 0, 0, 1],
  /** rotate vector v by quaternion q */
  rotate: (q: Quat, v: V3): V3 => {
    const [qx, qy, qz, qw] = q;
    const [vx, vy, vz] = v;
    // t = 2 * cross(q.xyz, v)
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    return [
      vx + qw * tx + (qy * tz - qz * ty),
      vy + qw * ty + (qz * tx - qx * tz),
      vz + qw * tz + (qx * ty - qy * tx),
    ];
  },
  normalize: (q: Quat): Quat => {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  },
  /** conjugate (inverse for unit quats) */
  conj: (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]],
  mul: (a: Quat, b: Quat): Quat => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ],
  /** quaternion from yaw (Y), then pitch (X) — FPS-style, roll applied separately by clients that need it */
  fromYawPitch: (yaw: number, pitch: number): Quat => {
    const cy = Math.cos(yaw / 2);
    const sy = Math.sin(yaw / 2);
    const cp = Math.cos(pitch / 2);
    const sp = Math.sin(pitch / 2);
    // q = yawQ(Y axis) * pitchQ(X axis)  ->  nose (-Z) = [-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)]
    return [
      cy * sp,
      sy * cp,
      -sy * sp,
      cy * cp,
    ];
  },
  /** slerp between unit quats */
  slerp: (a: Quat, b: Quat, t: number): Quat => {
    let bx = b[0];
    let by = b[1];
    let bz = b[2];
    let bw = b[3];
    let cosHalf = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (cosHalf < 0) {
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
      cosHalf = -cosHalf;
    }
    if (cosHalf > 0.9995) {
      return quat.normalize([
        a[0] + (bx - a[0]) * t,
        a[1] + (by - a[1]) * t,
        a[2] + (bz - a[2]) * t,
        a[3] + (bw - a[3]) * t,
      ]);
    }
    const half = Math.acos(cosHalf);
    const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
    const ra = Math.sin((1 - t) * half) / sinHalf;
    const rb = Math.sin(t * half) / sinHalf;
    return [
      a[0] * ra + bx * rb,
      a[1] * ra + by * rb,
      a[2] * ra + bz * rb,
      a[3] * ra + bw * rb,
    ];
  },
};

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
