/**
 * boot.ts — Voidstrike Arena client orchestrator.
 *
 * Owns renderer/scene/camera/loop and all in-match systems. React (src/pages)
 * owns menu/lobby/results chrome and talks to this module through `gameBus`
 * events + the exported action functions.
 *
 * Contract with the shell: startGame(canvas) / stopGame().
 */

import * as THREE from "three";
import { generateField } from "@contracts/field";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { GameAudio } from "./audio";
import { HUD, type MarkerInfo, type ScoreRow } from "./hud";
import { settings, SENS_MAX, SENS_MIN } from "./settings";
import { SpeedDust } from "./dust";
import { computeAssist, type AssistEnemy } from "./aimassist";
import { World } from "./world";
import { buildShip, playerColor, type ShipVisual } from "./ship";
import { Particles, BoltRenderer, Flashes } from "./effects";
import { NetClient, Predictor, RemoteShip } from "./net";
import { clamp, quat, v3, type Quat } from "@contracts/math";
import { PHYS, quatAngle } from "@contracts/physics";
import { WEAPONS, DEFAULT_WEAPON, isWeaponId, type WeaponId } from "@contracts/weapons";
import { storage } from "./storage";
import type { Difficulty, PickupSnap, PlayerInfo, RoomInfo, ServerMsg, ShipSnap } from "@contracts/protocol";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { CreateTRPCReact } from "@trpc/react-query";
import superjson from "superjson";
import { trpc } from "@/providers/trpc";

// ── UI bridge ──────────────────────────────────────────────────────
export type Screen = "menu" | "lobby" | "game";
export type UiEvent =
  | { type: "screen"; screen: Screen }
  | { type: "room"; room: RoomInfo; playerId: string }
  | { type: "error"; message: string }
  | { type: "ended"; results: PlayerInfo[]; winner: string; reason: string; youWon: boolean; code: string }
  | { type: "countdown"; secondsLeft: number };

type Listener = (e: UiEvent) => void;
const listeners = new Set<Listener>();
export const gameBus = {
  on(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  emit(e: UiEvent): void {
    for (const fn of listeners) fn(e);
  },
};

// leaderboard writes use the vanilla client (game code is outside React)
type AppRouter = typeof trpc extends CreateTRPCReact<infer R, any> ? R : never;
const backend = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch: (input, init) => globalThis.fetch(input, { ...(init ?? {}), credentials: "include" }),
    }),
  ],
});

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    /** dev builds only: lets tests poke the running game */
    __game?: unknown;
    __settings?: typeof settings;
  }
}

interface ShipEntry {
  id: string;
  name: string;
  visual: ShipVisual;
  remote: RemoteShip;
  color: THREE.Color;
  isBot: boolean;
  /** smoothed visual bank angle (rad) */
  bank: number;
}

// chase camera: pulled well back so the whole ship + the fight stay readable
const CAMERA_OFFSET = new THREE.Vector3(0, 3.1, 11.5);
const CAM_PITCH_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.05); // converge aim ~60m out
const FOV_BASE = 66;
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

class Game {
  renderer!: THREE.WebGLRenderer;
  scene!: THREE.Scene;
  camera!: THREE.PerspectiveCamera;
  loop!: GameLoop;
  input!: Input;
  audio = new GameAudio();
  hud!: HUD;
  net = new NetClient();
  predictor = new Predictor();

  world: World | null = null;
  particles = new Particles();
  dust!: SpeedDust;
  boltsFx = new BoltRenderer();
  /** weapon chosen for the next life (persisted) */
  selectedWeapon: WeaponId = (() => {
    const w = storage.get<string>("weapon", DEFAULT_WEAPON);
    return isWeaponId(w) ? w : DEFAULT_WEAPON;
  })();
  /** weapon in use this life (matches the server) */
  activeWeapon: WeaponId = this.selectedWeapon;
  flashes = new Flashes();

  ships = new Map<string, ShipEntry>();
  ownId = "";
  ownName = "";
  room: RoomInfo | null = null;
  screen: Screen = "menu";
  phase: RoomInfo["phase"] | "menu" = "menu";
  endedData: Extract<UiEvent, { type: "ended" }> | null = null;
  recorded = false;

