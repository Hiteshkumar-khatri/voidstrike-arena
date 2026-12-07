/**
 * world.ts — static arena visuals: starfield, nebula, sun, instanced asteroids
 * (from the shared deterministic field), arena boundary shell, and pickup meshes.
 */

import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { FieldSpec, Asteroid } from "@contracts/field";
import type { PickupSnap } from "@contracts/protocol";
import { makeRng } from "@contracts/field";

const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _spinAxis = new THREE.Vector3();
const _scale = new THREE.Vector3();

/** shared radial-glow texture for sprites */
export function glowTexture(inner: string, outer: string): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

export class World {
  readonly group = new THREE.Group();
  private asteroidMeshes: THREE.InstancedMesh[] = [];
  private asteroids: Asteroid[] = [];
  private boundary!: THREE.Mesh;
  private boundaryWarn = 0;
  private starField!: THREE.Points;
  private pickupMeshes = new Map<number, { mesh: THREE.Group; kind: string }>();

  constructor(readonly field: FieldSpec) {
    this.buildLights();
    this.buildSky();
    this.buildAsteroids();
    this.buildBoundary();
  }

  private buildLights(): void {
    const ambient = new THREE.AmbientLight(0x3a4668, 0.5);
    this.group.add(ambient);
    const sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
    sun.position.set(400, 250, 300);
    this.group.add(sun);
    const rim = new THREE.DirectionalLight(0x4d7cff, 0.45);
    rim.position.set(-350, -200, -400);
    this.group.add(rim);
  }

