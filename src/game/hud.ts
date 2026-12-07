/**
 * hud.ts — in-match HUD: icon bars, speedometer, crosshair, target brackets with
 * lead indicators, off-screen arrows, radar, killfeed, scoreboard and a live
 * keycap control legend. Owns its DOM inside the given overlay root and updates
 * it imperatively (no React re-renders at 60fps).
 */

import { quat, type Quat, type V3 } from "@contracts/math";
import { WEAPONS, WEAPON_ORDER, type WeaponId } from "@contracts/weapons";

export interface HudState {
  shield: number;
  shieldMax: number;
  hull: number;
  hullMax: number;
  boost: number;
  overcharged: boolean;
  timeLeft: number;
  kills: number;
  deaths: number;
  scoreTarget: number;
  alive: boolean;
  respawnIn: number;
  nearEdge: number; // 0..1
  speed: number;
  speedMax: number;
  boosting: boolean;
  /** weapon in use this life */
  weapon: WeaponId;
  /** weapon chosen for the next life */
  pickedWeapon: WeaponId;
  /** weapon picker is open (match start / waiting to respawn) */
  canPick: boolean;
}

interface RadarBlip {
  pos: V3;
  kind: "enemy" | "pickup" | "repair" | "overcharge";
}

/** relative strengths shown on the weapon cards (0..1) — damage per second is the same for all */
const WEAPON_STATS: Record<WeaponId, Array<[string, number]>> = {
  laser: [["RANGE", 1], ["ACCURACY", 1], ["SPEED", 1]],
  cannon: [["RANGE", 0.4], ["ACCURACY", 0.45], ["FIRE RATE", 1]],
  plasma: [["RANGE", 0.6], ["HIT SIZE", 1], ["SPEED", 0.35]],
};

export interface MarkerInfo {
  /** screen px (already clamped to the screen edge when off-screen) */
  x: number;
  y: number;
  onScreen: boolean;
  /** arrow rotation in radians for off-screen markers */
  angle: number;
  name: string;
  dist: number;
  locked: boolean;
  /** lead-aim point in screen px, if the target is on screen */
  lead: { x: number; y: number } | null;
  /** seconds a bolt needs to reach the target */
  leadT: number;
  /** target is inside bolt range */
  inRange: boolean;
  /** crosshair is on the lead point — fire now */
  onLead: boolean;
  color: string;
}

export interface ScoreRow {
  name: string;
  kills: number;
  deaths: number;
  isMe: boolean;
  isBot: boolean;
}

const ICON = {
  shield: `<svg viewBox="0 0 24 24"><path d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Z"/></svg>`,
  hull: `<svg viewBox="0 0 24 24"><path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7V3Z"/></svg>`,
  boost: `<svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/></svg>`,
  speed: `<svg viewBox="0 0 24 24"><path d="M12 4a10 10 0 0 0-9.5 13h3.2A7 7 0 1 1 18.3 17h3.2A10 10 0 0 0 12 4Zm4.2 3.3-3.5 5.2a2 2 0 1 0 1.6 1.1l2-6.3Z"/></svg>`,
  mouse: (active: "none" | "left" | "move") =>
    `<svg class="mouse-ico ${active}" viewBox="0 0 24 34"><rect x="2" y="2" width="20" height="30" rx="10" class="body"/><path d="M12 2v13M2 15h20" class="lines"/><path d="M12 2h0A10 10 0 0 0 2 12v3h10V2Z" class="lmb"/></svg>`,
};

function key(label: string, code: string, cls = ""): string {
  return `<kbd class="kc ${cls}" data-key="${code}">${label}</kbd>`;
}

