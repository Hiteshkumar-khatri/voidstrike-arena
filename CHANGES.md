# Voidstrike Arena v2 — changes

## Bugs fixed
- **W pushed the ship backwards** (thrust was on +Z, nose/bolts on -Z). Bots had the same sign error, so they flew at 55% power and fled when far away. Both fixed.
- Client prediction ignored asteroids and replayed inputs on top of already-advanced velocity → rubber-banding online. Now it runs the same collision code as the server and resets to the server state before replaying.
- Ship-vs-ship bump damage fired when ships were *separating* (wrong sign). Now real momentum-conserving collisions.

## Physics (contracts/physics.ts, shared by server + client)
- Quadratic + linear drag: top speed comes from thrust vs drag (~55 m/s, ~77 boosted), not a hard clamp.
- Flight assist (inertial dampeners): drift is killed on axes you aren't thrusting; ship grips where it points.
- Angular limit (6.5 rad/s) enforced by the server → ship has weight, aim can't teleport.
- 60 Hz substeps with collisions per substep (server 30 Hz and client 60 Hz now match exactly; no tunneling at boost speed).
- Impulse collisions between ships; asteroid impacts also shake the camera.

## Camera / visuals
- Chase camera pulled back (readable ship), spring follow, speed-based FOV, exact ship orientation (crosshair = real aim).
- Ship banks into turns and strafes; engine glow no longer blows out the screen.

## HUD
- Icon health / shield / boost bars with values, speedometer.
- Keycap control legend (bottom right) — keys light up as you press them. H hides/shows it. Also on the main menu.
- Enemy brackets with name + distance, lead-aim indicator on the locked target, off-screen edge arrows.
- Hold TAB for the scoreboard. Radar shows height cues.