  private buildSky(): void {
    const rng = makeRng(0x9e3779b9 ^ 0x5f3759df);
    // star shell
    const N = 2600;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    const c = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      const R = 1500;
      pos[i * 3] = rr * Math.cos(phi) * R;
      pos[i * 3 + 1] = u * R;
      pos[i * 3 + 2] = rr * Math.sin(phi) * R;
      const warmth = rng();
      c.setHSL(warmth < 0.12 ? 0.08 : 0.58 + rng() * 0.1, rng() * 0.5, 0.55 + rng() * 0.45);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 2.6,
      vertexColors: true,
      sizeAttenuation: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.9,
    });
    this.starField = new THREE.Points(geo, mat);
    this.group.add(this.starField);

    // nebula sprites
    const nebCols = ["rgba(80,40,140,0.55)", "rgba(20,60,130,0.5)", "rgba(140,50,90,0.4)", "rgba(20,110,120,0.4)"];
    for (let i = 0; i < 4; i++) {
      const tex = glowTexture(nebCols[i], "rgba(0,0,0,0)");
      const mat2 = new THREE.SpriteMaterial({
        map: tex,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      });
      const spr = new THREE.Sprite(mat2);
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u);
      spr.position.set(rr * Math.cos(phi) * 1100, u * 1100, rr * Math.sin(phi) * 1100);
      const s = 700 + rng() * 700;
      spr.scale.set(s, s, 1);
      this.group.add(spr);
    }

    // sun glow
    const sunTex = glowTexture("rgba(255,235,200,1)", "rgba(255,150,50,0)");
    const sunSpr = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: sunTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    sunSpr.position.set(900, 560, 680);
    sunSpr.scale.set(340, 340, 1);
    this.group.add(sunSpr);
  }

  /** detailed, cratered rocks: one geometry per (shape variant, detail level), instanced per field */
  private buildAsteroids(): void {
    this.asteroids = this.field.asteroids;
    // big/medium rocks get a high-resolution mesh; tiny ones a cheaper one
    const groups = new Map<string, { variant: number; hi: boolean; list: Asteroid[]; tints: THREE.Color[] }>();
    const tintOf = (idx: number): THREE.Color => {
      const h = Math.imul(idx + 1, 2654435761) >>> 0;
      const pick = (h >>> 8) / 16777216;
      const jitter = 0.88 + (((h >>> 3) & 255) / 255) * 0.24;
      const base = pick < 0.36 ? 0x8f8b86 : pick < 0.62 ? 0x6d6a67 : pick < 0.76 ? 0x80766d : pick < 0.92 ? 0x585a5e : 0x9c9892;
      return new THREE.Color(base).multiplyScalar(jitter * 0.82);
    };
    this.asteroids.forEach((a, idx) => {
      const hi = a.r >= 8;
      const key = `${a.variant}:${hi ? "hi" : "lo"}`;
      let g = groups.get(key);
      if (!g) {
        g = { variant: a.variant, hi, list: [], tints: [] };
        groups.set(key, g);
      }
      g.list.push(a);
      g.tints.push(tintOf(idx));
    });

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      flatShading: false,
    });
    const m = new THREE.Matrix4();

    for (const g of groups.values()) {
      const geo = rockGeometry(g.variant, g.hi ? 14 : 5);
      const mesh = new THREE.InstancedMesh(geo, mat, g.list.length);
      g.list.forEach((a, i) => {
        m.makeScale(a.r * a.s, a.r * a.s, a.r * a.s);
        m.setPosition(a.x, a.y, a.z);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, g.tints[i]);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.userData.list = g.list;
      this.asteroidMeshes.push(mesh);
      this.group.add(mesh);
    }
  }

  private buildBoundary(): void {
    const geo = new THREE.SphereGeometry(this.field.bound, 48, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x2a4a8a,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this.boundary = new THREE.Mesh(geo, mat);
    this.group.add(this.boundary);
  }

  /** slow asteroid spin + starfield parallax; dt in seconds */
  update(dt: number, camPos: THREE.Vector3, playerDistFromCenter: number): void {
    for (const mesh of this.asteroidMeshes) {
      const list = mesh.userData.list as Asteroid[];
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        _spinAxis.set(a.rx, a.ry, a.rz);
        _quat.setFromAxisAngle(_spinAxis, performance.now() * 0.0001 * a.spin * 10);
        const s = a.r * a.s;
        _mat.makeRotationFromQuaternion(_quat);
        _mat.scale(_scale.set(s, s, s));
        _mat.setPosition(a.x, a.y, a.z);
        mesh.setMatrixAt(i, _mat);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    // keep stars centered on the camera (infinite-sky illusion)
    this.starField.position.copy(camPos);

    // boundary glows as you approach the edge
    const frac = playerDistFromCenter / this.field.bound;
    const warn = frac > 0.8 ? (frac - 0.8) / 0.2 : 0;
    if (Math.abs(warn - this.boundaryWarn) > 0.02) {
      this.boundaryWarn = warn;
      const mat = this.boundary.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.14 + warn * 0.4;
      mat.color.setHSL(0.62 - warn * 0.62, 0.7, 0.35 + warn * 0.25);
    }
    this.boundary.rotation.y += dt * 0.01;
  }

  /** latest pickup states (for the radar) */
  pickupList(): Array<{ pos: [number, number, number]; kind: string }> {
    const out: Array<{ pos: [number, number, number]; kind: string }> = [];
    for (const { mesh, kind } of this.pickupMeshes.values()) {
      out.push({ pos: [mesh.position.x, mesh.position.y, mesh.position.z], kind });
    }
    return out;
  }

  /** reconcile pickup meshes with the authoritative snapshot list */
  syncPickups(snaps: PickupSnap[]): void {
    const seen = new Set<number>();
    for (const s of snaps) {
      seen.add(s.id);
      let entry = this.pickupMeshes.get(s.id);
      if (!entry) {
        entry = { mesh: makePickupMesh(s.kind), kind: s.kind };
        this.pickupMeshes.set(s.id, entry);
        this.group.add(entry.mesh);
      }
      entry.mesh.position.set(s.pos[0], s.pos[1], s.pos[2]);
      entry.mesh.userData.baseY = s.pos[1];
      entry.mesh.visible = true;
    }
    for (const [id, entry] of this.pickupMeshes) {
      if (!seen.has(id)) {
        this.group.remove(entry.mesh);
        this.pickupMeshes.delete(id);
      }
    }
  }

  /** idle animation for pickups */
  animatePickups(t: number): void {
    for (const { mesh } of this.pickupMeshes.values()) {
      mesh.rotation.y = t * 1.4;
      mesh.position.y = (mesh.userData.baseY ?? mesh.position.y) + Math.sin(t * 2 + mesh.id) * 0.8;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of mats) {
          for (const val of Object.values(mat)) {
            if (val instanceof THREE.Texture) val.dispose();
          }
          mat.dispose();
        }
      }
    });
  }
}

