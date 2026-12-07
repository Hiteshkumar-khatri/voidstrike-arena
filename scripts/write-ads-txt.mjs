// Runs after `vite build`: writes dist/public/ads.txt when VITE_ADSENSE_CLIENT (ca-pub-...) is set.
// AdSense requires this file at the root of your domain (https://yourdomain/ads.txt).
import fs from "node:fs";
import path from "node:path";

const client = (process.env.VITE_ADSENSE_CLIENT || "").trim();
const m = /^ca-(pub-\d{6,})$/.exec(client);
if (!m) {
  console.log("[ads] VITE_ADSENSE_CLIENT not set — no ads.txt written (ads are off).");
} else {
  const dir = path.resolve("dist/public");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ads.txt"), `google.com, ${m[1]}, DIRECT, f08c47fec0942fa0\n`);
  console.log(`[ads] wrote dist/public/ads.txt for ${m[1]}`);
}
