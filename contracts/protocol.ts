/**
 * protocol.ts — WebSocket message contract between client and game server.
 */

import type { Quat, V3 } from "./math";

// ── client → server ────────────────────────────────────────────────
import type { WeaponId } from "./weapons";

export type Difficulty = "low" | "medium" | "high";
export const DIFFICULTIES: Difficulty[] = ["low", "medium", "high"];

export type ClientMsg =
  | { t: "create"; name: string; solo?: boolean; difficulty?: Difficulty }
  | { t: "join"; code: string; name: string }
  | { t: "leave" }
  | { t: "start" } // host only: lobby → countdown
  | { t: "addBot" } // host only
  | { t: "removeBot" } // host only
  | { t: "setDifficulty"; difficulty: Difficulty } // host only, lobby only
  | { t: "weapon"; weapon: WeaponId } // applies at the next (re)spawn
  | { t: "input"; seq: number; t3: [number, number, number]; q: Quat; boost: boolean; fire: boolean }
  | { t: "pong"; ts: number };

// ── server → client ────────────────────────────────────────────────

export interface PlayerInfo {
  id: string;
  name: string;
  kills: number;
  deaths: number;
  isBot: boolean;
  host: boolean;
  /** false once the player disconnected (ghost row until match end) */
  connected: boolean;
}

export type RoomPhase = "lobby" | "countdown" | "live" | "ended";

export interface RoomInfo {
  code: string;
  phase: RoomPhase;
  /** epoch ms when the current phase ends (countdown → live, live → ended) */
  phaseEndsAt: number;
  players: PlayerInfo[];
  seed: number;
  /** duration of a live match in seconds */
  matchLength: number;
  killTarget: number;
  /** AI drone skill level */
  difficulty: Difficulty;
}

export interface ShipSnap {
  id: string;
  pos: V3;
  vel: V3;
  q: Quat;
  /** last processed input seq (for reconciliation) */
  ack: number;
  boost: number;
  shield: number;
  hull: number;
  alive: boolean;
  boosting: boolean;
  overchargeUntil: number; // epoch ms, 0 = none
  /** epoch ms when the ship respawns (0 while alive) */
  respawnAt: number;
}

export interface BoltSnap {
  id: number;
  pos: V3;
  heavy: boolean;
  /** weapon index (weapons.ts WEAPON_ORDER) */
  w: number;
}

export interface PickupSnap {
  id: number;
  kind: "repair" | "overcharge" | "shield";
  pos: V3;
}

export type ServerMsg =
  | { t: "welcome"; playerId: string; room: RoomInfo }
  | { t: "error"; code: string; message: string }
  | { t: "room"; room: RoomInfo } // full room refresh (lobby/phase changes)
  | { t: "countdown"; endsAt: number }
  | {
      t: "snap";
      now: number;
      ships: ShipSnap[];
      bolts: BoltSnap[];
      pickups: PickupSnap[];
      /** epoch ms of match end while live */
      endsAt: number;
    }
  | { t: "event"; kind: "kill"; killer: string; victim: string; streak?: number }
  | { t: "event"; kind: "hit"; victim: string; amount: number; shield: boolean; by?: string }
  | { t: "event"; kind: "pickup"; player: string; kind2: PickupSnap["kind"] }
  | { t: "event"; kind: "spawn"; player: string }
  | { t: "ended"; results: PlayerInfo[]; reason: "time" | "killTarget"; winner: string }
  | { t: "ping"; ts: number }
  | { t: "pong"; ts: number };

export const WS_PATH = "/ws";
