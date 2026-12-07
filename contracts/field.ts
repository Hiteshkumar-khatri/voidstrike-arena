/**
 * field.ts — deterministic asteroid-field generation, shared verbatim by the
 * game server (collision + spawns) and the Three.js client (rendering).
 * Same seed → same field on every machine; no field state ever crosses the wire.
 */

export interface Asteroid {
  /** position */
  x: number;
  y: number;
  z: number;
  /** collision + base radius */
  r: number;
  /** visual scale multiplier (irregular rocks) */
  s: number;
  /** rotation axis (unit-ish) + speed for idle spin */
  rx: number;
  ry: number;
  rz: number;
  spin: number;
  /** shape seed: picks a displacement variant on the client */
  variant: number;
}

export interface FieldSpec {
  asteroids: Asteroid[];
  /** arena is a sphere of this radius (soft wall) */
  bound: number;
  /** spawn ring radius */
  spawnRadius: number;
}

/** mulberry32 — tiny seeded PRNG, identical output in browser and Node. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VARIANTS = 7;

/**
 * Build the asteroid field for a room. `seed` comes from the server so every
 * client in a room renders (and collides against) identical rocks.
 */
export function generateField(seed: number): FieldSpec {
  const rng = makeRng(seed);
  const bound = 260;
  const spawnRadius = 155;
  const asteroids: Asteroid[] = [];

  // A few big "anchor" rocks, then a denser belt of medium/small ones.
  const big = 14;
  const medium = 46;
  const small = 90;
  const total = big + medium + small;

  for (let i = 0; i < total; i++) {
    const isBig = i < big;
    const isMed = !isBig && i < big + medium;
    // keep the spawn ring (equator band) and center reasonably clear
    let x = 0;
    let y = 0;
    let z = 0;
    let ok = false;
    let tries = 0;
    while (!ok && tries < 40) {
      tries++;
      // uniform-ish in a spherical shell
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      const dist = 40 + Math.pow(rng(), 0.7) * (bound - 70);
      x = rr * Math.cos(phi) * dist;
      y = u * dist;
      z = rr * Math.sin(phi) * dist;
      const horizontal = Math.hypot(x, z);
      const clearCenter = Math.hypot(x, y, z) > 60;
      const clearSpawn = horizontal < 60 || horizontal > spawnRadius + 70 || Math.abs(y) > 70;
      ok = clearCenter && clearSpawn;
    }
    const r = isBig ? 20 + rng() * 16 : isMed ? 8 + rng() * 8 : 3 + rng() * 4;
    // random unit axis
    const ax = rng() * 2 - 1;
    const ay = rng() * 2 - 1;
    const az = rng() * 2 - 1;
    const len = Math.hypot(ax, ay, az) || 1;
    asteroids.push({
      x,
      y,
      z,
      r,
      s: 0.85 + rng() * 0.45,
      rx: ax / len,
      ry: ay / len,
      rz: az / len,
      spin: (rng() - 0.5) * 0.35,
      variant: Math.floor(rng() * VARIANTS),
    });
  }
  return { asteroids, bound, spawnRadius };
}

/** Spawn points: evenly spread ring around the equator, alternating slight Y offset. */
export function spawnPoint(index: number, total: number, spawnRadius: number): [number, number, number] {
  const a = (index / Math.max(1, total)) * Math.PI * 2;
  const y = ((index % 3) - 1) * 26;
  return [Math.cos(a) * spawnRadius, y, Math.sin(a) * spawnRadius];
}

/** Spawn orientation: face arena center (yaw only, level flight). */
export function spawnYaw(index: number, total: number): number {
  const a = (index / Math.max(1, total)) * Math.PI * 2;
  // ship forward is -Z in local space; point from spawn position toward origin
  // spawn sits at (cos a, ·, sin a)*R; nose = (-sin yaw, 0, -cos yaw) must equal (-cos a, 0, -sin a)
  return Math.atan2(Math.cos(a), Math.sin(a));
}