export class HUD {
  private root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private radarCanvas: HTMLCanvasElement;
  private weaponEls = new Map<WeaponId, HTMLElement>();
  /** called when the pilot clicks a weapon card */
  onPickWeapon: ((id: WeaponId) => void) | null = null;
  private killfeedEl: HTMLElement;
  private lastTimerText = "";
  private messageTimer: ReturnType<typeof setTimeout> | null = null;
  private keyEls = new Map<string, HTMLElement[]>();
  private markerEls: HTMLElement[] = [];
  private controlsOpen = true;
  private liveSince = 0;
  private lastScoreKey = "";
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `
      <div class="hud">
        <div class="hud-vignette" data-el="vignette"></div>
        <div class="hud-edge" data-el="edgeWarn">⚠ LEAVING COMBAT ZONE — TURN BACK ⚠</div>
        <div class="hud-markers" data-el="markers"></div>
        <div class="hud-crosshair" data-el="crosshair"><span></span><span></span><span></span><span></span><i data-el="hitmark"></i></div>
        <div class="hud-topbar">
          <div class="hud-timer" data-el="timer">3:00</div>
          <div class="hud-score" data-el="score">0 / 10</div>
        </div>
        <div class="hud-left">
          <canvas class="hud-radar" data-el="radar" width="180" height="180"></canvas>
          <div class="hud-kd" data-el="kd">K 0 · D 0</div>
          <div class="hud-wnow" data-el="wnow"></div>
        </div>
        <div class="hud-right" data-el="killfeed"></div>

        <div class="hud-bottom">
          <div class="hud-bars">
            <div class="hud-bar shield"><span class="ico">${ICON.shield}</span><div class="track"><div class="fill" data-el="shieldFill"></div></div><b data-el="shieldVal">60</b></div>
            <div class="hud-bar hull"><span class="ico">${ICON.hull}</span><div class="track"><div class="fill" data-el="hullFill"></div></div><b data-el="hullVal">100</b></div>
          </div>
          <div class="hud-bar boost"><span class="ico">${ICON.boost}</span><div class="track"><div class="fill" data-el="boostFill"></div></div><b data-el="boostLabel">BOOST</b></div>
        </div>

        <div class="hud-speed" data-el="speedBox">
          <span class="ico">${ICON.speed}</span>
          <div class="sp-num"><b data-el="speedNum">0</b><small>m/s</small></div>
          <div class="sp-track"><div class="sp-fill" data-el="speedFill"></div></div>
        </div>

        <div class="hud-message" data-el="message"></div>
        <div class="hud-toast" data-el="toast"></div>
        <div class="hud-respawn" data-el="respawn">
          <div class="rs-title">SHIP DESTROYED</div>
          <div class="rs-count" data-el="respawnCount">3</div>
          <div class="rs-sub">redeploying…</div>
        </div>

        <div class="hud-weapons" data-el="weapons">
          <div class="wp-title">CHOOSE YOUR WEAPON</div>
          <div class="wp-row">
            ${WEAPON_ORDER.map(
              (id, i) => `<button type="button" class="wp-box ${id}" data-weapon="${id}">
              <span class="wp-key">${i + 1}</span>
              <b>${WEAPONS[id].name}</b>
              <small>${WEAPONS[id].tagline}</small>
              <span class="wp-stats">${WEAPON_STATS[id]
                .map(([label, v]) => `<i><em>${label}</em><u style="--v:${v}"></u></i>`)
                .join("")}</span>
            </button>`,
            ).join("")}
          </div>
        </div>

        <div class="hud-controls" data-el="controls">
          <div class="hc-head"><span>CONTROLS</span>${key("H", "KeyH", "sm")}</div>
          <div class="hc-body">
            <div class="hc-row"><div class="hc-keys">${key("W", "KeyW")}${key("A", "KeyA")}${key("S", "KeyS")}${key("D", "KeyD")}</div><span>Thrust · strafe · reverse</span></div>
            <div class="hc-row"><div class="hc-keys">${key("←", "ArrowLeft")}${key("↑", "ArrowUp")}${key("↓", "ArrowDown")}${key("→", "ArrowRight")}</div><span>Steer (or mouse / touchpad)</span></div>
            <div class="hc-row"><div class="hc-keys">${key("R", "KeyR")}${key("F", "KeyF")}</div><span>Climb · dive</span></div>
            <div class="hc-row"><div class="hc-keys">${key("Q", "KeyQ")}${key("E", "KeyE")}</div><span>Roll</span></div>
            <div class="hc-row"><div class="hc-keys">${key("⇧ SHIFT", "Shift", "wide")}</div><span>Boost</span></div>
            <div class="hc-row"><div class="hc-keys">${key("SPACE", "Space", "wide")}<i class="or">or</i><span class="mouse-key" data-key="Mouse0">${ICON.mouse("left")}</span></div><span>Fire</span></div>
            <div class="hc-row"><div class="hc-keys"><span class="mouse-key static">${ICON.mouse("move")}</span></div><span>Aim</span></div>
            <div class="hc-row"><div class="hc-keys">${key("TAB", "Tab", "wide")}${key("M", "KeyM")}</div><span>Scores · mute</span></div>
            <div class="hc-row"><div class="hc-keys">${key("[", "BracketLeft", "sm")}${key("]", "BracketRight", "sm")}${key("I", "KeyI", "sm")}${key("K", "KeyK", "sm")}</div><span>Sens · invert · aim assist</span></div>
          </div>
        </div>

        <div class="hud-scoreboard" data-el="scoreboard"></div>
        <div class="hud-lockhint" data-el="lockhint"><div>CLICK OR PRESS ANY KEY TO TAKE CONTROL</div><small>Esc releases the mouse · arrow keys also steer</small></div>
      </div>`;
    root.querySelectorAll<HTMLElement>("[data-el]").forEach((n) => {
      this.el[n.dataset.el!] = n;
    });
    root.querySelectorAll<HTMLElement>("[data-key]").forEach((n) => {
      const k = n.dataset.key!;
      const list = this.keyEls.get(k) ?? [];
      list.push(n);
      this.keyEls.set(k, list);
    });
    root.querySelectorAll<HTMLElement>("[data-weapon]").forEach((n) => {
      n.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onPickWeapon?.(n.dataset.weapon as WeaponId);
      });
      this.weaponEls.set(n.dataset.weapon as WeaponId, n);
    });
    this.radarCanvas = this.el.radar as unknown as HTMLCanvasElement;
    this.killfeedEl = this.el.killfeed;
  }

  update(s: HudState): void {
    this.el.shieldFill.style.width = `${(100 * s.shield) / s.shieldMax}%`;
    this.el.hullFill.style.width = `${(100 * s.hull) / s.hullMax}%`;
    this.el.hullFill.classList.toggle("low", s.hull < 35);
    this.el.shieldVal.textContent = String(Math.round(s.shield));
    this.el.hullVal.textContent = String(Math.round(s.hull));
    this.el.boostFill.style.width = `${s.boost}%`;
    this.el.boostFill.classList.toggle("charged", s.overcharged);
    this.el.boostLabel.textContent = s.overcharged ? "OVERCHARGE" : s.boost < 12 ? "LOW" : "BOOST";

    this.el.speedNum.textContent = String(Math.round(s.speed));
    this.el.speedFill.style.width = `${Math.min(100, (100 * s.speed) / s.speedMax)}%`;
    this.el.speedBox.classList.toggle("boosting", s.boosting);

    const t = Math.max(0, Math.ceil(s.timeLeft));
    const text = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    if (text !== this.lastTimerText) {
      this.lastTimerText = text;
      this.el.timer.textContent = text;
      this.el.timer.classList.toggle("urgent", t <= 30);
    }
    this.el.score.textContent = `${s.kills} / ${s.scoreTarget}`;
    this.el.kd.textContent = `K ${s.kills} · D ${s.deaths}`;

    this.el.wnow.textContent = `◈ ${WEAPONS[s.weapon].name}`;
    this.el.weapons.style.display = "flex";
    this.el.weapons.classList.toggle("compact", !s.canPick);
    for (const [id, n] of this.weaponEls) n.classList.toggle("sel", id === (s.canPick ? s.pickedWeapon : s.weapon));
    this.el.respawn.style.display = s.alive ? "none" : "flex";
    if (!s.alive) this.el.respawnCount.textContent = String(Math.ceil(s.respawnIn));

    const edge = s.nearEdge > 0.02;
    this.el.edgeWarn.style.opacity = edge ? String(Math.min(1, s.nearEdge * 2)) : "0";

    // controls legend: full panel for the first 25s of a match, then a slim strip
    if (this.liveSince === 0) this.liveSince = performance.now();
  }

  /** light up the keycaps the pilot is pressing */
  keys(isDown: (code: string) => boolean): void {
    for (const [code, els] of this.keyEls) {
      const down = isDown(code);
      for (const el of els) el.classList.toggle("down", down);
    }
    if (this.controlsOpen && this.liveSince && performance.now() - this.liveSince > 25_000) this.setControlsOpen(false);
  }

  setControlsOpen(open: boolean): void {
    this.controlsOpen = open;
    this.el.controls.classList.toggle("collapsed", !open);
  }
  toggleControls(): void {
    this.liveSince = 0;
    this.setControlsOpen(!this.controlsOpen);
  }

  /** enemy brackets, lead indicator and off-screen arrows */
  markers(items: MarkerInfo[]): void {
    const host = this.el.markers;
    while (this.markerEls.length < items.length) {
      const m = document.createElement("div");
      m.className = "mk";
      m.innerHTML = `<div class="mk-box"><i></i><i></i><i></i><i></i></div><div class="mk-arrow"></div><div class="mk-label"><b></b><span></span></div><div class="mk-lead"></div><div class="mk-line"></div>`;
      host.appendChild(m);
      this.markerEls.push(m);
    }
    for (let i = 0; i < this.markerEls.length; i++) {
      const m = this.markerEls[i];
      const it = items[i];
      if (!it) {
        m.style.display = "none";
        continue;
      }
      m.style.display = "block";
      m.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px)`;
      m.style.setProperty("--c", it.color);
      m.classList.toggle("off", !it.onScreen);
      m.classList.toggle("locked", it.locked);
      (m.children[1] as HTMLElement).style.transform = `rotate(${it.angle.toFixed(3)}rad)`;
      const label = m.children[2] as HTMLElement;
      label.children[0].textContent = it.name;
      label.children[1].textContent = `${Math.round(it.dist)} m`;
      const lead = m.children[3] as HTMLElement;
      const line = m.children[4] as HTMLElement;
      if (it.lead && it.onScreen) {
        const dx = it.lead.x - it.x;
        const dy = it.lead.y - it.y;
        lead.style.display = "block";
        lead.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        lead.className = `mk-lead ${it.leadT < 0.45 ? "near" : it.leadT < 0.95 ? "mid" : "far"}${it.inRange ? "" : " out"}${it.onLead ? " onlead" : ""}`;
        // thin line from the target to its lead point
        const len = Math.hypot(dx, dy);
        line.style.display = len > 22 ? "block" : "none";
        line.style.width = `${len.toFixed(1)}px`;
        line.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
        if (it.locked) label.children[1].textContent = `${Math.round(it.dist)} m · ${it.leadT.toFixed(1)}s`;
      } else {
        lead.style.display = "none";
        line.style.display = "none";
      }
    }
  }

  /** small transient message (settings changes etc.) */
  toast(text: string): void {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add("show");
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove("show"), 1100);
  }

  scoreboard(show: boolean, rows: ScoreRow[]): void {
    const sb = this.el.scoreboard;
    sb.style.display = show ? "block" : "none";
    if (!show) {
      this.lastScoreKey = "";
      return;
    }
    const sorted = [...rows].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const key = sorted.map((r) => `${r.name}${r.kills}${r.deaths}`).join("|");
    if (key === this.lastScoreKey) return;
    this.lastScoreKey = key;
    sb.innerHTML =
      `<div class="sb-title">SCOREBOARD</div><div class="sb-row sb-head"><span>PILOT</span><span>K</span><span>D</span></div>` +
      sorted
        .map(
          (r) =>
            `<div class="sb-row${r.isMe ? " me" : ""}"><span>${esc(r.name)}${r.isBot ? " <em>BOT</em>" : ""}</span><span>${r.kills}</span><span>${r.deaths}</span></div>`,
        )
        .join("");
  }

  /**
   * Radar relative to the SHIP (full orientation, not just heading): what is ahead of your nose is up on the
   * radar, what is to your right is right. Height above/below your ship is drawn as a stalk, so every contact's
   * position matches what you see out of the cockpit. Contacts beyond the radar range stick to the edge.
   */
  radar(me: V3, q: Quat, range: number, blips: RadarBlip[]): void {
    const g = this.radarCanvas.getContext("2d")!;
    const W = this.radarCanvas.width;
    const R = W / 2;
    const rad = R - 6;
    g.clearRect(0, 0, W, W);
    g.fillStyle = "rgba(6,12,28,0.6)";
    g.beginPath();
    g.arc(R, R, R - 3, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(90,140,220,0.55)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(R, R, R - 3, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = "rgba(90,140,220,0.22)";
    g.lineWidth = 1;
    g.beginPath();
    g.arc(R, R, rad * 0.5, 0, Math.PI * 2);
    g.moveTo(R, 4);
    g.lineTo(R, W - 4);
    g.moveTo(4, R);
    g.lineTo(W - 4, R);
    g.stroke();

    const inv = quat.conj(q);
    for (const b of blips) {
      const l = quat.rotate(inv, [b.pos[0] - me[0], b.pos[1] - me[1], b.pos[2] - me[2]]);
      // ship frame: +x right, +y up, -z forward
      let px = l[0] / range;
      let pz = l[2] / range; // forward (negative z) = up the screen
      const d = Math.hypot(px, pz);
      const clamped = d > 0.94;
      if (clamped) {
        px *= 0.94 / d;
        pz *= 0.94 / d;
      }
      const sx = R + px * rad;
      const sy = R + pz * rad;
      // height stalk (ship-relative "up"), same scale as the plane
      let ey = sy;
      let stalk = 0;
      if (!clamped) {
        stalk = Math.max(-rad * 0.55, Math.min(rad * 0.55, (l[1] / range) * rad));
        ey = sy - stalk;
        const dd = Math.hypot(sx - R, ey - R);
        if (dd > rad) ey = R + ((ey - R) * rad) / dd; // keep the dot inside the circle
      }
      if (b.kind === "enemy") {
        if (!clamped && Math.abs(stalk) > 3) {
          g.strokeStyle = "rgba(255,120,120,0.55)";
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(sx, sy);
          g.lineTo(sx, ey);
          g.stroke();
          g.beginPath();
          g.arc(sx, sy, 1.8, 0, Math.PI * 2);
          g.stroke();
        }
        g.shadowColor = "#ff4a4a";
        g.shadowBlur = clamped ? 4 : 9;
        g.fillStyle = clamped ? "rgba(255,110,110,0.85)" : "#ff5a5a";
        g.beginPath();
        g.arc(sx, ey, clamped ? 3.4 : 5, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
      } else {
        g.fillStyle = b.kind === "repair" ? "#51ff7e" : b.kind === "overcharge" ? "#ffa53d" : "#4db2ff";
        g.beginPath();
        g.arc(sx, ey, 2.8, 0, Math.PI * 2);
        g.fill();
      }
    }
    // your ship (always pointing up)
    g.fillStyle = "#8df0ff";
    g.beginPath();
    g.moveTo(R, R - 6);
    g.lineTo(R - 4.5, R + 4.5);
    g.lineTo(R + 4.5, R + 4.5);
    g.closePath();
    g.fill();
  }

  killfeed(killer: string, victim: string): void {
    const item = document.createElement("div");
    item.className = "kf-item";
    item.innerHTML = killer
      ? `<b>${esc(killer)}</b> ⚡ ${esc(victim)}`
      : `<span class="kf-rock">☄ ${esc(victim)}</span>`;
    this.killfeedEl.prepend(item);
    while (this.killfeedEl.children.length > 5) this.killfeedEl.lastChild!.remove();
    setTimeout(() => {
      item.classList.add("fade");
      setTimeout(() => item.remove(), 600);
    }, 4200);
  }

  hitMarker(): void {
    const h = this.el.hitmark;
    h.classList.remove("pop");
    void h.offsetWidth;
    h.classList.add("pop");
  }

  damageFlash(strength = 0.55): void {
    const v = this.el.vignette;
    v.style.opacity = String(strength);
    clearTimeout((v as unknown as { _t?: ReturnType<typeof setTimeout> })._t);
    (v as unknown as { _t?: ReturnType<typeof setTimeout> })._t = setTimeout(() => {
      v.style.opacity = "0";
    }, 180);
  }

  /** big center message ("3", "2", "1", "FIGHT") */
  message(text: string, cls = "", duration = 900): void {
    const m = this.el.message;
    m.textContent = text;
    m.className = `hud-message show ${cls}`;
    if (this.messageTimer) clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => m.classList.remove("show"), duration);
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? "block" : "none";
    if (visible) {
      this.liveSince = 0;
      this.setControlsOpen(true);
    }
  }

  /** "click to take control" hint while pointer lock is free */
  setLockHint(show: boolean): void {
    this.el.lockhint.style.display = show ? "flex" : "none";
  }

  dispose(): void {
    this.root.innerHTML = "";
  }
}

function esc(s: string): string {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}
