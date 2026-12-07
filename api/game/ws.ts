/**
 * ws.ts — real-time game transport. One WebSocket per client, JSON messages
 * per contracts/protocol.ts.
 *
 * Two deployment shapes, same message handler:
 *  - production: attached to the Hono HTTP server's "upgrade" event (path /ws)
 *  - dev (vite middleware, no HTTP server handle): standalone server on port 3001
 */

import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { ServerType } from "@hono/node-server";
import { roomManager } from "./rooms";
import { Room, isAlive } from "./sim";
import { isWeaponId } from "@contracts/weapons";
import { DIFFICULTIES, type ClientMsg, type Difficulty, type ServerMsg } from "@contracts/protocol";

export const DEV_WS_PORT = 3001;

const TICK_MS = 1000 / 30;

interface Session {
  ws: WebSocket;
  id: string;
  room: Room | null;
}

const sessions = new Map<string, Session>(); // playerId → session
let loopStarted = false;

export function attachGameServer(server: ServerType): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = req.url?.split("?")[0] ?? "";
    if (path !== "/ws") return; // not ours — leave for other handlers
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => onConnection(ws));
  ensureLoop();
}

export function startStandaloneGameServer(port: number = DEV_WS_PORT): void {
  const wss = new WebSocketServer({ port });
  wss.on("connection", (ws) => onConnection(ws));
  ensureLoop();
  console.log(`[game] dev WebSocket server on :${port}`);
}

function onConnection(ws: WebSocket): void {
  const id = crypto.randomUUID();
  const session: Session = { ws, id, room: null };
  sessions.set(id, session);

  ws.on("message", (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw)) as ClientMsg;
    } catch {
      return;
    }
    try {
      handleMessage(session, msg);
    } catch (err) {
      console.error("[game] message handler error", err);
    }
  });

  ws.on("close", () => {
    leaveRoom(session);
    sessions.delete(id);
  });
  ws.on("error", () => {
    leaveRoom(session);
    sessions.delete(id);
  });
}

function handleMessage(s: Session, msg: ClientMsg): void {
  switch (msg.t) {
    case "create": {
      leaveRoom(s);
      const diff: Difficulty = DIFFICULTIES.includes(msg.difficulty as Difficulty) ? (msg.difficulty as Difficulty) : "medium";
      const room = roomManager.create(!!msg.solo, diff);
      const p = room.addPlayer(s.id, msg.name, false);
      s.room = room;
      send(s, { t: "welcome", playerId: s.id, room: room.roomInfo() });
      room.notifyChange();
      if (msg.solo) room.start(Date.now()); // solo: straight into the fight
      void p;
      break;
    }
    case "join": {
      leaveRoom(s);
      const room = roomManager.join(msg.code);
      if (!room) {
        send(s, { t: "error", code: "JOIN_FAILED", message: "Room not found, already in combat, or full." });
        return;
      }
      room.addPlayer(s.id, msg.name, false);
      s.room = room;
      send(s, { t: "welcome", playerId: s.id, room: room.roomInfo() });
      room.notifyChange();
      break;
    }
    case "leave": {
      leaveRoom(s);
      break;
    }
    case "start": {
      const p = s.room?.players.get(s.id);
      if (s.room && p?.host) s.room.start(Date.now());
      break;
    }
    case "addBot": {
      const p = s.room?.players.get(s.id);
      if (s.room && p?.host && s.room.phase === "lobby" && s.room.players.size < 8) {
        s.room.addPlayer(`bot-${crypto.randomUUID().slice(0, 8)}`, "Drone", true);
        s.room.notifyChange();
      }
      break;
    }
    case "weapon": {
      const p = s.room?.players.get(s.id);
      if (s.room && p && isWeaponId(msg.weapon)) s.room.setWeapon(p, msg.weapon);
      break;
    }
    case "setDifficulty": {
      const p = s.room?.players.get(s.id);
      if (s.room && p?.host && s.room.phase === "lobby" && DIFFICULTIES.includes(msg.difficulty)) {
        s.room.difficulty = msg.difficulty;
        s.room.notifyChange();
      }
      break;
    }
    case "removeBot": {
      const p = s.room?.players.get(s.id);
      if (s.room && p?.host && s.room.phase === "lobby") {
        const bot = [...s.room.players.values()].reverse().find((q) => q.isBot);
        if (bot) {
          s.room.removePlayer(bot.id);
          s.room.notifyChange();
        }
      }
      break;
    }
    case "input": {
      const room = s.room;
      const p = room?.players.get(s.id);
      if (!room || !p || !isAlive(p)) return;
      room.setInput(p, msg);
      break;
    }
    case "pong":
      break;
  }
}

function leaveRoom(s: Session): void {
  const room = s.room;
  if (!room) return;
  s.room = null;
  room.removePlayer(s.id);
  if (room.humanCount() === 0) {
    roomManager.rooms.delete(room.code);
  } else {
    room.notifyChange();
  }
}

function send(s: Session, msg: ServerMsg): void {
  if (s.ws.readyState !== WebSocket.OPEN) return;
  s.ws.send(JSON.stringify(msg));
}

function ensureLoop(): void {
  if (loopStarted) return;
  loopStarted = true;

  setInterval(() => {
    const now = Date.now();
    for (const room of roomManager.rooms.values()) {
      room.step(now, 1 / 30);
      const events = room.drainEvents();
      const snap = room.shouldSnap() && room.phase !== "lobby" ? room.snapshot(now) : null;
      for (const p of room.players.values()) {
        if (p.isBot) continue;
        const s = sessions.get(p.id);
        if (!s) continue;
        for (const e of events) send(s, e);
        if (snap) send(s, snap);
      }
    }
  }, TICK_MS);

  setInterval(() => roomManager.sweep(Date.now()), 30_000);

  setInterval(() => {
    const msg: ServerMsg = { t: "ping", ts: Date.now() };
    for (const s of sessions.values()) send(s, msg);
  }, 10_000);
}
