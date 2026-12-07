/**
 * Landing.tsx — the public marketing page at "/".
 * Every claim on this page is taken from the game's actual code: 8 pilots per room, 180 s matches,
 * kill target 10, 4-letter codes, solo vs 3/4/5 drones by difficulty, 3 weapons, 3 pickups,
 * host-only start/drones/difficulty/rematch, etc. Facts re-verified against the v12 source.
 * Every PLAY button navigates to /play, where the real game lives.
 *
 * Game-feel layer: boot intro, hyperspace jump into /play, a shootable "training range" hero,
 * flight-progress HUD, count-up spec gauges, tilting cards. All decorative; none of it touches the game.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { AsteroidArt, BoltArt, IconArt, LogoMark, PickupArt, ShipArt } from "@/landing/art";
import { BootIntro, CardArt, FlightHud, Gauge, Warp, prefersReducedMotion, shouldSkipIntro, type CardScene } from "@/landing/fx";
import { setSfx, sfx, sfxEnabled } from "@/landing/sfx";
import "@/landing/landing.css";
import "@/landing/fx.css";
import { AdSlot, AdConsentBanner } from "@/ads/AdSlot";

/* ───────────────────────── helpers ───────────────────────── */

/** Mark the document as a scrolling page (the game itself needs a locked, full-bleed viewport). */
function useScrollingDocument(locked: boolean) {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("lp-active");
    return () => html.classList.remove("lp-active");
  }, []);
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("lp-boot", locked);
    return () => html.classList.remove("lp-boot");
  }, [locked]);
}

/** Reveal-on-scroll for any element with data-reveal. */
function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (!("IntersectionObserver" in window)) {
      els.forEach((e) => e.classList.add("in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

/** Writes --sy (scroll px), --prog (0..1) and --mx/--my (-1..1 pointer) on the page root; no React re-renders. */
function useParallax(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (prefersReducedMotion()) return;
    let raf = 0;
    let sy = 0;
    let mx = 0;
    let my = 0;
    const apply = () => {
      raf = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      root.style.setProperty("--sy", String(sy));
      root.style.setProperty("--prog", Math.min(1, sy / max).toFixed(4));
      root.style.setProperty("--mx", mx.toFixed(3));
      root.style.setProperty("--my", my.toFixed(3));
    };
    const queue = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onScroll = () => {
      sy = window.scrollY;
      queue();
    };
    const onMove = (e: PointerEvent) => {
      mx = (e.clientX / window.innerWidth) * 2 - 1;
      my = (e.clientY / window.innerHeight) * 2 - 1;
      queue();
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ref]);
}

/** Which section is currently under the middle of the viewport (for the flight HUD). */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) setActive(e.target.id);
        }),
      { rootMargin: "-45% 0px -50% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return active;
}

/** Deterministic star field (no Math.random → stable between renders). */
function makeStars(count: number, seed: number) {
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return Array.from({ length: count }, () => ({ x: rnd() * 100, y: rnd() * 100, r: 0.5 + rnd() * 1.4, o: 0.35 + rnd() * 0.65 }));
}
const STARS_FAR = makeStars(70, 7);
const STARS_NEAR = makeStars(26, 91);

function Stars() {
  return (
    <div className="lp-stars" aria-hidden="true">
      <svg className="stars far" viewBox="0 0 100 100" preserveAspectRatio="none">
        {STARS_FAR.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r * 0.18} fill="#cfe0ff" opacity={s.o} />
        ))}
      </svg>
      <svg className="stars near" viewBox="0 0 100 100" preserveAspectRatio="none">
        {STARS_NEAR.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r * 0.26} fill="#8df0c1" opacity={s.o} />
        ))}
      </svg>
    </div>
  );
}

/** Kinetic headline: each letter rises in with a stagger. */
function Letters({ text, start = 0 }: { text: string; start?: number }) {
  return (
    <>
      {text.split("").map((ch, i) => (
        <span className="ltr" style={{ ["--i" as string]: i + start }} key={i} aria-hidden="true">
          {ch}
        </span>
      ))}
      <span className="sr-only">{text}</span>
    </>
  );
}

/* ───────────────────────── hero mini-game ("training range") ───────────────────────── */

type Part = { x: number; y: number; vx: number; vy: number; born: number; life: number; c: string; s: number };
type Shot = { x0: number; y0: number; x1: number; y1: number; t0: number; dur: number; done: boolean };

const SPARK_COLORS = ["#8df0c1", "#ffb35c", "#ff6a6a", "#ffffff"];

/**
 * Click/tap in the hero to fire from the ship at that point. Hit a drifting rock and it blows up
 * (particles + a respawn a few seconds later). Pure canvas + DOM class toggles; the React tree is
 * only told about each kill so the HUD counter can update.
 */