/** seeded 3D value noise in [-1, 1] */
function makeNoise3(seed: number): (x: number, y: number, z: number) => number {
  const rng = makeRng(seed);
  const perm = new Uint8Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) vals[i] = rng() * 2 - 1;
  const lat = (ix: number, iy: number, iz: number) => vals[perm[(perm[(perm[ix & 255] + iy) & 255] + iz) & 255]];
  const fade = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return (x, y, z) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const z0 = Math.floor(z);
    const fx = fade(x - x0);
    const fy = fade(y - y0);
    const fz = fade(z - z0);
    return lerp(
      lerp(lerp(lat(x0, y0, z0), lat(x0 + 1, y0, z0), fx), lerp(lat(x0, y0 + 1, z0), lat(x0 + 1, y0 + 1, z0), fx), fy),
      lerp(lerp(lat(x0, y0, z0 + 1), lat(x0 + 1, y0, z0 + 1), fx), lerp(lat(x0, y0 + 1, z0 + 1), lat(x0 + 1, y0 + 1, z0 + 1), fx), fy),
      fz,
    );
  };
}

const smooth01 = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * A realistic-ish rock: an irregular potato (stretched axes + low-frequency lumps),
 * layered rough noise, impact craters with raised rims, smooth shading, and baked
 * vertex colours (darker crater floors / low spots, lighter high ground, mottling).
 * Average radius ≈ 1 so it matches the collision sphere.
 */
