/**
 * ship.ts — procedural fighter: parametric hull, emissive accents in the
 * pilot's color, engine glow, thruster exhaust sprites. No loaded assets.
 */

import * as THREE from "three";
import { glowTexture } from "./world";

export interface ShipVisual {
  group: THREE.Group;
  /** inner rig: visual-only banking / pitch kick is applied here, not on the physics frame */
  model: THREE.Group;
  engineGlow: THREE.Sprite;
  engineLight: THREE.PointLight;
  setThrust(throttle: number, boosting: boolean): void;
}

/** deterministic color per player id */
export function playerColor(id: string): THREE.Color {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  const c = new THREE.Color();
  c.setHSL(((hash % 360) + 360) % 360 / 360, 0.92, 0.58); // vivid, so enemies pop against dark rock
  return c;
}

export function buildShip(color: THREE.Color, withLight: boolean): ShipVisual {
  const group = new THREE.Group();
  const model = new THREE.Group();
  group.add(model);

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3b2,
    roughness: 0.45,
    metalness: 0.75,
    flatShading: true,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x2c3240,
    roughness: 0.6,
    metalness: 0.6,
    flatShading: true,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 2.8,
    roughness: 0.4,
    metalness: 0.3,
  });

  // fuselage: stretched octahedron profile (nose -Z, engine +Z)
  const fuselage = new THREE.Mesh(fuselageGeometry(), hullMat);
  model.add(fuselage);

  // cockpit canopy
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), darkMat);
  canopy.scale.set(0.75, 0.55, 1.6);
  canopy.position.set(0, 0.42, -0.5);
  model.add(canopy);

  // wings
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeometry(), hullMat);
    wing.scale.x = side;
    wing.position.set(0, -0.1, 0.4);
    model.add(wing);

    // wing accent strip
    const strip = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.8), accentMat);
    strip.position.set(side * 1.9, 0.04, 0.55);
    model.add(strip);

    // wingtip light
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), accentMat);
    tip.position.set(side * 3.6, 0, 0.5);
    model.add(tip);
  }

  // vertical fin
  const fin = new THREE.Mesh(finGeometry(), darkMat);
  fin.position.set(0, 0.5, 1.3);
  model.add(fin);
  const finStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.85, 0.7), accentMat);
  finStrip.position.set(0, 0.9, 1.55);
  model.add(finStrip);

  // nose accent
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.1, 4), accentMat);
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 0, -3.2);
  model.add(nose);

  // engine block
  const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.9, 8), darkMat);
  engine.rotation.x = Math.PI / 2;
  engine.position.set(0, 0, 1.9);
  model.add(engine);

  // engine glow sprite
  const engineTex = glowTexture("rgba(170,215,255,0.85)", "rgba(60,120,255,0)");
  const engineGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: engineTex,
      color,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.95,
    }),
  );
  engineGlow.position.set(0, 0, 2.5);
  engineGlow.scale.set(2.2, 2.2, 1);
  model.add(engineGlow);

  // far-away beacon: a small glow with constant on-screen size so a distant enemy never vanishes
  // (not added to your own ship — you look at it from behind)
  if (!withLight) {
    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture("rgba(255,255,255,0.95)", "rgba(255,255,255,0)"),
        color,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.9,
        sizeAttenuation: false,
      }),
    );
    beacon.scale.set(0.045, 0.045, 1);
    model.add(beacon);
  }

  const engineLight = new THREE.PointLight(color, 0, 26);
  engineLight.position.set(0, 0, 2.8);
  if (withLight) model.add(engineLight);

  group.scale.setScalar(0.85);

  const baseIntensity = withLight ? 1.4 : 0;
  return {
    group,
    model,
    engineGlow,
    engineLight,
    setThrust(throttle: number, boosting: boolean) {
      const k = 0.45 + Math.abs(throttle) * 0.35 + (boosting ? 0.35 : 0);
      engineGlow.scale.set(2.2 * k, 2.2 * k, 1);
      engineLight.intensity = baseIntensity * k;
    },
  };
}

function fuselageGeometry(): THREE.BufferGeometry {
  // octahedron stretched into a hull: wide mid, pointed nose, tapered tail
  const geo = new THREE.OctahedronGeometry(1, 0);
  const pos = geo.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const t = (v.z + 1) / 2; // 0 nose → 1 tail
    const width = 0.55 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.15));
    const height = 0.45 + 0.35 * Math.sin(Math.PI * Math.min(1, t * 1.2));
    pos.setXYZ(i, v.x * width * 1.15, v.y * height, v.z * 2.6 - 0.25);
  }
  geo.computeVertexNormals();
  return geo;
}

function wingGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.9);
  shape.lineTo(3.4, 0.4);
  shape.lineTo(3.5, 0.9);
  shape.lineTo(0.2, 1.3);
  shape.lineTo(0, -0.9);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0.06, 0);
  return geo;
}

function finGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(0.9, 1.1);
  shape.lineTo(1.15, 1.05);
  shape.lineTo(0.75, 0);
  shape.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false });
  geo.rotateY(Math.PI / 2);
  geo.translate(-0.05, 0, 0);
  return geo;
}
