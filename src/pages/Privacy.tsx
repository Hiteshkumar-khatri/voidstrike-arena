import { useEffect } from "react";
import { Link } from "react-router";
import { CONTACT_EMAIL, adsConfigured } from "@/ads/ads";
import "@/landing/landing.css";
import "@/ads/ads.css";

/** Plain-language privacy page. Required by ad networks; also just good practice. */
export default function Privacy() {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("lp-active"); // allow normal page scrolling (the game itself locks the viewport)
    document.title = "Privacy — Voidstrike Arena";
    return () => html.classList.remove("lp-active");
  }, []);

  return (
    <div className="legal">
      <div className="legal-wrap">
        <Link className="back" to="/">
          ← BACK TO VOIDSTRIKE ARENA
        </Link>
        <h1>Privacy &amp; ads</h1>
        <p className="legal-meta">Last updated: December 2026</p>

        <h2>What the game stores</h2>
        <ul>
          <li>The <b>pilot name</b> you type (saved in your browser so it is filled in next time).</li>
          <li>Your <b>match results</b> (kills, deaths, wins) under that name, shown on the Top Pilots list. Please don&apos;t use your real name.</li>
          <li>Your settings (sensitivity, weapon, difficulty) in your browser&apos;s local storage. They never leave your device.</li>
          <li>Room codes and live game data while you play. This is kept in the server&apos;s memory and is not saved afterwards.</li>
          <li>Basic technical logs (such as errors and request times) to keep the service running.</li>
        </ul>
        <p>There are no accounts, no passwords and no payment details.</p>

        <h2>Advertising</h2>
        {adsConfigured ? (
          <>
            <p>
              The landing page can show ads served by <b>Google AdSense</b>. Google and its partners may use cookies and similar technologies to show and
              measure ads. If you choose <b>personalised ads</b>, those ads can be based on your browsing; if you choose <b>non-personalised only</b>, they are
              based on the page you are viewing. Ads are never shown during a match.
            </p>
            <ul>
              <li>
                How Google uses data from sites that use its services:{" "}
                <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer">
                  policies.google.com/technologies/partner-sites
                </a>
              </li>
              <li>
                Manage or turn off personalised ads:{" "}
                <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer">
                  adssettings.google.com
                </a>
              </li>
              <li>To clear your choice here, clear this site&apos;s data in your browser; you will be asked again.</li>
            </ul>
          </>
        ) : (
          <p>This site does not currently show ads. If that changes, this page will explain how ads work and how to control them.</p>
        )}

        <h2>Children</h2>
        <p>The game is not directed at children under 13, and we do not knowingly collect personal information from them.</p>

        <h2>Contact</h2>
        <p>
          Questions or a request to remove a name from Top Pilots?{" "}
          {CONTACT_EMAIL ? <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> : <span>Contact the site owner (add your email in the site settings).</span>}
        </p>
      </div>
    </div>
  );
}