function useTrainingRange(
  heroRef: React.RefObject<HTMLElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  shipRef: React.RefObject<HTMLElement | null>,
  onKill: () => void,
) {
  const killRef = useRef(onKill);
  killRef.current = onKill;

  useEffect(() => {
    const hero = heroRef.current;
    const cv = canvasRef.current;
    const ship = shipRef.current;
    if (!hero || !cv || !ship) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const r = hero.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width;
      h = r.height;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(hero);

    const shots: Shot[] = [];
    let parts: Part[] = [];
    const timers: number[] = [];
    let raf = 0;

    const burst = (x: number, y: number, n: number, speed: number) => {
      const now = performance.now();
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.25 + Math.random() * 0.75);
        parts.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          born: now,
          life: 450 + Math.random() * 500,
          c: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
          s: 1.5 + Math.random() * 3,
        });
      }
    };

    const impact = (s: Shot) => {
      const hr = hero.getBoundingClientRect();
      const rocks = hero.querySelectorAll<HTMLElement>(".rk[data-alive='1']");
      let hit = false;
      rocks.forEach((rk) => {
        if (hit) return;
        const r = rk.getBoundingClientRect();
        const px = s.x1 + hr.left;
        const py = s.y1 + hr.top;
        const pad = 14;
        if (px >= r.left - pad && px <= r.right + pad && py >= r.top - pad && py <= r.bottom + pad) {
          hit = true;
          rk.dataset.alive = "0";
          rk.classList.add("dead");
          burst(r.left + r.width / 2 - hr.left, r.top + r.height / 2 - hr.top, 34, 340);
          hero.classList.remove("shake");
          void hero.offsetWidth; // restart the animation
          hero.classList.add("shake");
          sfx.hit();
          killRef.current();
          timers.push(
            window.setTimeout(() => {
              rk.dataset.alive = "1";
              rk.classList.remove("dead");
            }, 3000),
          );
        }
      });
      if (!hit) {
        sfx.miss();
        burst(s.x1, s.y1, 7, 130);
      }
    };

    const loop = (now: number) => {
      raf = 0;
      ctx.clearRect(0, 0, w, h);
      // bolts
      for (const s of shots) {
        const k = Math.min(1, (now - s.t0) / s.dur);
        const hx = s.x0 + (s.x1 - s.x0) * k;
        const hy = s.y0 + (s.y1 - s.y0) * k;
        const kt = Math.max(0, k - 0.3);
        const tx = s.x0 + (s.x1 - s.x0) * kt;
        const ty = s.y0 + (s.y1 - s.y0) * kt;
        ctx.save();
        ctx.lineCap = "round";
        ctx.shadowColor = "#8df0c1";
        ctx.shadowBlur = 14;
        ctx.strokeStyle = "#8df0c1";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.restore();
        if (k >= 1 && !s.done) {
          s.done = true;
          impact(s);
        }
      }
      for (let i = shots.length - 1; i >= 0; i--) if (shots[i].done) shots.splice(i, 1);
      // particles
      parts = parts.filter((p) => now - p.born < p.life);
      for (const p of parts) {
        const age = (now - p.born) / p.life;
        const dt = 1 / 60;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.97;
        p.vy *= 0.97;
        ctx.globalAlpha = 1 - age;
        ctx.fillStyle = p.c;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.s * (1 - age * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (shots.length || parts.length) raf = requestAnimationFrame(loop);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(loop);
    };

    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.closest("a, button, input, form, nav, .hero-hud, .toast")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const hr = hero.getBoundingClientRect();
      const sr = ship.getBoundingClientRect();
      const x1 = e.clientX - hr.left;
      const y1 = e.clientY - hr.top;
      const x0 = sr.left - hr.left + sr.width * 0.5;
      const y0 = sr.top - hr.top + sr.height * 0.28;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      sfx.shoot();
      shots.push({ x0, y0, x1, y1, t0: performance.now(), dur: Math.max(120, Math.min(380, dist * 0.45)), done: false });
      ship.classList.remove("kick");
      void ship.offsetWidth;
      ship.classList.add("kick");
      kick();
    };
    hero.addEventListener("pointerdown", onDown);

    return () => {
      hero.removeEventListener("pointerdown", onDown);
      ro.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
      if (raf) cancelAnimationFrame(raf);
    };
  }, [heroRef, canvasRef, shipRef]);
}

/* ───────────────────────── content (all real, checked against the v12 source) ───────────────────────── */

const FACTS = [
  "Up to 8 pilots per room",
  "180-second matches",
  "First to 10 kills",
  "4-letter room codes",
  "Solo vs 3–5 AI drones",
  "3 weapons",
  "Low / Medium / High drones",
  "Real flight physics",
  "3 pickups in the arena",
  "Hold TAB for the scoreboard",
];

const SPECS = [
  { value: 8, label: "Pilots", sub: "per room, drones included" },
  { value: 180, label: "Seconds", sub: "per match" },
  { value: 10, label: "Kills", sub: "to win outright" },
  { value: 4, label: "Letters", sub: "in a room code" },
  { value: 3, label: "Weapons", sub: "laser · cannon · plasma" },
  { value: 3, label: "Levels", sub: "drone difficulty: low · medium · high" },
];