## Dev-mode fix
- `npm run dev`: the game WebSocket now starts with Vite and shares the page port (ws://localhost:3000/ws). Before, it ran on :3001 and only started after the first /api request, so creating a room could fail.

## Room / spawn fixes (found by testing in a real headless browser)
- Creating or joining a room never switched to the lobby screen, so the room code was never shown. Fixed.
- `quat.fromYawPitch` had X/Y swapped (yaw pitched the ship) and `spawnYaw` faced ships away from the center. Ships now spawn facing the arena and bots aim correctly (~6x more bot kills in the test match).

## Aim + movement update
- Aim settings (menu sliders, saved): sensitivity, aim assist, invert Y. In a match: [ ] sensitivity, I invert, K cycles assist (off/low/medium/high).
- Soft aim assist (src/game/aimassist.ts): eases aim toward the enemy lead point inside a small cone + slows the mouse slightly near a target. Never overshoots, fades out at the cone edge; the server still limits turn rate.
- Lead indicator: bigger ring colored by bolt travel time (green/yellow/orange), dashed line from target to lead point, pulses white when your crosshair is on it, shows distance and travel time. Dashed = out of range.
- Movement: S is now a real brake (55 m/s to a stop in ~0.5s), boosting makes the ship heavier to steer (turn rate x0.78), speed streaks show motion (src/game/dust.ts).
- Hotkeys no longer fire while typing your name or a room code.

## Menu + leaderboard
- Main menu reorganized: PLAY panel (callsign, difficulty, solo, create/join side by side) and a tabbed side panel (TOP PILOTS / SETTINGS / CONTROLS).
- Top Pilots now works with no setup: without DATABASE_URL, stats are saved to data/leaderboard.json (kept between restarts). With DATABASE_URL it still uses MySQL.

## Bot difficulty (Low / Medium / High)
- Menu: pick AI difficulty before DEPLOY SOLO / CREATE ROOM (remembered). Lobby: host can change it before launch.
- LOW: 3 drones, slow turning, poor aim/lead, short bursts, close range only, no boost, half damage.
- MEDIUM: 4 drones, moderate aim and turning, 80% damage.
- HIGH: 5 drones, same as the old behaviour.

## Asteroids
- Rebuilt as detailed rocks: irregular potato shapes, flat fractured faces, impact craters with raised rims, smooth shading, baked darker crater floors and lighter high ground, and several rock colours (grey / dark / brownish / charcoal).
- Big and medium rocks use a high-detail mesh, small ones a lighter mesh. Collision sizes are unchanged.
- Lighting: stronger sun, darker shadow sides, less blue glow.

## Sound (rewritten)
- Weapons: pulse-cannon crack + energy sweep + chest thump (slight random pitch each shot); overcharge shots are heavier.
- Getting hit: hull = metal crunch + thud (no more "boing"); shield = electrical crackle + falling hum.
- Explosions: crack, deep boom, sub-bass, rumbling debris and a long space reverb tail.
- Boost: real engine rumble (filtered noise) instead of a buzzing tone; boost kick is a whoosh.
- Countdown = radar blips, win = slow cinematic swell (no more jingle), lose = power-down drone, spawn = warp-in whoosh.
- Added a compressor so rapid fire and explosions never clip, and per-sound level balancing.

## Weapons + visibility
- 3 weapons with the same damage per second, different handling: PULSE LASER (fast, straight, long range), AUTOCANNON (rapid, spread, close range), PLASMA CANNON (slow, big hitbox).
- Pick with keys 1/2/3 or by clicking the cards: at match start (countdown) and while waiting to respawn. No pick = keep your last weapon. Bots pick a random weapon each life.
- Respawn wait is now 5 s, countdown 5 s.
- Aim marker, aim assist and range follow the weapon you use. Each weapon has its own bolt look and sound.
- Enemies: brighter vivid ship colours, bigger glowing wing/fin lights, engine glow, a far-away beacon dot, longer exhaust trails, bigger markers/arrows, bigger radar blips; rocks slightly darker.

## Weapons are always visible
- Main menu: WEAPON picker (Laser / Cannon / Plasma) under the difficulty, remembered.
- In a match: three small weapon slots at the bottom-left (keys 1/2/3), the weapon you are using is highlighted.
- At match start and on the death screen they open into the full cards so you can pick.

## v9
- REMATCH fixed: the results panel now closes when the host starts the new match (it was staying on top of the new countdown).
- Radar rebuilt: shows contacts relative to your ship's full orientation (nose = up on the radar, right = right), height stalks for above/below, 240 m range, bigger radar.
- Health reduced: shield 40 + hull 60 (was 60 + 100). Crash damage cap 42 -> 28, repair pickup +30.
- Weapon visuals: layered glowing laser beam, orange cannon tracers with spark trail, pulsing plasma orb with spinning ring + sparkle trail, muzzle sparks, per-weapon impact bursts.

## v10
- Spawn fix: every (re)spawn now picks the safest of 40 candidate spots — farthest from all living ships and with clear space (no rocks). Test with 8 ships: closest spawn went from 8.8 m to 109 m. At match start ships are placed one by one, each avoiding the ones already placed.

## v11 — touchpad / laptop play
- Arrow keys now steer (left/right = turn, up/down = pitch) and work TOGETHER with the mouse/touchpad. They ease in for fine aim and reach full speed after ~0.3 s. Settings: "Arrow-key turn" speed.
- Bug fix: held keys are no longer forgotten when the window loses focus or the mouse lock drops — the keyboard's auto-repeat re-registers a key you are still holding (before, you had to release and press again, which looked like "tap 2-3 times to start moving").
- Taking control back: any key press (or a click) re-captures the mouse; if Chrome refuses, the game retries (up to 3 times).
- Settings: "Smoothing" (evens out jittery touchpad movement, no lost motion) and "Mouse click fires" (turn off so touchpad taps never fire — Space always fires).
- Controls legend shows the arrow keys.

## v12 — ready for Render
- render.yaml (Blueprint): Node 22, Singapore region, build `npm ci --include=dev && npm run build`, start `npm start`, health check `/healthz`.
- Server no longer requires DATABASE_URL / APP_ID / APP_SECRET to start in production (scores use a local file unless DATABASE_URL is set; DATA_DIR can point the file at a persistent disk).
- Tested from a clean copy: npm ci → build → start with PORT: page, /healthz, WebSocket game session, score saving all work.
- DEPLOY.md: step-by-step guide without git.

## v12 + website
- New landing site at `/` (React, no game code touched): boot intro, shootable hero, hyperspace jump into `/play`, match-spec gauges, feature cards, controls legend that lights up with real key presses, leaderboard, searchable FAQ, optional synthesized sound effects (off by default).
- `/play` is the original game page, restyled (`src/landing/play.css`) with a "Back to site" link. `/play?code=ABCD` opens the Join row with the code filled in.
- Phones/tablets without a mouse get a "this game needs a keyboard and mouse" notice instead of the warp jump.
- Only these existing files were edited: `src/App.tsx` (routes), `src/main.tsx` (self-hosted fonts), `src/pages/Home.tsx` (back link, `?code=`, stylesheet), `src/index.css` (loader), `index.html` (meta, zoomable viewport), `package.json` / lockfile (three `@fontsource` packages).
- Not modified: `api/`, `contracts/`, `db/`, `scripts/`, `vite.config.ts`, everything in `src/game/`.

## v13 — ads (landing page only)
- `AdSlot` fills the two reserved landing-page spots with Google AdSense units; hidden and script-free until `VITE_ADSENSE_CLIENT` is set (see ADS.md). `/play` never shows ads.
- Consent notice (personalised / non-personalised) — ads load only after the visitor chooses.
- `/privacy` page, footer link, and `ads.txt` generated at build time from the publisher ID (`scripts/write-ads-txt.mjs`).
- Tested both ways from a clean build: ads off = no banner/scripts/ads.txt; ads on = notice, two units, non-personalised flag, ads.txt, none on /play.
