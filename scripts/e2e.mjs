/** e2e.mjs — real-browser verification: menu → solo → 2-player room match. */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = "http://localhost:3000";
const shots = "/tmp/vs-shots";
fs.mkdirSync(shots, { recursive: true });

const errors = { a: [], b: [] };
function watch(page, key) {
  page.on("console", (m) => {
    if (m.type() === "error") errors[key].push(m.text());
  });
  page.on("pageerror", (e) => errors[key].push(String(e)));
}

const browser = await chromium.launch({
  executablePath: "/opt/ms-playwright/chromium-1247/chrome-linux64/chrome",
  headless: false, // WebGL needs headed mode under Xvfb in this sandbox
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--window-size=1300,860",
  ],
});

function log(...args) {
  console.log("[e2e]", ...args);
}

// ── WebGL renderer string ──
{
  const page = await browser.newPage();
  await page.goto(BASE);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  log("WebGL renderer:", renderer);
  await page.close();
}

// ── 1. menu renders, zero console errors ──
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const A = await ctxA.newPage();
watch(A, "a");
await A.goto(BASE);
await A.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 15000 });
await A.waitForTimeout(1500);
await A.screenshot({ path: `${shots}/1-menu.png` });
log("menu ok");

// ── 2. solo match: countdown → live → W moves the ship ──
await A.fill("input.ui-input", "AceTester");
await A.click("button.ui-btn.primary >> nth=0"); // DEPLOY SOLO
await A.waitForTimeout(1200);
await A.screenshot({ path: `${shots}/2-countdown.png` });
await A.waitForFunction(
  () => !document.querySelector(".hud-timer")?.textContent?.includes("3:00") || document.querySelector(".hud-message.show"),
  null,
  { timeout: 10000 },
).catch(() => {});
await A.waitForTimeout(3500); // countdown
const p0 = await A.evaluate(() => window.__gameProbe());
await A.keyboard.down("w");
await A.waitForTimeout(1200);
await A.keyboard.up("w");
const p1 = await A.evaluate(() => window.__gameProbe());
const moved = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
log(`solo live; W moved ship ${moved.toFixed(1)} units (expect >20)`);
if (moved < 20) throw new Error("ship did not move with W");
await A.waitForTimeout(2500); // bots fighting
await A.screenshot({ path: `${shots}/3-solo-live.png` });

// leave solo back to menu
await A.keyboard.press("Escape").catch(() => {});
await ctxA.close();

// ── 3. multiplayer: A creates, B joins, fight ──
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const A2 = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const B = await ctxB.newPage();
watch(A2, "a");
watch(B, "b");

await A2.goto(BASE);
await A2.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 15000 });
await A2.fill("input.ui-input", "HostPilot");
await A2.click("text=CREATE ROOM");
await A2.waitForSelector(".code-chip", { timeout: 8000 });
const code = (await A2.textContent(".code-chip")).trim().slice(0, 4);
log("room code:", code);

await B.goto(BASE);
await B.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 15000 });
await B.fill("input.ui-input", "GuestPilot");
await B.click("text=JOIN ROOM");
await B.fill("input.ui-input.code", code);
await B.click("button.ui-btn.primary:has-text('JOIN')");
await B.waitForSelector(".code-chip", { timeout: 8000 });
log("B joined room");

// host adds a bot and starts
await A2.click("text=+ ADD DRONE");
await A2.waitForTimeout(400);
await A2.click("text=▶ START MATCH");
await A2.waitForTimeout(4000); // countdown

const hudA = await A2.locator(".hud-timer").isVisible();
const hudB = await B.locator(".hud-timer").isVisible();
log("HUD visible A:", hudA, "B:", hudB);
if (!hudA || !hudB) throw new Error("HUD not visible on both clients");

// both fly
await A2.keyboard.down("w");
await B.keyboard.down("w");
await A2.waitForTimeout(1500);
await A2.keyboard.up("w");
await B.keyboard.up("w");
await A2.waitForTimeout(2000);
await A2.screenshot({ path: `${shots}/4-mp-host.png` });
await B.screenshot({ path: `${shots}/5-mp-guest.png` });

// both should see 3 ships (2 players + 1 bot) eventually — count via probe? check killfeed/scoreboard presence is enough
const scoreA = await A2.textContent(".hud-kd");
const scoreB = await B.textContent(".hud-kd");
log("scores:", scoreA, "|", scoreB);

log("console errors A:", errors.a.length, errors.a.slice(0, 5));
log("console errors B:", errors.b.length, errors.b.slice(0, 5));

await browser.close();
const bad = errors.a.length + errors.b.length;
if (bad > 0) {
  console.error("E2E FAILED — console errors present");
  process.exit(1);
}
console.log("E2E OK");