  ownQuat: Quat = quat.identity();
  cameraShake = 0;
  fov = FOV_BASE;
  camSnap = true;
  fireWasHeld = 0;
  lastCountdownShown = -1;
  wentLive = false;
  lastRadarAt = 0;
  disconnected = false;
  private removeListeners: Array<() => void> = [];

  constructor(private canvas: HTMLCanvasElement, private overlayRoot: HTMLElement) {}

  // ── lifecycle ───────────────────────────────────────────────────
  start(): void {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, preserveDrawingBuffer: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070f);
    this.scene.fog = new THREE.FogExp2(0x05070f, 0.0011);

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 4000);
    this.camera.position.set(0, 30, 320);

    this.hud = new HUD(this.overlayRoot.querySelector("#hud-root") as HTMLElement);
    this.hud.onPickWeapon = (id) => this.chooseWeapon(id);
    this.boltsFx.onSpawn = (pos, w) => {
      this.particles.muzzle(pos, w);
      if (w === 2) this.flashes.flash(pos, new THREE.Color(0x5dff9a), 4, 0.25);
    };
    this.hud.setVisible(false);
    this.input = new Input(this.canvas);

    this.scene.add(this.particles.points);
    this.dust = new SpeedDust(this.scene);
    this.scene.add(this.boltsFx.group);
    this.scene.add(this.flashes.group);

    const onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    };
    window.addEventListener("resize", onResize);
    this.removeListeners.push(() => window.removeEventListener("resize", onResize));

    const onCanvasClick = () => {
      if (this.phase === "live") this.input.lock();
    };
    this.canvas.addEventListener("click", onCanvasClick);
    this.removeListeners.push(() => this.canvas.removeEventListener("click", onCanvasClick));

    this.wireNet();
    this.loop = new GameLoop({ update: (dt) => this.update(dt), render: () => this.render() });
    this.loop.start();

    // menu backdrop: slow orbit around a demo field until a room loads
    this.buildWorld(generateMenuSeed());
    this.setScreen("menu");
    window.__GAME_READY__ = true;
    if (import.meta.env.DEV) {
      window.__game = this;
      window.__settings = settings;
    }
    window.__gameProbe = () => ({
      x: this.predictor.body.pos[0],
      y: this.predictor.body.pos[1],
      z: this.predictor.body.pos[2],
    });
  }

  private generateFieldSeed = 0;
  private buildWorld(seed: number): void {
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
    }
    this.generateFieldSeed = seed;
    this.world = new World(generateField(seed));
    this.predictor.setField(this.world.field);
    this.scene.add(this.world.group);
    this.boltsFx.clear();
    this.flashes.clear();
    for (const [, e] of this.ships) this.scene.remove(e.visual.group);
    this.ships.clear();
  }

  stop(): void {
    this.loop?.stop();
    this.net.dispose();
    this.input?.dispose();
    this.audio.dispose();
    this.hud?.dispose();
    for (const off of this.removeListeners) off();
    this.world?.dispose();
    this.renderer?.dispose();
    window.__GAME_READY__ = false;
    delete window.__gameProbe;
  }

  // ── net wiring ──────────────────────────────────────────────────
  private wireNet(): void {
    this.net.onWelcome = (id) => {
      this.ownId = id;
      this.net.send({ t: "weapon", weapon: this.selectedWeapon });
    };
    this.net.onRoom = (msg) => {
      if (msg.t === "room") this.onRoomInfo(msg.room);
    };
    this.net.onSnap = (msg) => {
      if (msg.t === "snap") this.onSnap(msg);
    };
    this.net.onEvent = (msg) => {
      if (msg.t === "event") this.onEvent(msg);
    };
    this.net.onEnded = (msg) => {
      if (msg.t === "ended") this.onEnded(msg.results, msg.winner, msg.reason);
    };
    this.net.onErrorMsg = (message) => {
      gameBus.emit({ type: "error", message });
      gameBus.emit({ type: "screen", screen: "menu" });
      this.phase = "menu";
    };
    this.net.onClose = () => {
      if (!this.disconnected && this.phase !== "menu") {
        gameBus.emit({ type: "error", message: "Connection to the game server was lost." });
      }
      this.phase = "menu";
      gameBus.emit({ type: "screen", screen: "menu" });
    };
  }

  private onRoomInfo(room: RoomInfo): void {
    const prevPhase = this.phase;
    this.room = room;
    this.phase = room.phase;

    if (room.seed !== this.generateFieldSeed) this.buildWorld(room.seed);

    // ensure ship entries exist for every player
    for (const p of room.players) this.ensureShip(p);
    for (const [id, e] of this.ships) {
      if (!room.players.some((p) => p.id === id)) {
        this.scene.remove(e.visual.group);
        this.ships.delete(id);
      }
    }

    gameBus.emit({ type: "room", room, playerId: this.ownId });

    if (room.phase === "countdown" && prevPhase !== "countdown") {
      this.setScreen("game");
      this.hud.setVisible(true);
      this.audio.startMusic();
      this.recorded = false;
      this.wentLive = false;
      this.lastCountdownShown = -1;
    }
    if (room.phase === "lobby" && this.screen !== "lobby") {
      // room just created / joined from the menu, or rematch / someone left → lobby screen (shows the room code)
      this.input.unlock();
      this.setScreen("lobby");
      this.hud.setVisible(false);
      this.audio.stopMusic();
    }
  }

  private onSnap(msg: Extract<ServerMsg, { t: "snap" }>): void {
    const now = Date.now();
    for (const s of msg.ships) {
      const e = this.ships.get(s.id);
      if (e) e.remote.push(s, now);
      if (s.id === this.ownId) this.predictor.reconcile(s);
    }
    if (this.world) this.world.syncPickups(msg.pickups as PickupSnap[]);
    const gone = this.boltsFx.sync(msg.bolts, now);
    for (const g of gone) {
      this.particles.impactWeapon(g.pos, g.w);
      if (g.w === 2) this.flashes.flash(g.pos, new THREE.Color(0x5dff9a), 5, 0.35);
    }
  }

  private onEvent(msg: Extract<ServerMsg, { t: "event" }>): void {
    switch (msg.kind) {
      case "kill": {
        // keep local scores fresh for the HUD between room refreshes
        if (this.room) {
          const v = this.room.players.find((p) => p.id === msg.victim);
          if (v) v.deaths++;
          if (msg.killer) {
            const k = this.room.players.find((p) => p.id === msg.killer);
            if (k) k.kills++;
          }
        }
        const victim = this.ships.get(msg.victim);
        const pos = victim?.remote.pos ?? [0, 0, 0];
        const color = victim?.color ?? new THREE.Color(0xffffff);
        this.particles.explosion(pos, color, 1.4);
        this.flashes.flash(pos, color, 8, 0.5);
        this.audio.sfx("explosion");
        if (pos && this.predictor.body) {
          const d = v3.dist(pos, this.predictor.body.pos);
          if (d < 60) this.cameraShake = Math.max(this.cameraShake, 0.7 * (1 - d / 60));
        }
        const vName = this.nameOf(msg.victim);
        this.hud.killfeed(msg.killer ? this.nameOf(msg.killer) : "", vName);
        break;
      }
      case "hit": {
        if (msg.victim === this.ownId) {
          this.hud.damageFlash(Math.min(0.75, 0.3 + msg.amount / 40));
          this.audio.sfx(msg.shield ? "shieldHit" : "hit");
          this.cameraShake = Math.max(this.cameraShake, 0.35);
        } else {
          const victim = this.ships.get(msg.victim);
          if (victim) {
            this.particles.impact(victim.remote.pos, msg.shield ? new THREE.Color(0x66aaff) : new THREE.Color(0xffaa66));
          }
          if (msg.by === this.ownId) {
            this.hud.hitMarker();
            this.audio.sfx("hit");
          }
        }
        break;
      }
      case "pickup": {
        if (msg.player === this.ownId) {
          this.audio.sfx("pickup");
          this.hud.message(
            msg.kind2 === "repair" ? "+ HULL RESTORED" : msg.kind2 === "shield" ? "+ SHIELD RESTORED" : "⚡ OVERCHARGE",
            "pickup",
            1200,
          );
        }
        break;
      }
      case "spawn": {
        const e = this.ships.get(msg.player);
        if (e) this.particles.explosion(e.remote.pos, e.color, 0.5);
        if (msg.player === this.ownId) this.audio.sfx("spawn");
        break;
      }
    }
  }

  private onEnded(results: PlayerInfo[], winner: string, reason: string): void {
    this.input.unlock();
    const me = results.find((p) => p.id === this.ownId);
    const youWon = winner === this.ownId;
    this.endedData = { type: "ended", results, winner, reason, youWon, code: this.room?.code ?? "" };
    gameBus.emit(this.endedData);
    this.audio.sfx(youWon ? "win" : "lose");
    this.audio.setBoost(false);

    // persist career stats (best-effort)
    if (me && !me.isBot && !this.recorded) {
      this.recorded = true;
      void backend.leaderboard.record
        .mutate({ name: me.name, kills: me.kills, deaths: me.deaths, won: youWon })
        .catch(() => {
          /* leaderboard is best-effort */
        });
    }
  }

  private ensureShip(p: PlayerInfo): ShipEntry {
    let e = this.ships.get(p.id);
    if (!e) {
      const color = p.id === this.ownId ? new THREE.Color(0x8df0c1) : playerColor(p.id);
      const visual = buildShip(color, p.id === this.ownId);
      this.scene.add(visual.group);
      e = { id: p.id, name: p.name, visual, remote: new RemoteShip(), color, isBot: p.isBot, bank: 0 };
      this.ships.set(p.id, e);
    }
    return e;
  }

  private nameOf(id: string): string {
    return this.ships.get(id)?.name ?? this.room?.players.find((p) => p.id === id)?.name ?? "???";
  }

  private setScreen(s: Screen): void {
    this.screen = s;
    gameBus.emit({ type: "screen", screen: s });
  }

  // ── UI actions ──────────────────────────────────────────────────
  async connectAnd(action: { t: "create"; name: string; solo?: boolean; difficulty?: Difficulty } | { t: "join"; code: string; name: string }): Promise<void> {
    this.ownName = "name" in action ? action.name : "";
    this.disconnected = false;
    if (!this.net.connected) {
      try {
        await this.net.connect();
      } catch {
        gameBus.emit({ type: "error", message: "Could not reach the game server. Is the site running?" });
        return;
      }
    }
    if (action.t === "create") this.net.send({ t: "create", name: action.name, solo: action.solo, difficulty: action.difficulty });
    else this.net.send({ t: "join", code: action.code.toUpperCase(), name: action.name });
  }

  /** weapons can only be changed at match start or while waiting to respawn */
  private canPickWeapon(): boolean {
    return this.phase === "countdown" || (this.phase === "live" && !this.predictor.body.alive);
  }

  chooseWeapon(id: WeaponId): void {
    if (!this.canPickWeapon() || id === this.selectedWeapon) return;
    this.selectedWeapon = id;
    storage.set("weapon", id);
    this.net.send({ t: "weapon", weapon: id });
    this.audio.sfx("ui");
  }

  leaveToMenu(): void {
    this.net.send({ t: "leave" });
    this.input.unlock();
    this.hud.setVisible(false);
    this.phase = "menu";
    this.setScreen("menu");
    this.audio.stopMusic();
  }

  // ── simulation ──────────────────────────────────────────────────
  private update(dt: number): void {
    // global keys
    if (this.input.takeAction("KeyM")) this.audio.toggleMute();
    if (this.input.takeAction("KeyH")) this.hud.toggleControls();
    this.handleSettingsKeys();
    // weapon keys 1/2/3 (always drain the key so a press while alive doesn't fire later)
    const keys: Array<[string, string, WeaponId]> = [
      ["Digit1", "Numpad1", "laser"],
      ["Digit2", "Numpad2", "cannon"],
      ["Digit3", "Numpad3", "plasma"],
    ];
    for (const [k, k2, w] of keys) {
      const hit = this.input.takeAction(k) || this.input.takeAction(k2);
      if (hit) this.chooseWeapon(w);
    }
    // the weapon in use follows the server: new pick applies whenever you can't be firing
    if (this.phase !== "live" || !this.predictor.body.alive) this.activeWeapon = this.selectedWeapon;
    if (this.phase !== "live") {
      this.setFov(70);
      this.camSnap = true;
      this.dust.hide();
      this.input.assistScale = 1;
    }

    this.input.wantLock = this.phase === "live";
    if (this.phase === "live") {
      if (!this.wentLive) {
        this.wentLive = true;
        this.hud.message("FIGHT", "fight", 1100);
        this.audio.sfx("go");
      }
      this.hud.setLockHint(!this.input.pointerLocked);
      this.updateLive(dt);
    } else if (this.phase === "countdown") {
      const left = this.room ? Math.ceil((this.room.phaseEndsAt - Date.now()) / 1000) : 0;
      if (left !== this.lastCountdownShown && left >= 1 && left <= 3) {
        this.lastCountdownShown = left;
        this.hud.message(String(left), "count", 850);
        this.audio.sfx("countdown");
      }
      // gentle drift so the field stays alive behind the numbers
      this.world?.update(dt, this.camera.position, 0);
      this.world?.animatePickups(performance.now() * 0.001);
    } else if (this.phase === "menu") {
      // idle menu camera slowly orbits the field
      const t = performance.now() * 0.00004;
      const R = 300;
      this.camera.position.set(Math.cos(t) * R, 90 + Math.sin(t * 0.7) * 40, Math.sin(t) * R);
      this.camera.lookAt(0, 0, 0);
      this.world?.update(dt, this.camera.position, 0);
      this.world?.animatePickups(performance.now() * 0.001);
    }
    this.particles.update(dt);
    this.flashes.update(dt);
  }

  private setFov(f: number): void {
    if (Math.abs(this.camera.fov - f) > 0.01) {
      this.camera.fov = f;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateLive(dt: number): void {
    const body = this.predictor.body;

    // server teleported us (spawn / respawn): re-sync aim to the real ship orientation
    if (this.predictor.needsAimSync) {
      this.ownQuat = [body.q[0], body.q[1], body.q[2], body.q[3]];
      this.predictor.needsAimSync = false;
      this.camSnap = true;
    }

    // ── aim: mouse deltas move a target orientation; the ship chases it at a bounded
    //    angular rate (enforced identically by the server), so handling has weight.
    const d = this.input.takeDeltas();
    _q1.set(this.ownQuat[0], this.ownQuat[1], this.ownQuat[2], this.ownQuat[3]);
    _q2.setFromAxisAngle(Y_AXIS, d.yaw);
    _q1.multiply(_q2);
    _q2.setFromAxisAngle(X_AXIS, d.pitch);
    _q1.multiply(_q2);
    const roll = this.input.frame(dt);
    _q2.setFromAxisAngle(Z_AXIS, -roll);
    _q1.multiply(_q2);
    _q1.normalize();
    let target: Quat = [_q1.x, _q1.y, _q1.z, _q1.w];
    const leadAngle = quatAngle(body.q, target);
    if (leadAngle > PHYS.MAX_TARGET_LEAD) target = quat.slerp(body.q, target, PHYS.MAX_TARGET_LEAD / leadAngle);
    this.ownQuat = this.aimAssist(target, dt);

    // ── send input + predict locally at the fixed 60Hz step
    const alive = body.alive;
    const t3: [number, number, number] = alive ? [this.input.t[0], this.input.t[1], this.input.t[2]] : [0, 0, 0];
    const input = this.net.sendInput(t3, this.ownQuat, this.input.boost && alive, this.input.fire && alive);
    this.predictor.step(input, dt);
    this.predictor.decayError(dt);
    const ownPos = this.predictor.renderPos();
    const boosting = this.predictor.boosting;

    // asteroid scrape: instant local feedback (server applies the actual damage)
    if (this.predictor.lastImpact > 3) {
      this.cameraShake = Math.max(this.cameraShake, Math.min(0.9, this.predictor.lastImpact * 0.025));
      if (this.predictor.lastImpact > 6) this.particles.impact(ownPos, new THREE.Color(0xffc890));
    }

    // audio: boost loop + own laser cadence
    this.audio.setBoost(boosting);
    this.fireWasHeld -= dt;
    if (this.input.fire && alive && this.fireWasHeld <= 0) {
      const charged = this.predictor.overchargeUntil > Date.now();
      const wd = WEAPONS[this.activeWeapon];
      this.audio.sfx(charged && this.activeWeapon === "laser" ? "laserHeavy" : this.activeWeapon);
      this.fireWasHeld = charged ? wd.interval / PHYS.OVERCHARGE_RATE_MULT : wd.interval;
    }

    // ── ships: transforms, banking, engines
    const yawRate = dt > 0 ? d.yaw / dt : 0;
    for (const [id, e] of this.ships) {
      e.remote.sample(e.remote.interpTime);
      const isOwn = id === this.ownId;
      const pos = isOwn ? ownPos : e.remote.pos;
      const q = isOwn ? body.q : e.remote.q;
      const vel = isOwn ? body.vel : e.remote.vel;
      const shipAlive = isOwn ? alive : e.remote.alive;
      e.visual.group.position.set(pos[0], pos[1], pos[2]);
      e.visual.group.quaternion.set(q[0], q[1], q[2], q[3]);
      e.visual.group.visible = shipAlive;

      // visual bank from sideways slip (+ turn rate for the own ship) — physics frame untouched
      const lv = quat.rotate(quat.conj(q), vel);
      const bankTarget = clamp(-lv[0] * 0.012 + (isOwn ? yawRate * 0.05 : 0), -0.55, 0.55);
      e.bank += (bankTarget - e.bank) * (1 - Math.exp(-8 * dt));
      e.visual.model.rotation.z = e.bank;

      const speed = v3.len(vel);
      const shipBoosting = isOwn ? boosting : e.remote.boosting;
      const throttle = isOwn ? Math.abs(this.input.t[2]) : clamp(speed / 50, 0, 1);
      e.visual.setThrust(shipAlive ? Math.max(throttle, 0.2) : 0, shipBoosting);

      // exhaust: only while actually thrusting (own) / moving (remote); nearby ships only
      const emitting = isOwn ? throttle > 0 || boosting : speed > 10;
      if (shipAlive && emitting && (isOwn || v3.distSq(pos, ownPos) < 450 * 450)) {
        const fwd = quat.rotate(q, [0, 0, -1]);
        _v1.set(pos[0] - fwd[0] * 2.2, pos[1] - fwd[1] * 2.2, pos[2] - fwd[2] * 2.2);
        this.particles.thruster([_v1.x, _v1.y, _v1.z], [-fwd[0], -fwd[1], -fwd[2]], e.color, shipBoosting);
      }
    }

    // ── chase camera: positional spring + exact ship orientation (aim stays truthful)
    const speedOwn = v3.len(body.vel);
    const speedFrac = clamp(speedOwn / PHYS.BOOST_SPEED, 0, 1);
    _q1.set(body.q[0], body.q[1], body.q[2], body.q[3]);
    _v3.copy(CAMERA_OFFSET).applyQuaternion(_q1);
    _v2.set(ownPos[0], ownPos[1], ownPos[2]).add(_v3);
    if (this.camSnap) {
      this.camera.position.copy(_v2);
      this.camSnap = false;
    } else {
      this.camera.position.lerp(_v2, 1 - Math.exp(-18 * dt));
    }
    if (this.cameraShake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.z += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= Math.exp(-5 * dt);
    }
    this.camera.quaternion.copy(_q1).multiply(CAM_PITCH_DOWN);
    this.dust.update(this.camera.position, body.vel, speedOwn, boosting);
    this.fov += (FOV_BASE + speedFrac * 9 + (boosting ? 6 : 0) - this.fov) * (1 - Math.exp(-6 * dt));
    this.setFov(this.fov);

    // world visuals
    const distCenter = v3.len(body.pos);
    this.world?.update(dt, this.camera.position, distCenter);
    this.world?.animatePickups(performance.now() * 0.001);

    this.updateMarkers();

    // HUD at ~30Hz (cheap DOM writes)
    const now = performance.now();
    if (now - this.lastRadarAt > 33) {
      this.lastRadarAt = now;
      this.updateHud(distCenter);
    }
  }

  /** [ ] sensitivity, I invert Y, K aim-assist level — usable mid-fight with the mouse locked */
  private handleSettingsKeys(): void {
    const cur = settings.get();
    if (this.phase !== "live" || !this.input.pointerLocked) {
      // drain stale key presses so they don't fire when the match starts
      for (const c of ["BracketLeft", "BracketRight", "Minus", "Equal", "KeyI", "KeyK"]) this.input.takeAction(c);
      return;
    }
    if (this.input.takeAction("BracketLeft") || this.input.takeAction("Minus")) {
      const v = Math.max(SENS_MIN, Math.round((cur.sens - 0.1) * 100) / 100);
      settings.set({ sens: v });
      this.hud.toast(`SENSITIVITY ${v.toFixed(1)}×`);
    }
    if (this.input.takeAction("BracketRight") || this.input.takeAction("Equal")) {
      const v = Math.min(SENS_MAX, Math.round((cur.sens + 0.1) * 100) / 100);
      settings.set({ sens: v });
      this.hud.toast(`SENSITIVITY ${v.toFixed(1)}×`);
    }
    if (this.input.takeAction("KeyI")) {
      settings.set({ invertY: !cur.invertY });
      this.hud.toast(`INVERT Y ${!cur.invertY ? "ON" : "OFF"}`);
    }
    if (this.input.takeAction("KeyK")) {
      const levels = [0, 0.35, 0.6, 1];
      const names = ["OFF", "LOW", "MEDIUM", "HIGH"];
      const idx = levels.findIndex((l) => l > cur.assist + 0.01);
      const next = idx === -1 ? 0 : idx;
      settings.set({ assist: levels[next] });
      this.hud.toast(`AIM ASSIST ${names[next]}`);
    }
  }

  /** Gentle aim assist (see aimassist.ts). Only while the mouse is locked and you're alive. */
  private aimAssist(target: Quat, dt: number): Quat {
    this.input.assistScale = 1;
    const body = this.predictor.body;
    if (!body.alive || !this.input.pointerLocked) return target;
    const enemies: AssistEnemy[] = [];
    for (const [id, e] of this.ships) {
      if (id !== this.ownId && e.remote.alive) enemies.push({ pos: e.remote.pos, vel: e.remote.vel });
    }
    const r = computeAssist(target, body.pos, body.vel, enemies, settings.get().assist, dt, WEAPONS[this.activeWeapon].speed, WEAPONS[this.activeWeapon].speed * WEAPONS[this.activeWeapon].life);
    this.input.assistScale = r.scale;
    return r.quat;
  }

  /** enemy brackets (+ lead indicator) and edge arrows for off-screen enemies */
  private updateMarkers(): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.camera.updateMatrixWorld();
    const myPos = this.predictor.renderPos();
    const myVel = this.predictor.body.vel;
    const items: MarkerInfo[] = [];
    let best = -1;
    let bestD = 0.3;
    for (const [id, e] of this.ships) {
      if (id === this.ownId || !e.remote.alive) continue;
      const p = e.remote.pos;
      _v1.set(p[0], p[1], p[2]).project(this.camera);
      const behind = _v1.z > 1;
      let nx = _v1.x;
      let ny = _v1.y;
      const onScreen = !behind && Math.abs(nx) < 0.94 && Math.abs(ny) < 0.9;
      let angle = 0;
      const centerDist = Math.hypot(nx, ny);
      if (!onScreen) {
        if (behind) {
          nx = -nx;
          ny = -ny;
        }
        if (Math.abs(nx) < 1e-4 && Math.abs(ny) < 1e-4) ny = -1;
        angle = Math.atan2(-ny, nx);
        const k = Math.max(Math.abs(nx) / 0.88, Math.abs(ny) / 0.8);
        nx /= k;
        ny /= k;
      }
      const dist = v3.dist(p, myPos);
      let lead: MarkerInfo["lead"] = null;
      const wd = WEAPONS[this.activeWeapon];
      const t = dist / wd.speed;
      let onLead = false;
      if (onScreen) {
        const rv = e.remote.vel;
        _v2.set(p[0] + (rv[0] - myVel[0]) * t, p[1] + (rv[1] - myVel[1]) * t, p[2] + (rv[2] - myVel[2]) * t).project(this.camera);
        if (_v2.z < 1) {
          lead = { x: ((_v2.x + 1) / 2) * W, y: ((1 - _v2.y) / 2) * H };
          onLead = Math.hypot(lead.x - W / 2, lead.y - H / 2) < 30;
        }
      }
      if (onScreen && centerDist < bestD) {
        bestD = centerDist;
        best = items.length;
      }
      items.push({
        x: ((nx + 1) / 2) * W,
        y: ((1 - ny) / 2) * H,
        onScreen,
        angle,
        name: e.name,
        dist,
        locked: false,
        lead,
        leadT: t,
        inRange: dist < wd.speed * wd.life,
        onLead,
        color: `#${e.color.getHexString()}`,
      });
    }
    if (best >= 0) items[best].locked = true;
    this.hud.markers(items);
  }

  private updateHud(distCenter: number): void {
    if (!this.room) return;
    const bound = this.world?.field.bound ?? 300;
    const endsAt = this.room.phase === "live" ? this.room.phaseEndsAt : 0;
    const timeLeft = endsAt ? (endsAt - Date.now()) / 1000 : this.room.matchLength;
    const me = this.room.players.find((p) => p.id === this.ownId);
    const alive = this.predictor.body.alive;
    this.hud.update({
      shield: this.predictor.shield,
      shieldMax: PHYS.SHIELD_MAX,
      hull: this.predictor.hull,
      hullMax: PHYS.HULL_MAX,
      boost: this.predictor.body.boost,
      overcharged: this.predictor.overchargeUntil > Date.now(),
      timeLeft,
      kills: me?.kills ?? 0,
      deaths: me?.deaths ?? 0,
      scoreTarget: this.room.killTarget,
      alive,
      respawnIn: alive ? 0 : Math.max(0, (this.predictor.body.respawnAt - Date.now()) / 1000),
      nearEdge: Math.max(0, distCenter / bound - PHYS.ARENA_WARN) / (1 - PHYS.ARENA_WARN),
      speed: v3.len(this.predictor.body.vel),
      speedMax: PHYS.BOOST_SPEED,
      boosting: this.predictor.boosting,
      weapon: this.activeWeapon,
      pickedWeapon: this.selectedWeapon,
      canPick: this.canPickWeapon(),
    });
    this.hud.keys((c) => this.input.isHeld(c));
    const showBoard = this.input.isHeld("Tab");
    const rows: ScoreRow[] = showBoard
      ? this.room.players.map((p) => ({ name: p.name, kills: p.kills, deaths: p.deaths, isMe: p.id === this.ownId, isBot: p.isBot }))
      : [];
    this.hud.scoreboard(showBoard, rows);

    // radar
    const blips: Array<{ pos: [number, number, number]; kind: "enemy" | "pickup" | "repair" | "overcharge" }> = [];
    for (const [id, e] of this.ships) {
      if (id === this.ownId) continue;
      if (e.remote.alive) blips.push({ pos: e.remote.pos, kind: "enemy" });
    }
    for (const pk of this.world?.pickupList() ?? []) {
      blips.push({ pos: pk.pos, kind: pk.kind === "repair" ? "repair" : pk.kind === "overcharge" ? "overcharge" : "pickup" });
    }
    // radar range: 240 m — close contacts are shown accurately instead of everything bunching in the centre
    this.hud.radar(this.predictor.body.pos, this.predictor.body.q, Math.min(bound * 1.15, 240), blips);
  }

  private render(): void {
    this.boltsFx.render(performance.now(), this.particles);
    this.renderer.render(this.scene, this.camera);
  }
}

