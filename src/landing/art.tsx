/**
 * art.tsx — original SVG illustrations for the Voidstrike Arena landing page.
 * Everything here is hand-drawn for this project (ships, rocks, radar, pickups, bolts).
 */

import type { CSSProperties } from "react";

/** Delta-wing fighter, nose up. Colors come from CSS vars so it can be re-tinted. */
export function ShipArt({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 220 240" role="img" aria-label="Fighter ship" focusable="false">
      <defs>
        <linearGradient id="sh-hull" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4fff9" />
          <stop offset="0.55" stopColor="#8df0c1" />
          <stop offset="1" stopColor="#2a8f70" />
        </linearGradient>
        <linearGradient id="sh-wing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1c2a4a" />
          <stop offset="1" stopColor="#0a1124" />
        </linearGradient>
        <radialGradient id="sh-glow" cx="0.5" cy="0" r="1">
          <stop offset="0" stopColor="#bffff0" stopOpacity="0.95" />
          <stop offset="0.4" stopColor="#4dffc0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#4dffc0" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* engine flames */}
      <g className="flame">
        <ellipse cx="86" cy="206" rx="9" ry="30" fill="url(#sh-glow)" />
        <ellipse cx="134" cy="206" rx="9" ry="30" fill="url(#sh-glow)" />
        <ellipse cx="110" cy="214" rx="6" ry="26" fill="url(#sh-glow)" />
      </g>
      {/* wings */}
      <path d="M110 40 L196 176 L206 210 L150 196 L128 160 L110 150 L92 160 L70 196 L14 210 L24 176 Z" fill="url(#sh-wing)" stroke="#8df0c1" strokeWidth="2" strokeLinejoin="round" />
      <path d="M24 176 L70 150 M196 176 L150 150" stroke="#8df0c1" strokeOpacity="0.5" strokeWidth="1.5" />
      {/* wing tips */}
      <path d="M14 210 L24 176 L36 196 Z M206 210 L196 176 L184 196 Z" fill="#ff6a6a" />
      {/* fuselage */}
      <path d="M110 6 L132 74 L138 176 L122 198 L110 190 L98 198 L82 176 L88 74 Z" fill="url(#sh-hull)" stroke="#05070f" strokeWidth="2" strokeLinejoin="round" />
      <path d="M110 6 L110 190" stroke="#05070f" strokeOpacity="0.25" strokeWidth="2" />
      {/* cockpit */}
      <path d="M110 58 L121 96 L110 112 L99 96 Z" fill="#0a1124" stroke="#05070f" strokeWidth="1.5" />
      <path d="M110 64 L116 90 L110 98 Z" fill="#7be8ff" fillOpacity="0.7" />
      {/* cannons */}
      <rect x="60" y="120" width="5" height="46" rx="2.5" fill="#cfe0ff" />
      <rect x="155" y="120" width="5" height="46" rx="2.5" fill="#cfe0ff" />
    </svg>
  );
}

/** Lumpy asteroid with craters. `seed` shifts the outline so repeated rocks differ. */
export function AsteroidArt({ seed = 0, className, style }: { seed?: number; className?: string; style?: CSSProperties }) {
  const shapes = [
    "M60 6 L104 22 L118 62 L102 104 L62 116 L22 100 L6 58 L26 20 Z",
    "M64 4 L112 30 L114 74 L90 112 L48 114 L10 84 L12 36 Z",
    "M54 8 L96 14 L120 52 L108 96 L70 118 L28 108 L8 64 L22 26 Z",
  ];
  const d = shapes[Math.abs(seed) % shapes.length];
  return (
    <svg className={className} style={style} viewBox="0 0 124 124" aria-hidden="true" focusable="false">
      <path d={d} fill="#1a2440" stroke="#5b79c9" strokeWidth="2" strokeLinejoin="round" />
      <path d="M60 6 L40 40 L22 100 M104 22 L70 50 L62 116" stroke="#5b79c9" strokeOpacity="0.28" strokeWidth="2" fill="none" />
      <ellipse cx="46" cy="46" rx="11" ry="8" fill="#0d1428" stroke="#5b79c9" strokeOpacity="0.6" strokeWidth="1.5" />
      <ellipse cx="82" cy="74" rx="14" ry="10" fill="#0d1428" stroke="#5b79c9" strokeOpacity="0.6" strokeWidth="1.5" />
      <ellipse cx="52" cy="88" rx="6" ry="5" fill="#0d1428" stroke="#5b79c9" strokeOpacity="0.6" strokeWidth="1.5" />
    </svg>
  );
}

