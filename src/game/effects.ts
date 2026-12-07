/**
 * effects.ts — pooled visual effects: laser bolts (instanced), a ring-buffer
 * particle system (explosions, impacts, thruster trails), and light flashes.
 * Zero allocation per frame in the hot loop.
 */

import * as THREE from "three";
import { glowTexture } from "./world";
import { weaponFromIndex } from "@contracts/weapons";
import type { V3 } from "@contracts/math";

const MAX_PARTICLES = 1200;
const MAX_BOLTS = 320;
const MAX_ORBS = 64;
const MAX_FLASHES = 3;

export class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private cursor = 0;

  constructor() {
    this.pos = new Float32Array(MAX_PARTICLES * 3);
    this.col = new Float32Array(MAX_PARTICLES * 3);
    this.vel = new Float32Array(MAX_PARTICLES * 3);
    this.life = new Float32Array(MAX_PARTICLES);
    this.maxLife = new Float32Array(MAX_PARTICLES);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.5,
      map: glowTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)"),
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    for (let i = 0; i < MAX_PARTICLES; i++) this.life[i] = 0;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, life: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = color.r;
    this.col[i * 3 + 1] = color.g;
    this.col[i * 3 + 2] = color.b;
    this.life[i] = life;
    this.maxLife[i] = life;
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i] <= 0) {
        // park dead particles far away
        this.pos[i * 3 + 1] = 1e7;
        continue;
      }
      this.life[i] -= dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      // drag + fade via color darkening (additive blending)
      const damp = Math.exp(-1.6 * dt);
      this.vel[i * 3] *= damp;
      this.vel[i * 3 + 1] *= damp;
      this.vel[i * 3 + 2] *= damp;
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      const fade = f * f;
      this.col[i * 3] *= 0.92 + fade * 0.08;
      this.col[i * 3 + 1] *= 0.92 + fade * 0.08;
      this.col[i * 3 + 2] *= 0.92 + fade * 0.08;
    }
    (this.points.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }

  explosion(p: V3, color: THREE.Color, scale = 1): void {
    const n = Math.floor(46 * scale);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      const speed = (8 + Math.random() * 26) * scale;
      const c = Math.random() < 0.4 ? new THREE.Color(0xfff2cc) : color;
      this.spawn(
        p[0], p[1], p[2],
        rr * Math.cos(phi) * speed, u * speed, rr * Math.sin(phi) * speed,
        c, 0.5 + Math.random() * 0.9,
      );
    }
  }

  impact(p: V3, color: THREE.Color): void {
    for (let i = 0; i < 8; i++) {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      const speed = 5 + Math.random() * 12;
      this.spawn(
        p[0], p[1], p[2],
        rr * Math.cos(phi) * speed, u * speed, rr * Math.sin(phi) * speed,
        color, 0.2 + Math.random() * 0.35,
      );
    }
  }

  /** burst of sparks where a shot leaves the gun */
  muzzle(p: V3, w: number): void {
    const n = w === 2 ? 12 : w === 1 ? 3 : 5;
    const col = TRAIL_COLORS[w] ?? TRAIL_COLORS[0];
    const sp = w === 2 ? 9 : 16;
    for (let i = 0; i < n; i++) {
      this.spawn(
        p[0], p[1], p[2],
        (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp,
        Math.random() < 0.4 ? WHITE : col, 0.12 + Math.random() * (w === 2 ? 0.3 : 0.15),
      );
    }
  }

  /** where a shot ended: a different burst for each weapon */
  impactWeapon(p: V3, w: number): void {
    const burst = (n: number, smin: number, smax: number, lmin: number, lmax: number, col: THREE.Color, whiteChance: number) => {
      for (let i = 0; i < n; i++) {
        const u = Math.random() * 2 - 1;
        const phi = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(1 - u * u);
        const speed = smin + Math.random() * (smax - smin);
        this.spawn(
          p[0], p[1], p[2],
          rr * Math.cos(phi) * speed, u * speed, rr * Math.sin(phi) * speed,
          Math.random() < whiteChance ? WHITE : col, lmin + Math.random() * (lmax - lmin),
        );
      }
    };
    if (w === 2) {
      burst(40, 6, 24, 0.3, 0.8, TRAIL_COLORS[2], 0.3); // big splash
      burst(10, 1.5, 5, 0.8, 1.2, TRAIL_COLORS[2], 0); // lingering embers
    } else if (w === 1) {
      burst(8, 8, 22, 0.12, 0.3, TRAIL_COLORS[1], 0.3); // quick sparks
    } else {
      burst(12, 6, 16, 0.15, 0.4, TRAIL_COLORS[0], 0.5); // sharp flash
    }
  }

  thruster(p: V3, back: V3, color: THREE.Color, boosting: boolean): void {
    const spread = boosting ? 3.4 : 1.6;
    this.spawn(
      p[0] + (Math.random() - 0.5) * 0.6,
      p[1] + (Math.random() - 0.5) * 0.6,
      p[2] + (Math.random() - 0.5) * 0.6,
      back[0] * (14 + Math.random() * 10) + (Math.random() - 0.5) * spread,
      back[1] * (14 + Math.random() * 10) + (Math.random() - 0.5) * spread,
      back[2] * (14 + Math.random() * 10) + (Math.random() - 0.5) * spread,
      color,
      0.25 + Math.random() * 0.25,
    );
  }
}

