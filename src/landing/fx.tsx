/**
 * fx.tsx — game-feel building blocks for the landing page:
 * boot intro, hyperspace jump, count-up gauges, animated card scenes, flight-progress HUD.
 * Presentation only; nothing here touches the game or the network.
 */

import { useEffect, useRef, useState } from "react";
import { RadarArt } from "./art";

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ───────────────────────── boot intro ───────────────────────── */

const INTRO_KEY = "voidstrike.intro.seen";

/** True when the intro should be skipped (already seen this session, or reduced motion). */
export function shouldSkipIntro(): boolean {
  if (prefersReducedMotion()) return true;
  try {
    return sessionStorage.getItem(INTRO_KEY) === "1";
  } catch {
    return false;
  }
}

const BOOT_LINES = ["SPOOLING ENGINES", "CHARGING CANNONS", "CALIBRATING FLIGHT ASSIST", "ALL SYSTEMS GO"];

export function BootIntro({ onDone }: { onDone: () => void }) {
  const [p, setP] = useState(0);
  const [out, setOut] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const DUR = 1500;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / DUR);
      setP(k);
      if (k < 1) raf = requestAnimationFrame(tick);
      else finish();
    };
    raf = requestAnimationFrame(tick);
    const skip = () => finish();
    window.addEventListener("keydown", skip);
    window.addEventListener("pointerdown", skip);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function finish() {
    if (doneRef.current) return;
    doneRef.current = true;
    try {
      sessionStorage.setItem(INTRO_KEY, "1");
    } catch {
      /* private mode: intro simply shows again next visit */
    }
    setP(1);
    setOut(true);
    window.setTimeout(onDone, 550);
  }

  const lineCount = Math.min(BOOT_LINES.length, Math.floor(p * (BOOT_LINES.length + 0.6)) + 1);
  return (
    <div className={`boot ${out ? "out" : ""}`} role="status" aria-label="Loading Voidstrike Arena">
      <div className="boot-radar" aria-hidden="true">
        <RadarArt />
      </div>
      <div className="boot-body">
        <p className="boot-title">
          VOIDSTRIKE<b>ARENA</b>
        </p>
        <ul className="boot-lines" aria-hidden="true">
          {BOOT_LINES.slice(0, lineCount).map((l, i) => (
            <li key={l}>
              <span>&gt; {l}</span>
              <em>{i < lineCount - 1 || p >= 1 ? "OK" : "…"}</em>
            </li>
          ))}
        </ul>
        <div className="boot-bar" aria-hidden="true">
          <i style={{ width: `${Math.round(p * 100)}%` }} />
        </div>
        <p className="boot-skip">press any key to skip</p>
      </div>
    </div>
  );
}

/* ───────────────────────── hyperspace jump ───────────────────────── */

const WARP_LINES = Array.from({ length: 70 }, (_, i) => {
  // deterministic pseudo-random so SSR/test runs are stable
  const r = (n: number) => {
    const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return { a: Math.round(r(1) * 360), d: Math.round(r(2) * 220), l: 0.6 + r(3) * 1.4, o: 0.5 + r(4) * 0.5 };
});

export function Warp({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="warp" aria-hidden="true">
      <div className="warp-core" />
      {WARP_LINES.map((w, i) => (
        <i key={i} style={{ ["--a" as string]: `${w.a}deg`, ["--d" as string]: `${w.d}ms`, ["--l" as string]: w.l, opacity: w.o }} />
      ))}
      <p className="warp-text">ENTERING THE ARENA</p>
    </div>
  );
}

/* ───────────────────────── count-up gauge ───────────────────────── */

export function Gauge({ value, label, sub, suffix = "", fill = 0.75 }: { value: number; label: string; sub: string; suffix?: string; fill?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0);
  const [on, setOn] = useState(prefersReducedMotion());

  useEffect(() => {
    const el = ref.current;
    if (!el || on) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setOn(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [on]);

  useEffect(() => {
    if (!on || prefersReducedMotion()) {
      if (on) setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const DUR = 1200;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / DUR);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(value * e));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on, value]);

  const R = 44;
  const C = 2 * Math.PI * R;
  return (
    <div className={`gauge ${on ? "on" : ""}`} ref={ref}>
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r={R} className="g-track" />
        <circle cx="50" cy="50" r={R} className="g-fill" strokeDasharray={C} strokeDashoffset={on ? C * (1 - fill) : C} />
      </svg>
      <div className="g-num">
        <b>
          {shown}
          {suffix}
        </b>
      </div>
      <p className="g-label">{label}</p>
      <p className="g-sub">{sub}</p>
    </div>
  );
}

/* ───────────────────────── animated card scenes ───────────────────────── */

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, like the real room codes

/** Decorative slot-machine roll of four letters (an example of what a room code looks like). */
export function CodeRoll() {
  const [chars, setChars] = useState(["K", "R", "Z", "T"]);
  const [locked, setLocked] = useState(4);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let cycle = 0;
    let tick = 0;
    const id = window.setInterval(() => {
      tick++;
      const lockedNow = Math.min(4, Math.floor(tick / 9));
      setLocked(lockedNow);
      setChars((prev) =>
        prev.map((c, i) => (i < lockedNow ? c : CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)])),
      );
      if (tick > 52) {
        tick = 0;
        cycle++;
        setLocked(0);
        void cycle;
      }
    }, 90);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="coderoll" aria-hidden="true">
      {chars.map((c, i) => (
        <span key={i} className={i < locked ? "lock" : ""}>
          {c}
        </span>
      ))}
    </div>
  );
}

