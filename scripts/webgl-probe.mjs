import { chromium } from "playwright";
const exe = process.env.EXE || "/opt/ms-playwright/chromium-1247/chrome-linux64/chrome";
const headless = process.env.HEADED ? false : true;
const b = await chromium.launch({
  executablePath: exe,
  headless,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
});
const p = await b.newPage();
await p.goto("about:blank");
const info = await p.evaluate(() => {
  const c = document.createElement("canvas");
  const gl = c.getContext("webgl2") || c.getContext("webgl");
  if (!gl) return null;
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
});
console.log("webgl:", info);
await b.close();
