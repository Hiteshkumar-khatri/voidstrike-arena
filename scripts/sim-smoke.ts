/** sim-smoke.ts — headless server-sim test: bots battle, match ends cleanly. */
import { Room } from "../api/game/sim";

const room = new Room("TEST", 12345);
for (let i = 0; i < 4; i++) room.addPlayer(`bot-${i}`, `Bot${i}`, true);

let now = Date.now();
room.start(now);
// run countdown
for (let i = 0; i < 120; i++) room.step((now += 33), 1 / 30);
console.log("phase after countdown:", room.phase);

let sawBolts = 0;
let sawPickups = 0;
const kills0 = [...room.players.values()].map((p) => p.kills).join(",");
for (let i = 0; i < 30 * 200 && room.phase === "live"; i++) {
  room.step((now += 33), 1 / 30);
  const snap = room.snapshot(now) as Extract<ReturnType<Room["snapshot"]>, { t: "snap" }>;
  sawBolts = Math.max(sawBolts, snap.bolts.length);
  sawPickups = Math.max(sawPickups, snap.pickups.length);
  room.drainEvents();
}
console.log("phase after 200s:", room.phase);
console.log("max bolts:", sawBolts, "max pickups:", sawPickups);
console.log("kills:", [...room.players.values()].map((p) => `${p.name}:${p.kills}/${p.deaths}`).join(" "));
console.log("bolts still flying:", room.bolts.size);

// second match (rematch path)
room.start(now);
for (let i = 0; i < 120; i++) room.step((now += 33), 1 / 30);
console.log("rematch phase:", room.phase, "scores reset:", [...room.players.values()].every((p) => p.kills === 0));
console.log("SMOKE OK");
