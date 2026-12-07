/**
 * weapons.ts — the three selectable weapons. Shared by the server (damage, spawning)
 * and the client (aim lead, visuals, sounds).
 *
 * Balance rule: every weapon has (about) the SAME damage per second when every shot lands.
 * They differ only in how easy that damage is to land:
 *   LASER   – fast, perfectly straight, thin      → best at long range, needs precise aim
 *   CANNON  – rapid small bullets with a spread    → best up close, wastes shots at range
 *   PLASMA  – slow, big shots with a large hitbox  → forgiving hits, but hard to lead
 */

export type WeaponId = "laser" | "cannon" | "plasma";
export const WEAPON_ORDER: WeaponId[] = ["laser", "cannon", "plasma"];

export interface WeaponDef {
  id: WeaponId;
  name: string;
  tagline: string;
  /** m/s relative to the shooter */
  speed: number;
  /** seconds of flight */
  life: number;
  /** bolt hit radius (m) — added to the target's ship radius */
  radius: number;
  /** seconds between shots */
  interval: number;
  /** damage per shot */
  damage: number;
  /** random cone half-angle in radians (0 = perfectly straight) */
  spread: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  laser: {
    id: "laser",
    name: "PULSE LASER",
    tagline: "Fast · straight · long range",
    speed: 330,
    life: 1.3,
    radius: 0.5,
    interval: 0.2,
    damage: 12.4, // 62 dps
    spread: 0,
  },
  cannon: {
    id: "cannon",
    name: "AUTOCANNON",
    tagline: "Rapid fire · spread · close range",
    speed: 210,
    life: 1.1,
    radius: 0.6,
    interval: 0.08,
    damage: 5, // 62.5 dps
    spread: 0.024,
  },
  plasma: {
    id: "plasma",
    name: "PLASMA CANNON",
    tagline: "Slow · big hitbox · heavy hits",
    speed: 125,
    life: 2.1,
    radius: 1.6,
    interval: 0.55,
    damage: 34, // 61.8 dps
    spread: 0,
  },
};

export const DEFAULT_WEAPON: WeaponId = "laser";

export function isWeaponId(v: unknown): v is WeaponId {
  return v === "laser" || v === "cannon" || v === "plasma";
}

export const weaponIndex = (id: WeaponId): number => WEAPON_ORDER.indexOf(id);
export const weaponFromIndex = (i: number): WeaponDef => WEAPONS[WEAPON_ORDER[i] ?? DEFAULT_WEAPON];
