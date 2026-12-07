/** sim-debug.ts — quick engagement stats */
import { Room } from "../api/game/sim";
const room = new Room("TEST", 12345);
for (let i = 0; i < 4; i++) room.addPlayer(`bot-${i}`, `Bot${i}`, true);
let now = Date.now();
room.start(now);
for (let i = 0; i < 120; i++) room.step((now += 33), 1 / 30);
for (let i = 0; i < 30 * 90 && room.phase === "live"; i++) room.step((now += 33), 1 / 30);
console.log("stats:", JSON.stringify((room as any).stats));
console.log("dbg:", JSON.stringify((room as any).dbg));
const d=(room as any).dbg; console.log("avg dist:", (d.distSum/d.distN).toFixed(1));
console.log("final:", [...room.players.values()].map((p) => `${p.name} k${p.kills}/d${p.deaths}`).join(" | "));