/** Radar: rings, sweep, blips. Pure SVG; the sweep is rotated by CSS. */
export function RadarArt({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 240 240" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="rd-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8df0c1" stopOpacity="0" />
          <stop offset="1" stopColor="#8df0c1" stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="120" r="112" fill="rgba(8,18,16,0.55)" stroke="#8df0c1" strokeOpacity="0.5" strokeWidth="2" />
      <circle cx="120" cy="120" r="76" fill="none" stroke="#8df0c1" strokeOpacity="0.3" strokeWidth="1.5" />
      <circle cx="120" cy="120" r="38" fill="none" stroke="#8df0c1" strokeOpacity="0.3" strokeWidth="1.5" />
      <path d="M120 8 V232 M8 120 H232" stroke="#8df0c1" strokeOpacity="0.25" strokeWidth="1.5" />
      <g className="radar-sweep">
        <path d="M120 120 L232 120 A112 112 0 0 0 200 41 Z" fill="url(#rd-sweep)" />
        <path d="M120 120 L232 120" stroke="#8df0c1" strokeWidth="2" />
      </g>
      <g className="radar-blips">
        <circle cx="168" cy="84" r="5" fill="#ff6a6a" />
        <circle cx="76" cy="150" r="5" fill="#ff6a6a" />
        <circle cx="150" cy="170" r="5" fill="#ff6a6a" />
        <path d="M168 84 v-12 M76 150 v12" stroke="#ff6a6a" strokeOpacity="0.6" strokeWidth="1.5" />
      </g>
      <path d="M120 112 L127 128 L120 124 L113 128 Z" fill="#8df0c1" />
    </svg>
  );
}

/** A single laser bolt (vertical capsule with a glow). */
export function BoltArt({ className, style, heavy }: { className?: string; style?: CSSProperties; heavy?: boolean }) {
  return (
    <svg className={className} style={style} viewBox="0 0 12 70" aria-hidden="true" focusable="false">
      <rect x={heavy ? 1 : 3} y="2" width={heavy ? 10 : 6} height="66" rx="3" fill={heavy ? "#ffb35c" : "#8df0c1"} />
      <rect x={heavy ? 4 : 4.5} y="2" width={heavy ? 4 : 3} height="40" rx="1.5" fill="#ffffff" fillOpacity="0.9" />
    </svg>
  );
}

export type PickupKind = "repair" | "overcharge" | "shield";

/** The three pickups that exist in the arena. */
export function PickupArt({ kind, className }: { kind: PickupKind; className?: string }) {
  const color = kind === "repair" ? "#5dff9a" : kind === "overcharge" ? "#ffb35c" : "#6fb4ff";
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r="44" fill="none" stroke={color} strokeWidth="3" strokeDasharray="10 8" className="pickup-ring" />
      <circle cx="50" cy="50" r="32" fill="rgba(5,7,15,0.7)" stroke={color} strokeWidth="2.5" />
      {kind === "repair" && <path d="M42 30 h16 v12 h12 v16 h-12 v12 h-16 v-12 h-12 v-16 h12 Z" fill={color} />}
      {kind === "overcharge" && <path d="M56 24 L36 54 H50 L44 78 L66 44 H52 Z" fill={color} />}
      {kind === "shield" && (
        <path d="M50 24 L72 32 V50 C72 64 62 72 50 78 C38 72 28 64 28 50 V32 Z" fill="none" stroke={color} strokeWidth="5" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/** Small icons for the feature cards. */
export function IconArt({ name }: { name: "physics" | "room" | "solo" | "drone" | "aim" | "radar" | "board" | "weapons" | "hull" }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true" focusable="false">
      {name === "physics" && (
        <g {...p}>
          <path d="M6 34 C16 34 18 14 28 14 S36 30 42 30" />
          <path d="M36 24 L42 30 L34 34" />
        </g>
      )}
      {name === "room" && (
        <g {...p}>
          <rect x="6" y="12" width="36" height="24" rx="5" />
          <path d="M14 22 h4 M22 22 h4 M30 22 h4 M14 29 h20" />
        </g>
      )}
      {name === "solo" && (
        <g {...p}>
          <path d="M24 6 L34 30 L24 26 L14 30 Z" />
          <path d="M24 34 v8" />
        </g>
      )}
      {name === "drone" && (
        <g {...p}>
          <rect x="14" y="16" width="20" height="16" rx="4" />
          <path d="M24 16 v-8 M20 8 h8 M14 24 h-6 M34 24 h6" />
          <circle cx="20" cy="24" r="1.5" />
          <circle cx="28" cy="24" r="1.5" />
        </g>
      )}
      {name === "aim" && (
        <g {...p}>
          <circle cx="24" cy="24" r="12" />
          <path d="M24 6 v8 M24 34 v8 M6 24 h8 M34 24 h8" />
        </g>
      )}
      {name === "radar" && (
        <g {...p}>
          <circle cx="24" cy="24" r="17" />
          <circle cx="24" cy="24" r="8" />
          <path d="M24 24 L38 14" />
        </g>
      )}
      {name === "weapons" && (
        <g {...p}>
          <path d="M6 14 h36" />
          <path d="M8 24 h4 M18 24 h4 M28 24 h4 M38 24 h4" />
          <circle cx="16" cy="36" r="5" />
        </g>
      )}
      {name === "hull" && (
        <g {...p}>
          <path d="M24 6 L40 12 V26 C40 36 32 42 24 45 C16 42 8 36 8 26 V12 Z" />
        </g>
      )}
      {name === "board" && (
        <g {...p}>
          <path d="M8 40 V26 h10 V40 M18 40 V12 h12 V40 M30 40 V30 h10 V40" />
        </g>
      )}
    </svg>
  );
}

/** Wordmark glyph: a tiny ship in a ring. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <circle cx="20" cy="20" r="18" fill="none" stroke="#8df0c1" strokeWidth="2.5" />
      <path d="M20 8 L27 28 L20 24 L13 28 Z" fill="#8df0c1" />
    </svg>
  );
}
