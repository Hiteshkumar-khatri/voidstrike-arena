import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: "/opt/ms-playwright/chromium-1247/chrome-linux64/chrome",
  headless: false,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
});
const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("[console]", m.type(), m.text().slice(0, 200)); });
p.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
await p.goto("http://localhost:3000");
await p.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 15000 });
await p.fill("input.ui-input", "DbgHost");
await p.click("text=CREATE ROOM");
await p.waitForTimeout(4000);
console.log("error toast:", await p.locator(".ui-error").textContent().catch(() => "(none)"));
console.log("code chip:", await p.locator(".code-chip").textContent().catch(() => "(none)"));
console.log("url:", p.url());
await p.screenshot({ path: "/tmp/vs-shots/dbg.png" });
await browser.close();