interface TrackedBolt {
  id: number;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  heavy: boolean;
  w: number;
  speed: number;
  bornAt: number;
}

/** per-weapon look: [normal colour, overcharged colour] */
export const WEAPON_COLORS: Array<[number, number]> = [
  [0x57b8ff, 0xffa040], // laser  – blue beam
  [0xffb830, 0xff6a2a], // cannon – hot orange-yellow tracer
  [0x3dff8a, 0xffa040], // plasma – green orb
];

const WHITE = new THREE.Color(0xffffff);
const TRAIL_COLORS = [new THREE.Color(0x8fd4ff), new THREE.Color(0xffc860), new THREE.Color(0x6dffaa)];
const TRAIL_HEAVY = new THREE.Color(0xffb060);

const additive = (opacity: number) =>
  new THREE.MeshBasicMaterial({
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity,
  });

/** one instanced mesh with per-instance colour */
function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, max: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, max);
  m.count = 0;
  m.frustumCulled = false;
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
  return m;
}

/**
 * Shots, drawn in glowing layers:
 *  laser  – white-hot core inside a soft blue halo (a beam)
 *  cannon – short hot tracer with a wider orange halo and a spark trail
 *  plasma – pulsing orb (core + body + breathing halo) with a spinning ring and a sparkle trail
 */