// menu backdrop field seed (fixed number — visuals only)
function generateMenuSeed(): number {
  return 424242;
}

// ── React shell contract ───────────────────────────────────────────
let activeGame: Game | null = null;

export function startGame(canvas: HTMLCanvasElement, overlay: HTMLElement): void {
  stopGame();
  activeGame = new Game(canvas, overlay);
  activeGame.start();
}

export function stopGame(): void {
  activeGame?.stop();
  activeGame = null;
}

/** UI-facing actions (menu/lobby/results buttons) */
export const actions = {
  solo(name: string, difficulty: Difficulty): void {
    void activeGame?.connectAnd({ t: "create", name, solo: true, difficulty });
  },
  create(name: string, difficulty: Difficulty): void {
    void activeGame?.connectAnd({ t: "create", name, difficulty });
  },
  setDifficulty(difficulty: Difficulty): void {
    activeGame?.net.send({ t: "setDifficulty", difficulty });
  },
  /** choose the starting weapon from the menu (sent to the server when you join) */
  setWeapon(id: WeaponId): void {
    if (!activeGame) return;
    activeGame.selectedWeapon = id;
    activeGame.activeWeapon = id;
    storage.set("weapon", id);
  },
  join(code: string, name: string): void {
    void activeGame?.connectAnd({ t: "join", code, name });
  },
  start(): void {
    activeGame?.net.send({ t: "start" });
  },
  addBot(): void {
    activeGame?.net.send({ t: "addBot" });
  },
  removeBot(): void {
    activeGame?.net.send({ t: "removeBot" });
  },
  leave(): void {
    activeGame?.leaveToMenu();
  },
};
