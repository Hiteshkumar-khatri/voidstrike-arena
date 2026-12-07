/**
 * dust.ts — world-anchored speed streaks around the camera. They stay still in the world
 * and stretch along the velocity, so you can *see* how fast the ship is moving.
 */
import * as THREE from "three";
import type { V3 } from "@contracts/math";

const N = 150;
const BOX = 90; // streaks live in a BOX-sized cube that wraps around the camera

export class SpeedDust {
  private base = new Float32Array(N * 3);
  private pos = new Float32Array(N * 6);
  private geo = new THREE.BufferGeometry();
  private mat = new THREE.LineBasicMaterial({
    color: 0xa8d4ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private lines: THREE.LineSegments;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < N * 3; i++) this.base[i] = (Math.random() - 0.5) * BOX * 4;
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.lines = new THREE.LineSegments(this.geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    scene.add(this.lines);
  }

  update(cam: THREE.Vector3, vel: V3, speed: number, boosting: boolean): void {
    const strength = Math.min(1, Math.max(0, (speed - 10) / 48));
    this.lines.visible = strength > 0.01;
    if (!this.lines.visible) return;
    this.mat.opacity = 0.18 + strength * 0.4 + (boosting ? 0.2 : 0);
    const len = 0.028 + (boosting ? 0.02 : 0);
    for (let i = 0; i < N; i++) {
      let rx = this.base[i * 3] - cam.x;
      let ry = this.base[i * 3 + 1] - cam.y;
      let rz = this.base[i * 3 + 2] - cam.z;
      rx -= BOX * Math.round(rx / BOX);
      ry -= BOX * Math.round(ry / BOX);
      rz -= BOX * Math.round(rz / BOX);
      const o = i * 6;
      this.pos[o] = cam.x + rx;
      this.pos[o + 1] = cam.y + ry;
      this.pos[o + 2] = cam.z + rz;
      this.pos[o + 3] = cam.x + rx - vel[0] * len;
      this.pos[o + 4] = cam.y + ry - vel[1] * len;
      this.pos[o + 5] = cam.z + rz - vel[2] * len;
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  hide(): void {
    this.lines.visible = false;
  }
}