export class BoltRenderer {
  readonly group = new THREE.Group();
  private core: THREE.InstancedMesh;
  private halo: THREE.InstancedMesh;
  private orbCore: THREE.InstancedMesh;
  private orbMid: THREE.InstancedMesh;
  private orbHalo: THREE.InstancedMesh;
  private rings: THREE.InstancedMesh;
  private tracked = new Map<number, TrackedBolt>();
  /** called once for every newly seen bolt (muzzle flash) */
  onSpawn: ((pos: V3, w: number, heavy: boolean) => void) | null = null;
  private _m = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _q2 = new THREE.Quaternion();
  private _dir = new THREE.Vector3();
  private _scale = new THREE.Vector3();
  private _color = new THREE.Color();
  private _tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7);
  private _zAxis = new THREE.Vector3(0, 0, 1);

  constructor() {
    const streak = new THREE.CylinderGeometry(0.22, 0.22, 5.2, 8, 1, true);
    streak.rotateX(Math.PI / 2); // align along Z
    this.core = instanced(streak, additive(1), MAX_BOLTS);
    this.halo = instanced(streak, additive(0.32), MAX_BOLTS);

    this.orbCore = instanced(new THREE.IcosahedronGeometry(1, 1), additive(1), MAX_ORBS);
    this.orbMid = instanced(new THREE.IcosahedronGeometry(1, 2), additive(0.8), MAX_ORBS);
    this.orbHalo = instanced(new THREE.IcosahedronGeometry(1, 2), additive(0.2), MAX_ORBS);
    this.rings = instanced(new THREE.TorusGeometry(1.5, 0.07, 6, 28), additive(0.85), MAX_ORBS);

    // draw order: soft halos first, hot cores last
    this.group.add(this.halo, this.orbHalo, this.orbMid, this.rings, this.core, this.orbCore);
  }

  /** reconcile with a snapshot; returns the bolts that disappeared (for impact FX) */
  sync(snaps: Array<{ id: number; pos: V3; heavy: boolean; w: number }>, now: number): Array<{ pos: V3; w: number }> {
    const gone: Array<{ pos: V3; w: number }> = [];
    const seen = new Set<number>();
    for (const s of snaps) {
      seen.add(s.id);
      let b = this.tracked.get(s.id);
      if (!b) {
        b = {
          id: s.id,
          pos: new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]),
          prev: new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]),
          heavy: s.heavy,
          w: s.w,
          speed: weaponFromIndex(s.w).speed,
          bornAt: now,
        };
        this.tracked.set(s.id, b);
        this.onSpawn?.(s.pos, s.w, s.heavy);
      } else {
        b.prev.copy(b.pos);
        b.pos.set(s.pos[0], s.pos[1], s.pos[2]);
        b.bornAt = now;
      }
    }
    for (const [id, b] of this.tracked) {
      if (!seen.has(id)) {
        gone.push({ pos: [b.pos.x, b.pos.y, b.pos.z], w: b.w });
        this.tracked.delete(id);
      }
    }
    return gone;
  }

  /** extrapolate bolt positions to the render instant (bounded to +90ms) and draw all layers */
  render(nowMs: number, particles?: Particles): void {
    const t = nowMs / 1000;
    let i = 0;
    let o = 0;
    for (const b of this.tracked.values()) {
      this._dir.subVectors(b.pos, b.prev);
      const segLen = this._dir.length();
      if (segLen < 0.001) continue;
      this._dir.divideScalar(segLen);
      const ahead = Math.min(90, Math.max(0, nowMs - b.bornAt)) / 1000;
      const px = b.pos.x + this._dir.x * ahead * b.speed;
      const py = b.pos.y + this._dir.y * ahead * b.speed;
      const pz = b.pos.z + this._dir.z * ahead * b.speed;
      const cols = WEAPON_COLORS[b.w] ?? WEAPON_COLORS[0];
      const tint = b.heavy ? cols[1] : cols[0];
      this._q.setFromUnitVectors(FORWARD, this._dir);

      if (b.w === 2) {
        // ── plasma orb ──
        if (o >= MAX_ORBS) continue;
        const k = b.heavy ? 1.35 : 1;
        const pulse = 1 + 0.12 * Math.sin(t * 18 + b.id);
        const breathe = 1 + 0.2 * Math.sin(t * 9 + b.id * 1.7);
        const put = (mesh: THREE.InstancedMesh, scale: number, color: THREE.Color | number) => {
          this._m.makeScale(scale, scale, scale);
          this._m.setPosition(px, py, pz);
          mesh.setMatrixAt(o, this._m);
          mesh.setColorAt(o, typeof color === "number" ? this._color.setHex(color) : color);
        };
        put(this.orbCore, 0.55 * pulse * k, WHITE);
        put(this.orbMid, 1.1 * pulse * k, tint);
        put(this.orbHalo, 2.0 * breathe * k, tint);
        // spinning, tilted ring
        this._q2.copy(this._q).multiply(this._tilt).multiply(new THREE.Quaternion().setFromAxisAngle(this._zAxis, t * 7 + b.id));
        this._m.makeRotationFromQuaternion(this._q2);
        this._m.scale(this._scale.set(k, k, k));
        this._m.setPosition(px, py, pz);
        this.rings.setMatrixAt(o, this._m);
        this.rings.setColorAt(o, this._color.setHex(tint));
        o++;
        if (particles) {
          const tc = b.heavy ? TRAIL_HEAVY : TRAIL_COLORS[2];
          for (let n = 0; n < 2; n++) {
            particles.spawn(
              px - this._dir.x * 1.2, py - this._dir.y * 1.2, pz - this._dir.z * 1.2,
              (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5,
              tc, 0.35 + Math.random() * 0.3,
            );
          }
        }
      } else {
        // ── laser beam / cannon tracer ──
        if (i >= MAX_BOLTS) continue;
        const laser = b.w === 0;
        const k = b.heavy ? 1.35 : 1;
        // core: thin and white-hot
        this._m.makeRotationFromQuaternion(this._q);
        this._m.scale(this._scale.set((laser ? 0.5 : 0.55) * k, (laser ? 0.5 : 0.55) * k, laser ? 1.35 : 0.42));
        this._m.setPosition(px, py, pz);
        this.core.setMatrixAt(i, this._m);
        this.core.setColorAt(i, this._color.setHex(tint).lerp(WHITE, 0.75));
        // halo: wide, soft, coloured (cannon halo trails behind the tracer for a streak)
        this._m.makeRotationFromQuaternion(this._q);
        this._m.scale(this._scale.set((laser ? 2.4 : 1.9) * k, (laser ? 2.4 : 1.9) * k, laser ? 1.2 : 0.75));
        const back = laser ? 0 : 0.7;
        this._m.setPosition(px - this._dir.x * back, py - this._dir.y * back, pz - this._dir.z * back);
        this.halo.setMatrixAt(i, this._m);
        this.halo.setColorAt(i, this._color.setHex(tint));
        i++;
        if (particles && (laser || Math.random() < 0.35)) {
          const tc = b.heavy ? TRAIL_HEAVY : TRAIL_COLORS[b.w] ?? TRAIL_COLORS[0];
          particles.spawn(
            px - this._dir.x * 2, py - this._dir.y * 2, pz - this._dir.z * 2,
            (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2,
            tc, laser ? 0.2 : 0.16,
          );
        }
      }
    }
    for (const m of [this.core, this.halo]) {
      m.count = i;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    for (const m of [this.orbCore, this.orbMid, this.orbHalo, this.rings]) {
      m.count = o;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  clear(): void {
    this.tracked.clear();
    for (const m of [this.core, this.halo, this.orbCore, this.orbMid, this.orbHalo, this.rings]) m.count = 0;
  }
}

const FORWARD = new THREE.Vector3(0, 0, -1);

export class Flashes {
  readonly group = new THREE.Group();
  private lights: THREE.PointLight[] = [];
  private remaining: number[] = [];
  private cursor = 0;

  constructor() {
    for (let i = 0; i < MAX_FLASHES; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 90);
      this.lights.push(l);
      this.remaining.push(0);
      this.group.add(l);
    }
  }

  flash(p: V3, color: THREE.Color, intensity = 6, duration = 0.4): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_FLASHES;
    const l = this.lights[i];
    l.position.set(p[0], p[1], p[2]);
    l.color.copy(color);
    l.intensity = intensity;
    this.remaining[i] = duration;
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_FLASHES; i++) {
      if (this.remaining[i] > 0) {
        this.remaining[i] -= dt;
        this.lights[i].intensity *= Math.exp(-7 * dt);
        if (this.remaining[i] <= 0) this.lights[i].intensity = 0;
      }
    }
  }

  clear(): void {
    for (let i = 0; i < MAX_FLASHES; i++) {
      this.remaining[i] = 0;
      this.lights[i].intensity = 0;
    }
  }
}