function rockGeometry(variant: number, detail: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute("normal");
  geo.deleteAttribute("uv");
  geo = mergeVertices(geo, 1e-4); // indexed → smooth normals

  const rng = makeRng(variant * 7919 + 13);
  const noise = makeNoise3(variant * 104729 + 7);
  const fbm = (x: number, y: number, z: number, oct: number) => {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let f = 1;
    for (let o = 0; o < oct; o++) {
      sum += amp * noise(x * f + o * 17.3, y * f - o * 9.1, z * f + o * 4.7);
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  };

  // overall stretch: elongated / flattened bodies
  const ax = 0.78 + rng() * 0.4;
  const ay = 0.7 + rng() * 0.4;
  const az = 0.8 + rng() * 0.4;
  const off = rng() * 50;

  // fracture planes: slice flat-ish faces off the body (angular, like a broken boulder)
  const cuts: Array<{ d: THREE.Vector3; off: number }> = [];
  const nCuts = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < nCuts; i++) {
    cuts.push({ d: new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize(), off: 0.8 + rng() * 0.14 });
  }

  // impact craters (direction, angular radius, depth)
  const craters: Array<{ d: THREE.Vector3; rho: number; depth: number }> = [];
  const nCraters = 9 + Math.floor(rng() * 7);
  for (let i = 0; i < nCraters; i++) {
    const rho = 0.1 + Math.pow(rng(), 1.8) * 0.4;
    craters.push({
      d: new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize(),
      rho,
      depth: 0.4 * rho + 0.03,
    });
  }

  // many small craters on the detailed (large) rocks
  if (detail > 8) {
    for (let i = 0; i < 26; i++) {
      const rho = 0.04 + rng() * 0.07;
      craters.push({
        d: new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize(),
        rho,
        depth: 0.4 * rho + 0.01,
      });
    }
  }

  const pos = geo.getAttribute("position");
  const n = new THREE.Vector3();
  const count = pos.count;
  const radius = new Float32Array(count);
  const crat = new Float32Array(count); // crater influence 0..1 (for colour)
  const verts = new Float32Array(count * 3);
  let sumLen = 0;
  let maxLen = 0;

  for (let i = 0; i < count; i++) {
    n.fromBufferAttribute(pos, i).normalize();
    const lumps = fbm(n.x * 1.2 + off, n.y * 1.2 + off, n.z * 1.2 + off, 3) * 0.24;
    const rough = fbm(n.x * 3.5 + off, n.y * 3.5, n.z * 3.5 - off, 4) * 0.07;
    const fine = detail > 8 ? fbm(n.x * 11, n.y * 11 + off, n.z * 11, 3) * 0.022 : 0;
    const ridge = (1 - Math.abs(fbm(n.x * 2.2 - off, n.y * 2.2, n.z * 2.2 + off, 3))) * 0.06;
    let r = 1 + lumps + rough + fine + ridge;
    // soft-min against each fracture plane
    for (const c of cuts) {
      const dp = n.dot(c.d);
      if (dp > 0.05) {
        const lim = c.off / dp;
        const k = 0.1;
        const hh = Math.min(1, Math.max(0, 0.5 + (0.5 * (r - lim)) / k));
        r = r + (lim - r) * hh - k * hh * (1 - hh);
        r = Math.min(r, lim + 0.02);
      }
    }
    let cInf = 0;
    for (const c of craters) {
      const ang = Math.acos(Math.min(1, Math.max(-1, n.dot(c.d))));
      const t = ang / c.rho;
      if (t < 1) {
        const k = 1 - t * t;
        r -= c.depth * k * k;
        cInf = Math.max(cInf, k);
      } else if (t < 1.5) {
        const q = (t - 1.1) / 0.16;
        r += c.depth * 0.3 * Math.exp(-q * q);
      }
    }
    radius[i] = r;
    crat[i] = cInf;
    const vx = n.x * ax * r;
    const vy = n.y * ay * r;
    const vz = n.z * az * r;
    verts[i * 3] = vx;
    verts[i * 3 + 1] = vy;
    verts[i * 3 + 2] = vz;
    const len = Math.hypot(vx, vy, vz);
    sumLen += len;
    maxLen = Math.max(maxLen, len);
  }

  // fit to the collision sphere: mean radius ~0.97, nothing sticking out past ~1.1
  const fit = Math.min(0.97 / (sumLen / count), 1.1 / maxLen);
  for (let i = 0; i < verts.length; i++) verts[i] *= fit;

  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos.setXYZ(i, verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
    n.set(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]).normalize();
    // height: high ground is lighter (dust slides off), low spots darker
    const h = smooth01((radius[i] - 0.82) / 0.4);
    const mottle = fbm(n.x * 6 + 31, n.y * 6 - 17, n.z * 6 + off, 3); // -1..1 patchy albedo
    const speck = detail > 8 ? noise(n.x * 40, n.y * 40, n.z * 40) * 0.05 : 0;
    let shade = 0.62 + 0.38 * h + mottle * 0.13 + speck;
    shade *= 1 - crat[i] * 0.38; // crater floors are darker
    shade = Math.min(1.15, Math.max(0.25, shade));
    const warm = mottle * 0.05;
    colors[i * 3] = shade * (1 + warm);
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade * (1 - warm);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function makePickupMesh(kind: string): THREE.Group {
  const colors: Record<string, number> = {
    repair: 0x51ff7e,
    shield: 0x4db2ff,
    overcharge: 0xffa53d,
  };
  const color = colors[kind] ?? 0xffffff;
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(2.2, 0),
    new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.4,
      flatShading: true,
    }),
  );
  g.add(core);
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture("rgba(255,255,255,0.8)", "rgba(255,255,255,0)"),
      color,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.55,
    }),
  );
  halo.scale.set(12, 12, 1);
  g.add(halo);
  return g;
}