const FEATURES: Array<{
  icon: "physics" | "room" | "solo" | "drone" | "aim" | "radar" | "board" | "weapons" | "hull";
  scene: CardScene;
  title: string;
  body: string;
  tone: string;
  span?: string;
}> = [
  {
    icon: "physics",
    scene: "physics",
    title: "Ships with real weight",
    body: "Thrust fights drag, boost makes you heavier to steer, S is a true brake, and collisions trade momentum. Flight assist kills the drift on axes you aren't pushing.",
    tone: "mint",
    span: "wide",
  },
  {
    icon: "room",
    scene: "room",
    title: "Rooms with a 4-letter code",
    body: "Create a room, read the code out loud (no I or O, so nobody mishears it) and your friends join from the menu. Up to 8 pilots per room.",
    tone: "paper",
  },
  {
    icon: "solo",
    scene: "solo",
    title: "Deploy solo",
    body: "No friends online? Drop straight into a match against 3, 4 or 5 AI drones, depending on the difficulty you pick.",
    tone: "coral",
  },
  {
    icon: "drone",
    scene: "drone",
    title: "Three drone difficulties",
    body: "Low drones turn slowly and miss a lot. High drones turn fast, boost and lead their shots. The host can change the level in the lobby, and add or remove drones.",
    tone: "dark",
  },
  {
    icon: "board",
    scene: "board",
    title: "Career leaderboard",
    body: "Kills, deaths and wins are added to your callsign after every match and ranked in Top Pilots.",
    tone: "mint",
  },
  {
    icon: "weapons",
    scene: "weapons",
    title: "Three weapons, one damage budget",
    body: "Pulse Laser: fast, straight, long range. Autocannon: rapid fire with spread, best up close. Plasma Cannon: slow, big hitbox, heavy hits. They deal about the same damage per second when every shot lands, so the difference is how hard it is to land. Swap with 1, 2, 3.",
    tone: "paper",
    span: "wide",
  },
  {
    icon: "hull",
    scene: "hull",
    title: "Shield first, then hull",
    body: "A 40-point shield soaks hits and recharges after a few quiet seconds. Under it sits a 60-point hull that only a Repair pickup restores.",
    tone: "coral",
  },
  {
    icon: "aim",
    scene: "aim",
    title: "Aim that helps, if you want it",
    body: "A lead indicator shows where to shoot, colored by bolt travel time. Tune sensitivity, aim assist, smoothing and invert-Y in Settings. Mouse, touchpad and arrow keys all steer, so laptops are covered.",
    tone: "dark",
    span: "wide",
  },
  {
    icon: "radar",
    scene: "radar",
    title: "Radar and brackets",
    body: "A radar that shows contacts relative to your nose, with height cues. Enemy brackets show name and distance, and edge arrows point to anyone off-screen.",
    tone: "paper",
  },
];

const PICKUPS: Array<{ kind: "repair" | "overcharge" | "shield"; name: string; text: string }> = [
  { kind: "repair", name: "Repair", text: "Restores 30 hull." },
  { kind: "overcharge", name: "Overcharge", text: "Faster, heavier shots for 15 seconds." },
  { kind: "shield", name: "Shield", text: "Tops your shield back up to full." },
];

const STEPS = [
  { t: "Pick a callsign", d: "Up to 16 characters, remembered next time you visit." },
  { t: "Set the drones and your weapon", d: "Choose Low, Medium or High drones and a starting weapon. Both are remembered." },
  { t: "Choose your launch", d: "Deploy solo against drones, create a room, or join one with a code." },
  { t: "Share the code, host launches", d: "Friends enter the 4-letter code under Join Room. The host starts the match after a short countdown and can add drones. Nobody can join once combat starts." },
  { t: "Win the arena", d: "First to 10 kills wins. If the 180 seconds run out, the top scorer takes it. Swap weapons at the countdown and after each respawn. The host can rematch." },
];

const KEYS: Array<{ keys: Array<{ label: string; code: string; wide?: boolean }>; does: string }> = [
  { keys: [{ label: "W", code: "KeyW" }, { label: "A", code: "KeyA" }, { label: "S", code: "KeyS" }, { label: "D", code: "KeyD" }], does: "Fly" },
  { keys: [{ label: "SHIFT", code: "ShiftLeft", wide: true }], does: "Boost" },
  { keys: [{ label: "R", code: "KeyR" }, { label: "F", code: "KeyF" }], does: "Up / down" },
  { keys: [{ label: "Q", code: "KeyQ" }, { label: "E", code: "KeyE" }], does: "Roll" },
  { keys: [{ label: "←", code: "ArrowLeft" }, { label: "↑", code: "ArrowUp" }, { label: "↓", code: "ArrowDown" }, { label: "→", code: "ArrowRight" }], does: "Steer (with or without the mouse)" },
  { keys: [{ label: "SPACE", code: "Space", wide: true }], does: "Fire (or click)" },
  { keys: [{ label: "1", code: "Digit1" }, { label: "2", code: "Digit2" }, { label: "3", code: "Digit3" }], does: "Laser / cannon / plasma" },
  { keys: [{ label: "TAB", code: "Tab", wide: true }], does: "Scoreboard" },
  { keys: [{ label: "H", code: "KeyH" }], does: "Show / hide help" },
  { keys: [{ label: "M", code: "KeyM" }], does: "Mute" },
];

