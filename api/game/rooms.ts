/**
 * rooms.ts — room registry: code generation, lookup, lifecycle sweep.
 * Transport (WebSocket) lives in ws.ts; this only manages Room objects.
 */

import { Room, BOT_TUNING } from "./sim";
import type { Difficulty } from "@contracts/protocol";
import { makeRng } from "@contracts/field";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I/O — unambiguous over voice chat

export class RoomManager {
  rooms = new Map<string, Room>();

  create(solo: boolean, difficulty: Difficulty = "medium"): Room {
    const code = this.freshCode();
    const seed = Math.floor(Math.random() * 2 ** 31);
    const room = new Room(code, seed);
    room.difficulty = difficulty;
    this.rooms.set(code, room);
    if (solo) {
      for (let i = 0; i < BOT_TUNING[difficulty].soloBots; i++) {
        const callsigns = ["Vex", "Rook", "Jinx", "Halo", "Nyx", "Zero", "Ash", "Flux"];
        room.addPlayer(`bot-${i}-${code}`, `${callsigns[i % callsigns.length]}-${i + 1}`, true);
      }
    }
    return room;
  }

  join(code: string): Room | null {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return null;
    if (room.phase === "live" || room.phase === "countdown") return null; // no mid-match joins
    if (room.players.size >= 8) return null;
    return room;
  }

  /** Periodic cleanup: rooms with no connected humans, or stale ended rooms. */
  sweep(now: number): void {
    for (const [code, room] of this.rooms) {
      if (room.humanCount() === 0) {
        this.rooms.delete(code);
        continue;
      }
      if (room.phase === "lobby" && now - room.createdAt > 60 * 60 * 1000) {
        this.rooms.delete(code);
      }
    }
  }

  private freshCode(): string {
    const rng = makeRng(Date.now() ^ (Math.random() * 2 ** 31));
    for (let tries = 0; tries < 100; tries++) {
      let code = "";
      for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    return `X${Date.now() % 1000}Z`;
  }
}

export const roomManager = new RoomManager();