export type CardScene = "physics" | "aim" | "room" | "solo" | "drone" | "radar" | "board" | "weapons" | "hull";

export function CardArt({ scene }: { scene: CardScene }) {
  switch (scene) {
    case "physics":
      return (
        <svg className="cart cart-physics" viewBox="0 0 360 150" aria-hidden="true" focusable="false">
          <path id="traj-physics" d="M10 120 C 90 120, 110 30, 190 40 S 300 120, 350 70" className="traj" />
          <g className="thrust">
            <path d="M24 96 l-14 6 14 6" />
            <path d="M24 108 l-20 0" />
          </g>
          <circle cx="190" cy="40" r="3.5" className="peak" />
          <path className="ship-dot" d="M10 0 L-8 8 L-4 0 L-8 -8 Z">
            {!prefersReducedMotion() && (
              <animateMotion dur="4.5s" repeatCount="indefinite" rotate="auto">
                <mpath href="#traj-physics" />
              </animateMotion>
            )}
          </path>
        </svg>
      );
    case "aim": {
      const rm = prefersReducedMotion();
      return (
        <svg className="cart cart-aim" viewBox="0 0 360 150" aria-hidden="true" focusable="false">
          <path id="traj-aim" d="M30 120 C 110 10, 250 10, 330 120" className="traj" />
          <circle r="9" className="tgt" transform={rm ? "translate(180 40)" : undefined}>
            {!rm && (
              <animateMotion dur="4s" repeatCount="indefinite">
                <mpath href="#traj-aim" />
              </animateMotion>
            )}
          </circle>
          <g className="lead" transform={rm ? "translate(215 46)" : undefined}>
            <circle r="17" />
            <path d="M-26 0 h10 M16 0 h10 M0 -26 v10 M0 16 v10" />
            {!rm && (
              <animateMotion dur="4s" begin="-0.45s" repeatCount="indefinite">
                <mpath href="#traj-aim" />
              </animateMotion>
            )}
          </g>
        </svg>
      );
    }
    case "room":
      return <CodeRoll />;
    case "solo":
    case "drone":
      return (
        <svg className="cart cart-drone" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <g className="drone">
            <rect x="34" y="40" width="52" height="40" rx="10" />
            <path d="M60 40 V22 M50 22 H70 M34 60 H16 M86 60 H104" />
            <circle cx="50" cy="60" r="4.5" className="eye" />
            <circle cx="70" cy="60" r="4.5" className="eye" />
          </g>
          <circle cx="60" cy="60" r="50" className="lockring" />
        </svg>
      );
    case "radar":
      return <RadarArt className="cart cart-radar" />;
    case "weapons":
      return (
        <svg className="cart cart-weapons" viewBox="0 0 160 90" aria-hidden="true" focusable="false">
          <line className="w-laser" x1="6" y1="18" x2="154" y2="18" />
          <g className="w-cannon">
            <circle cx="10" cy="45" r="3.2" />
            <circle cx="30" cy="45" r="3.2" />
            <circle cx="50" cy="45" r="3.2" />
            <circle cx="70" cy="45" r="3.2" />
            <circle cx="90" cy="45" r="3.2" />
            <circle cx="110" cy="45" r="3.2" />
          </g>
          <circle className="w-plasma" cx="30" cy="74" r="9" />
        </svg>
      );
    case "hull":
      return (
        <svg className="cart cart-hull" viewBox="0 0 160 70" aria-hidden="true" focusable="false">
          <rect className="h-track" x="4" y="10" width="152" height="16" rx="8" />
          <rect className="h-shield" x="4" y="10" width="152" height="16" rx="8" />
          <rect className="h-track" x="4" y="42" width="152" height="16" rx="8" />
          <rect className="h-hull" x="4" y="42" width="152" height="16" rx="8" />
        </svg>
      );
    case "board":
      return (
        <svg className="cart cart-board" viewBox="0 0 120 90" aria-hidden="true" focusable="false">
          <rect className="bar b1" x="8" y="40" width="28" height="46" rx="4" />
          <rect className="bar b2" x="46" y="14" width="28" height="72" rx="4" />
          <rect className="bar b3" x="84" y="56" width="28" height="30" rx="4" />
        </svg>
      );
  }
}

/* ───────────────────────── flight-progress HUD ───────────────────────── */

export function FlightHud({ items, active }: { items: Array<{ id: string; label: string }>; active: string }) {
  const [ticks, setTicks] = useState<number[]>(() => items.map((_, i) => i / Math.max(1, items.length - 1)));

  useEffect(() => {
    const measure = () => {
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setTicks(
        items.map((it) => {
          const el = document.getElementById(it.id);
          if (!el) return 0;
          const top = el.getBoundingClientRect().top + window.scrollY;
          return Math.min(1, Math.max(0, top / max));
        }),
      );
    };
    measure();
    window.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => {
      window.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, [items]);

  return (
    <nav className="flight" aria-label="Page progress">
      <div className="track">
        <i className="trail" />
        <svg className="marker" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 2 L19 20 L12 16 L5 20 Z" />
        </svg>
        {items.map((it, i) => (
          <a
            key={it.id}
            href={`#${it.id}`}
            className={`tick ${active === it.id ? "on" : ""}`}
            style={{ top: `${ticks[i] * 100}%` }}
            aria-label={it.label}
          >
            <span>{it.label}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}