type FaqCat = "basics" | "rooms" | "controls" | "tech";
const FAQ_CATS: Array<{ id: "all" | FaqCat; label: string }> = [
  { id: "all", label: "All" },
  { id: "basics", label: "Basics" },
  { id: "rooms", label: "Rooms" },
  { id: "controls", label: "Controls" },
  { id: "tech", label: "Tech" },
];

// Every answer below was checked against the game's source (v12).
const FAQ: Array<{ cat: FaqCat; q: string; a: string }> = [
  { cat: "basics", q: "How is a match won?", a: "First pilot to 10 kills wins. If the 180-second clock runs out first, the pilot with the most kills wins." },
  { cat: "basics", q: "What happens when I get shot down?", a: "You respawn after 5 seconds and rejoin the fight. That wait is long enough to pick a different weapon with 1, 2 or 3. The kill goes on the scoreboard, so stay alive if you can." },
  { cat: "basics", q: "How much damage can I take?", a: "You have a 40-point shield and a 60-point hull. The shield recharges after about 4 seconds without damage. Hull only comes back with a Repair pickup, or when you respawn." },
  { cat: "basics", q: "Do I need an account?", a: "No sign-in. You just type a callsign (up to 16 characters). It's remembered in your browser. Because there are no accounts, a callsign isn't protected: anyone can type the same one." },
  { cat: "basics", q: "Can I play on my own?", a: "Yes. Deploy Solo puts you in a match against AI drones: 3 on Low, 4 on Medium, 5 on High." },
  { cat: "basics", q: "What are the three weapons?", a: "Pulse Laser is fast, straight and long-range. Autocannon is rapid fire with a little spread, best up close. Plasma Cannon is slow with a big hitbox and heavy hits. Each deals about the same damage per second when every shot lands; they differ in how hard that damage is to land. Pick one in the menu, or with 1, 2, 3 in a match." },
  { cat: "basics", q: "What do the pickups do?", a: "Three types float in the arena: Repair restores 30 hull, Overcharge gives faster, heavier shots for 15 seconds, and Shield tops your shield back up to full." },
  { cat: "basics", q: "How does the leaderboard work?", a: "After each match your kills, deaths and win are added to the totals for your callsign. Top Pilots shows the ten best, ranked by kills minus deaths." },
  { cat: "basics", q: "Is there sound?", a: "Yes. Effects and an adaptive ambient score are generated live in your browser, with no downloads. Press M to mute; the choice is remembered." },
  { cat: "rooms", q: "How many players can be in a room?", a: "Up to 8, counting AI drones. The host can add or remove drones in the lobby." },
  { cat: "rooms", q: "What does a room code look like?", a: "Four letters. The letters I and O are left out so codes are easy to read over voice chat." },
  { cat: "rooms", q: "Can I join a match that has already started?", a: "No. Once the countdown or the fight begins the room is closed, and you'll see \"Room not found, already in combat, or full.\" Ask the host to start a rematch instead." },
  { cat: "rooms", q: "What can the host do that others can't?", a: "Only the host can start the match, add or remove drones, change the drone difficulty in the lobby, and call a rematch after the results screen." },
  { cat: "rooms", q: "What if the host leaves?", a: "Another connected player is promoted to host automatically, so the room isn't stranded." },
  { cat: "controls", q: "What are the controls?", a: "W A S D to fly, Shift to boost, R and F for up and down, Q and E to roll, Space or click to fire, 1 2 3 to switch weapon, arrow keys to steer, Tab for the scoreboard, H to toggle help, M to mute." },
  { cat: "controls", q: "Can I play with a laptop touchpad?", a: "Yes. Arrow keys steer alongside the touchpad, and Settings has smoothing for jittery movement plus a switch that stops touchpad taps from firing (Space always fires). Any key press takes mouse control back if it was lost." },
  { cat: "controls", q: "Can I change the aim settings?", a: "Yes. Settings has sensitivity, aim assist, arrow-key turn speed, smoothing, mouse-click-fires and invert-Y. They're saved in your browser, and in a match you can adjust sensitivity with [ and ], toggle invert-Y with I, and cycle aim assist with K." },
  { cat: "tech", q: "What do I need to play?", a: "A desktop or laptop browser with WebGL and a keyboard, plus a mouse or touchpad. The game has no touch controls, so phones and tablets aren't supported for playing." },
  { cat: "tech", q: "What happens if my connection drops?", a: "You're returned to the menu with a \"Connection to the game server was lost.\" message, and you can create or join a room again." },
];

/* ───────────────────────── small components ───────────────────────── */

