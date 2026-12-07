# Ads on the website (optional)

Ads are built in but **switched off**. Until you add the settings below, the site has no ad scripts, no notice, and no cookies.

## Where ads appear
- Only on the **landing page** (`/`): two spots, one after "The game" and one before the FAQ, each labelled "ADVERTISEMENT".
- **Never on `/play`** (the game) and never during a match. Keep it that way: ads next to game controls cause accidental clicks, which Google punishes.
- Visitors first see a small notice asking for **personalised** or **non-personalised** ads. Ads only load after they choose.
- A **Privacy & ads** page is at `/privacy` (ad networks require one). Add your contact email (step 4).

## What you need before ads can run
1. **A domain you own** (about $10 a year, from any registrar). Google AdSense generally won't approve a free `…onrender.com` address, and it needs `ads.txt` at the root of *your* domain. In Render: your service → **Settings → Custom Domains** (works on the free plan) and add the DNS records it shows.
2. **A Google AdSense account** (https://adsense.google.com). Add your domain and wait for review (days to a few weeks). They look for real content and a privacy page.
3. After approval, create **two display ad units** in AdSense and copy their IDs.

## Turn ads on
In Render open your service → **Environment** and add:

| Name | Value |
|---|---|
| `VITE_ADSENSE_CLIENT` | your publisher ID, like `ca-pub-1234567890123456` |
| `VITE_ADSENSE_SLOT_AFTER_ABOUT` | ad unit ID for the first spot |
| `VITE_ADSENSE_SLOT_BEFORE_FAQ` | ad unit ID for the second spot |
| `VITE_CONTACT_EMAIL` | your email, shown on the privacy page |

Then **Manual Deploy → Deploy latest commit** (these values are read when the site is built, so a redeploy is required).
The build also creates `https://yourdomain/ads.txt` automatically from your publisher ID.

To turn ads off again: delete `VITE_ADSENSE_CLIENT` and redeploy.

## Rules that keep your account safe
- **Never click your own ads** and never ask friends to. This is the fastest way to get banned.
- Don't put ads on `/play` or close to buttons.
- If you expect visitors from **Europe, the UK or Switzerland**, also switch on Google's free **Privacy & messaging** consent message in your AdSense account. The small notice here is not a certified one.

## Honest expectations
- Ad income depends on visitors. A game played by a few friends earns almost nothing; it takes steady traffic (thousands of visits) to matter.
- Some visitors use ad blockers, so slots can stay empty.
- Other ways to earn: game portals that host browser games and share ad revenue, a "support the game" link, or sponsors.
