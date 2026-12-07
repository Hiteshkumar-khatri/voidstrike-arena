# Put Voidstrike Arena online (Render) — no git needed

You need two free accounts: **GitHub** (stores the code) and **Render** (runs the game).
After this, anyone with your link can play, and friends can join rooms with the 4-letter code.

## 1. Put the code on GitHub (in your browser)
1. Go to https://github.com, sign up / log in, click **New repository**.
2. Name it `voidstrike-arena`, choose **Private** (or Public), click **Create repository**.
3. On the empty repository page click **uploading an existing file**.
4. Open the unzipped `app` folder on your PC. Select **everything inside it** and drag it into the GitHub page.
   - Upload the *contents* of `app` (so `package.json` ends up at the top level of the repo), not the zip.
   - Do **not** upload a `node_modules` folder (it is huge and not needed) or a `data` folder.
5. Wait for the upload, then click **Commit changes**.

## 2. Create the game server on Render
1. Go to https://render.com, sign up with your GitHub account.
2. Click **New +** → **Blueprint**, pick the `voidstrike-arena` repository, click **Connect**.
3. Render reads `render.yaml`. Click **Apply**. The first build takes about 3–5 minutes.
4. When it says **Live**, open the URL at the top (like `https://voidstrike-arena.onrender.com`). Play!

*Manual alternative:* New + → Web Service → pick the repo, then set:
Runtime **Node**, Region **Singapore**, Build Command `npm ci --include=dev && npm run build`,
Start Command `npm start`, Health Check Path `/healthz`, plan **Free**.
Add an environment variable `NODE_VERSION` = `22`.

## 3. Updating the game later
On your GitHub repository: **Add file → Upload files**, drag the changed files (same names overwrite),
**Commit changes**. Render rebuilds and deploys automatically.

## Good to know (free plan)
- **Sleeping:** after ~15 minutes with nobody connected the server sleeps. The next visit takes about a minute to wake it up. Tip: open the link yourself a minute before friends join.
- **Top Pilots scores** are kept in a file, and the free plan's files are wiped when the server restarts or you deploy an update. To keep scores forever either:
  - add a Render **Disk** (paid plan) mounted at `/var/data` and set the environment variable `DATA_DIR` = `/var/data`, or
  - set `DATABASE_URL` to a MySQL database (the game then saves scores there).
- Rooms live in memory on one server, so everyone plays on the same Render service (that's already how it works).
- The URL is `https://…onrender.com`; the game connects over secure WebSockets automatically.

## The website (landing page) and keeping the server awake
- `/` is the Voidstrike Arena website; the game itself is at `/play`. Both are served by the same Render service, so there is still just one link to share.
- Visitors on phones and tablets can browse the site; tapping PLAY NOW explains that the game needs a keyboard and mouse.
- **Keep-alive (optional, free):** `.github/workflows/keepalive.yml` pings `/healthz` every 10 minutes so the free plan doesn't fall asleep when nobody is playing.
  1. It lives in a hidden folder (`.github`). When you upload to GitHub in the browser, make sure that folder is included (drag the folder itself, or use *Add file → Create new file* and type `.github/workflows/keepalive.yml`, then paste the contents).
  2. In your repository: **Settings → Secrets and variables → Actions → Variables → New repository variable**: name `SITE_URL`, value your Render address with no trailing slash (e.g. `https://voidstrike-arena.onrender.com`).
  3. Open the **Actions** tab → *keep-alive* → **Run workflow** once. It should print `HTTP 200`.
  - GitHub can delay scheduled runs by a few minutes, and may pause them after about 60 days without repository activity. An alternative with no GitHub involved is a free uptime monitor (for example UptimeRobot) pointed at `https://YOUR-URL/healthz`.
  - Pings stop the server sleeping; they do not stop restarts. Every deploy or restart still ends active matches and (without a database or disk) resets Top Pilots.
- **Website and ads:** the site has a landing page at `/` and the game at `/play`. Ads are optional and off by default; see `ADS.md`.