/** True on phones/tablets with no mouse: the game needs keyboard + mouse (pointer lock), no touch controls. */
function isTouchOnly(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

function PcNotice({ to, onClose, onGo }: { to: string; onClose: () => void; onGo: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window !== "undefined" ? `${window.location.origin}${to}` : to;
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    btnRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      window.prompt("Copy this link and open it on your computer:", url);
    }
  };
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: "Voidstrike Arena", url });
      else await copy();
    } catch {
      /* share sheet dismissed */
    }
  };

  return (
    <div className="pcn" role="dialog" aria-modal="true" aria-labelledby="pcn-title" onClick={onClose}>
      <div className="pcn-card" onClick={(e) => e.stopPropagation()}>
        <div className="pcn-icon" aria-hidden="true">
          <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="8" y="10" width="48" height="32" rx="4" />
            <path d="M24 54h16M32 42v12" />
            <path d="M20 26h6M30 26h6M40 26h4" />
          </svg>
        </div>
        <h2 id="pcn-title">Voidstrike Arena is a PC game</h2>
        <p>
          It's flown with a keyboard and mouse, and there are no touch controls yet. Open this page on a computer to play. Everything else on the site works fine on your phone.
        </p>
        <div className="pcn-actions">
          <button ref={btnRef} type="button" className="btn btn-mint" onClick={share}>
            {copied ? "Link copied ✓" : "Send me the link"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Keep browsing
          </button>
        </div>
        <button type="button" className="pcn-anyway" onClick={onGo}>
          I have a keyboard and mouse — play anyway
        </button>
      </div>
    </div>
  );
}

/** A link to /play that plays the hyperspace jump first (normal clicks only; ctrl/cmd-click still opens a tab). */
function PlayLink({ className, children, onJump, to = "/play" }: { className?: string; children: ReactNode; onJump: (to: string) => void; to?: string }) {
  return (
    <Link
      to={to}
      className={className}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onJump(to);
      }}
    >
      {children}
    </Link>
  );
}

/** Card that tilts toward the pointer with a light glare. */
function TiltCard({ className, children }: { className: string; children: ReactNode }) {
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.setProperty("--ry", `${((px - 0.5) * 9).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${((0.5 - py) * 9).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
  };
  const onLeave = (e: ReactPointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  };
  return (
    <article className={className} onPointerMove={onMove} onPointerLeave={onLeave}>
      {children}
    </article>
  );
}

/* ───────────────────────── page ───────────────────────── */

const HUD_SECTIONS = [
  { id: "top", label: "Hangar" },
  { id: "about", label: "Game" },
  { id: "features", label: "Cockpit" },
  { id: "how", label: "Training" },
  { id: "launch", label: "Launch" },
  { id: "pilots", label: "Pilots" },
  { id: "faq", label: "FAQ" },
];

export default function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shipRef = useRef<HTMLButtonElement>(null);
  const jumpTimer = useRef(0);
  const jumping = useRef(false);
  const navigate = useNavigate();

  const [booted, setBooted] = useState(shouldSkipIntro);
  const [warping, setWarping] = useState(false);
  const [pcNotice, setPcNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [shots, setShots] = useState<number[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rocks, setRocks] = useState(0);
  const [toast, setToast] = useState(false);
  const [cat, setCat] = useState<"all" | FaqCat>("all");
  const [query, setQuery] = useState("");
  const [openFaq, setOpenFaq] = useState<string | null>(FAQ[0].q);
  const [sound, setSound] = useState(sfxEnabled);
  const [pressed, setPressed] = useState<Record<string, boolean>>({});

  useScrollingDocument(!booted);
  useReveal();
  useParallax(rootRef);
  const activeSection = useActiveSection(HUD_SECTIONS.map((s) => s.id));

  const leaderboard = trpc.leaderboard.top.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });

  useTrainingRange(heroRef, canvasRef, shipRef, () => {
    setRocks((r) => (r >= 10 ? 1 : r + 1));
  });

  useEffect(() => {
    document.title = "Voidstrike Arena — 3D space dogfights with friends";
    return () => window.clearTimeout(jumpTimer.current);
  }, []);

  useEffect(() => {
    if (rocks !== 10) return;
    setToast(true);
    sfx.win();
    const t = window.setTimeout(() => setToast(false), 5000);
    return () => window.clearTimeout(t);
  }, [rocks]);

  // keycaps in the controls section light up when you press the real key (like the in-game legend)
  useEffect(() => {
    const down = (e: KeyboardEvent) => setPressed((p) => (p[e.code] ? p : { ...p, [e.code]: true }));
    const up = (e: KeyboardEvent) => setPressed((p) => (p[e.code] ? { ...p, [e.code]: false } : p));
    const blur = () => setPressed({});
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /** Hyperspace jump, then client-side navigation. Reduced-motion users skip straight there. */
  const jump = (to: string, force = false) => {
    if (jumping.current) return;
    if (!force && isTouchOnly()) {
      setPcNotice(to);
      return;
    }
    jumping.current = true;
    if (prefersReducedMotion()) {
      navigate(to);
      return;
    }
    sfx.warp();
    setWarping(true);
    jumpTimer.current = window.setTimeout(() => navigate(to), 850);
  };

  const fireDecor = () => {
    const id = Date.now() + Math.random();
    setShots((s) => [...s.slice(-5), id]);
    window.setTimeout(() => setShots((s) => s.filter((x) => x !== id)), 900);
  };

  const goJoin = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === 4) jump(`/play?code=${encodeURIComponent(code)}`);
  };

  const closeMenu = () => setMenuOpen(false);

  const faqList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQ.filter((f) => (cat === "all" || f.cat === cat) && (!q || f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q)));
  }, [cat, query]);

  return (
    <div className={`lp ${booted ? "" : "booting"}`} ref={rootRef}>
      {!booted && <BootIntro onDone={() => setBooted(true)} />}
      <Warp active={warping} />
      {pcNotice && (
        <PcNotice
          to={pcNotice}
          onClose={() => setPcNotice(null)}
          onGo={() => {
            const to = pcNotice;
            setPcNotice(null);
            jump(to, true);
          }}
        />
      )}

      <a className="skip" href="#main">
        Skip to content
      </a>

      {/* ── NAV ── */}
      <header className="lp-nav">
        <a className="brand" href="#top" onClick={closeMenu} aria-label="Voidstrike Arena — top">
          <LogoMark />
          <span>
            VOIDSTRIKE<b>ARENA</b>
          </span>
        </a>
        <nav className={`links ${menuOpen ? "open" : ""}`} aria-label="Primary">
          <a href="#about" onClick={closeMenu}>The game</a>
          <a href="#features" onClick={closeMenu}>Features</a>
          <a href="#how" onClick={closeMenu}>How to play</a>
          <a href="#pilots" onClick={closeMenu}>Top pilots</a>
          <a href="#faq" onClick={closeMenu}>FAQ</a>
        </nav>
        <button
          className="sfx-toggle"
          type="button"
          aria-pressed={sound}
          aria-label={sound ? "Sound effects on" : "Sound effects off"}
          onClick={() => {
            setSfx(!sound);
            setSound(!sound);
          }}
        >
          {sound ? "SFX ON" : "SFX OFF"}
        </button>
        <PlayLink className="btn btn-mint nav-play" onJump={jump}>
          PLAY NOW
        </PlayLink>
        <button className="burger" aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <i />
          <i />
        </button>
      </header>

      <FlightHud items={HUD_SECTIONS} active={activeSection} />

      <main id="main">
        {/* ── HERO / TRAINING RANGE ── */}
        <section className="hero" id="top" ref={heroRef}>
          <Stars />
          <div className="hero-bg" aria-hidden="true">
            <span className="rk r1" data-alive="1"><AsteroidArt seed={0} /></span>
            <span className="rk r2" data-alive="1"><AsteroidArt seed={1} /></span>
            <span className="rk r3" data-alive="1"><AsteroidArt seed={2} /></span>
            <span className="rk r4" data-alive="1"><AsteroidArt seed={1} /></span>
            <span className="rk r5" data-alive="1"><AsteroidArt seed={0} /></span>
            <span className="scan" />
          </div>
          <canvas className="fx-canvas" ref={canvasRef} aria-hidden="true" />

          <div className="hero-inner">
            <p className="kicker">
              <span className="dot" /> Multiplayer 3D space dogfights
            </p>
            <h1 className="mega">
              <span className="row outline">
                <Letters text="VOID" />
              </span>
              <span className="row fill">
                <Letters text="STRIKE" start={4} />
              </span>
            </h1>

            <button className="ship-wrap" ref={shipRef} onClick={fireDecor} aria-label="Fire the decorative ship's cannons" type="button">
              <ShipArt className="ship" />
              {shots.map((id) => (
                <span key={id} className="shots" aria-hidden="true">
                  <BoltArt className="bolt left" />
                  <BoltArt className="bolt right" />
                </span>
              ))}
              <span className="hint" aria-hidden="true">click to fire</span>
            </button>

            <div className="hero-copy">
              <p className="lede">
                Dogfight your friends among the asteroids. Spin up a room, share a four-letter code, and find out who can actually fly.
              </p>
              <div className="cta-row">
                <PlayLink className="btn btn-mint btn-lg" onJump={jump}>
                  PLAY NOW <span aria-hidden="true">→</span>
                </PlayLink>
                <a href="#how" className="btn btn-ghost btn-lg">
                  HOW TO PLAY
                </a>
              </div>
              <p className="fine">Needs a desktop browser with keyboard and mouse.</p>
            </div>
          </div>

          {/* decorative training-range HUD */}
          <div className="hero-hud" aria-hidden="true">
            <span className="hud-title">TRAINING RANGE</span>
            <div className="hud-bars">
              <label>HULL<i><b style={{ width: "100%" }} /></i></label>
              <label>SHIELD<i className="sh"><b style={{ width: "100%" }} /></i></label>
            </div>
            <div className="hud-rocks">
              <span>ROCKS</span>
              <div className="pips">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={i < rocks ? "on" : ""} />
                ))}
              </div>
              <b>{rocks}/10</b>
            </div>
            <span className="hud-tip">tap or click anywhere to fire</span>
          </div>
          <div className={`toast ${toast ? "show" : ""}`} role="status">
            {toast && (
              <>
                <b>RANGE CLEARED — 10 ROCKS.</b> Rocks don't shoot back. Real pilots do.{" "}
                <PlayLink onJump={jump} className="toast-link">
                  Enter the arena →
                </PlayLink>
              </>
            )}
          </div>
        </section>

        {/* ── MARQUEE (real facts) ── */}
        <div className="marquee" aria-label="Game facts">
          <div className="track">
            {[0, 1].map((n) => (
              <div className="seg" key={n} aria-hidden={n === 1}>
                {FACTS.map((f) => (
                  <span key={f + n}>
                    {f} <i>✦</i>
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ── ABOUT ── */}
        <section className="about" id="about">
          <AsteroidArt seed={1} className="about-rock a1" />
          <AsteroidArt seed={2} className="about-rock a2" />
          <div className="wrap">
            <p className="eyebrow" data-reveal>[ 01 ] The game</p>
            <h2 className="statement" data-reveal>
              Voidstrike Arena is a <em>3D dogfight</em> where you <em>fly</em>, <em>aim</em> and <em>outlast</em> your friends.
            </h2>
            <div className="trio">
              <article data-reveal style={{ ["--d" as string]: "0ms" }}>
                <h3>What it is</h3>
                <p>A real-time space combat arena with proper flight physics, played in your browser. Everyone fights in the same asteroid field.</p>
              </article>
              <article data-reveal style={{ ["--d" as string]: "90ms" }}>
                <h3>What you do</h3>
                <p>Thrust, boost, roll and shoot. Grab pickups, dodge rocks, and be first to 10 kills before the 180 seconds expire.</p>
              </article>
              <article data-reveal style={{ ["--d" as string]: "180ms" }}>
                <h3>Why bring friends</h3>
                <p>One room code, up to eight pilots, and a scoreboard to settle the argument afterwards. Drones fill any empty seats.</p>
              </article>
            </div>

            <div className="specs brk" data-reveal>
              <p className="specs-title">MATCH SPECS</p>
              <div className="specgrid">
                {SPECS.map((s) => (
                  <Gauge key={s.label} value={s.value} label={s.label} sub={s.sub} />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ad slot — empty and hidden until ads are configured (ADS.md); never rendered inside /play */}
        <AdSlot name="landing-after-about" />

        {/* ── FEATURES ── */}
        <section className="features" id="features">
          <div className="wrap">
            <p className="eyebrow" data-reveal>[ 02 ] Features</p>
            <h2 className="big" data-reveal>
              What's in the <span className="mint">cockpit</span>
            </h2>
            <div className="bento">
              {FEATURES.map((f, i) => (
                <div className={`cardwrap ${f.span ?? ""}`} key={f.title} data-reveal style={{ ["--d" as string]: `${(i % 3) * 80}ms` }}>
                  <TiltCard className={`card brk tone-${f.tone}`}>
                    <CardArt scene={f.scene} />
                    <div className="ico">
                      <IconArt name={f.icon} />
                    </div>
                    <h3>{f.title}</h3>
                    <p>{f.body}</p>
                    <span className="glare" aria-hidden="true" />
                  </TiltCard>
                </div>
              ))}
            </div>

            <div className="pickups brk" data-reveal>
              <h3>Three pickups float in the arena</h3>
              <ul>
                {PICKUPS.map((p) => (
                  <li key={p.kind}>
                    <PickupArt kind={p.kind} className="pk" />
                    <b>{p.name}</b>
                    <span>{p.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ── HOW TO PLAY ── */}
        <section className="how" id="how">
          <div className="wrap">
            <p className="eyebrow" data-reveal>[ 03 ] How to play</p>
            <h2 className="big" data-reveal>
              Five steps to <span className="ink">first blood</span>
            </h2>
            <ol className="steps">
              {STEPS.map((s, i) => (
                <li key={s.t} data-reveal style={{ ["--d" as string]: `${i * 70}ms` }}>
                  <span className="num">{String(i + 1).padStart(2, "0")}</span>
                  <div>
                    <h3>{s.t}</h3>
                    <p>{s.d}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="keys brk" data-reveal>
              <h3>Controls <small>(try pressing them)</small></h3>
              <div className="keygrid">
                {KEYS.map((k) => (
                  <div className="krow" key={k.does}>
                    <div className="kcaps">
                      {k.keys.map((c) => (
                        <kbd key={c.code} className={`kc ${c.wide ? "wide" : ""} ${pressed[c.code] ? "down" : ""}`}>
                          {c.label}
                        </kbd>
                      ))}
                    </div>
                    <span>{k.does}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ── LAUNCH PANEL ── */}
        <section className="launch" id="launch">
          <div className="wrap">
            <p className="eyebrow dark" data-reveal>[ 04 ] Launch</p>
            <h2 className="big" data-reveal>
              Pick your <span className="stroke">way in</span>
            </h2>
            <p className="launch-sub" data-reveal>
              You'll choose your callsign on the next screen, then the real menu takes over.
            </p>
            <div className="launch-grid" data-reveal>
              <PlayLink className="lcard brk" onJump={jump}>
                <b>Deploy solo</b>
                <span>vs 3–5 AI drones</span>
                <i aria-hidden="true">→</i>
              </PlayLink>
              <PlayLink className="lcard brk" onJump={jump}>
                <b>Create a room</b>
                <span>invite up to 7 friends</span>
                <i aria-hidden="true">→</i>
              </PlayLink>
              <form className="lcard brk join" onSubmit={goJoin}>
                <b>Join with a code</b>
                <span>have a 4-letter code?</span>
                <div className="joinrow">
                  <input
                    aria-label="Room code"
                    placeholder="CODE"
                    value={code}
                    maxLength={4}
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                  />
                  <button type="submit" disabled={code.length !== 4}>
                    JOIN
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* ── TOP PILOTS ── */}
        <section className="pilots" id="pilots">
          <div className="wrap">
            <p className="eyebrow" data-reveal>[ 05 ] Top pilots</p>
            <h2 className="big" data-reveal>
              The <span className="mint">leaderboard</span>
            </h2>
            <div className="board brk" data-reveal>
              {leaderboard.isLoading ? (
                <p className="board-msg">Loading pilots…</p>
              ) : leaderboard.isError ? (
                <p className="board-msg">The leaderboard isn't reachable right now. The game itself is unaffected.</p>
              ) : leaderboard.data && leaderboard.data.length > 0 ? (
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Pilot</th>
                      <th>Kills</th>
                      <th>Deaths</th>
                      <th>Wins</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.data.map((p, i) => (
                      <tr key={p.name}>
                        <td>{i + 1}</td>
                        <td>{p.name}</td>
                        <td>{p.kills}</td>
                        <td>{p.deaths}</td>
                        <td>{p.wins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="board-msg">No pilots on record yet. Be the first.</p>
              )}
            </div>
          </div>
        </section>

        <AdSlot name="landing-before-faq" />

        {/* ── FAQ ── */}
        <section className="faq" id="faq">
          <div className="wrap narrow">
            <p className="eyebrow dark" data-reveal>[ 06 ] FAQ</p>
            <h2 className="big" data-reveal>
              Quick <span className="stroke">answers</span>
            </h2>

            <div className="faq-tools" data-reveal>
              <div className="cats" role="tablist" aria-label="FAQ categories">
                {FAQ_CATS.map((c) => (
                  <button key={c.id} role="tab" aria-selected={cat === c.id} className={cat === c.id ? "on" : ""} onClick={() => setCat(c.id)}>
                    {c.label}
                  </button>
                ))}
              </div>
              <label className="search">
                <span className="sr-only">Search the FAQ</span>
                <input type="search" placeholder="Search questions…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            </div>
            <p className="faq-count" aria-live="polite">
              {faqList.length} {faqList.length === 1 ? "answer" : "answers"}
            </p>

            <div className="acc">
              {faqList.length === 0 && <p className="faq-empty">Nothing matches that. Try a shorter word, or pick another category.</p>}
              {faqList.map((f, i) => {
                const open = openFaq === f.q;
                return (
                  <div className={`item ${open ? "open" : ""}`} key={f.q}>
                    <button aria-expanded={open} aria-controls={`faq-${i}`} id={`faq-btn-${i}`} onClick={() => setOpenFaq(open ? null : f.q)}>
                      <span>{f.q}</span>
                      <i aria-hidden="true">{open ? "−" : "+"}</i>
                    </button>
                    <div className="panel" id={`faq-${i}`} role="region" aria-labelledby={`faq-btn-${i}`}>
                      <p>{f.a}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── FINAL CTA ── */}
        <section className="final">
          <div className="wrap">
            <h2 className="mega2" data-reveal>
              Ready to <span>strike?</span>
            </h2>
            <PlayLink className="btn btn-ink btn-xl" onJump={jump}>
              PLAY NOW <span aria-hidden="true">→</span>
            </PlayLink>
          </div>
          <ShipArt className="final-ship" />
        </section>
      </main>

      {/* ── FOOTER ── */}
      <footer className="lp-footer">
        <div className="wrap foot">
          <a className="brand" href="#top" aria-label="Voidstrike Arena — top">
            <LogoMark size={34} />
            <span>
              VOIDSTRIKE<b>ARENA</b>
            </span>
          </a>
          <nav aria-label="Footer">
            <a href="#about">The game</a>
            <a href="#features">Features</a>
            <a href="#how">How to play</a>
            <a href="#pilots">Top pilots</a>
            <a href="#faq">FAQ</a>
            <PlayLink onJump={jump}>Play</PlayLink>
            <Link to="/privacy">Privacy &amp; ads</Link>
          </nav>
          <p className="copy">© {new Date().getFullYear()} Voidstrike Arena</p>
        </div>
      </footer>
      <AdConsentBanner />
    </div>
  );
}
