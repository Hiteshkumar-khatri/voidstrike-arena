import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { AD_CLIENT, SLOT_IDS, adsConfigured, loadAdScript, setAdConsent, useAdConsent, type AdSlotName } from "./ads";
import "./ads.css";

/**
 * One ad spot. Renders the same hidden placeholder as before unless ads are configured AND the visitor made a choice
 * in the notice below. Only used on the landing page.
 */
export function AdSlot({ name }: { name: AdSlotName }) {
  const consent = useAdConsent();
  const slotId = SLOT_IDS[name];
  const pushed = useRef(false);
  const active = adsConfigured && !!slotId && consent !== null;

  useEffect(() => {
    if (!active || pushed.current || !consent) return;
    let cancelled = false;
    loadAdScript(consent)
      .then(() => {
        if (cancelled || pushed.current) return;
        const w = window as Window & { adsbygoogle?: unknown[] };
        (w.adsbygoogle = w.adsbygoogle || []).push({});
        pushed.current = true;
      })
      .catch(() => {
        /* blocked by an ad blocker or offline: the slot just stays empty */
      });
    return () => {
      cancelled = true;
    };
  }, [active, consent]);

  if (!active) return <aside className="ad-slot" data-ad-slot={name} aria-hidden="true" />;
  return (
    <aside className="ad-slot on" data-ad-slot={name} aria-label="Advertisement">
      <span className="ad-label">ADVERTISEMENT</span>
      <ins className="adsbygoogle" style={{ display: "block" }} data-ad-client={AD_CLIENT} data-ad-slot={slotId} data-ad-format="auto" data-full-width-responsive="true" />
    </aside>
  );
}

/** Small notice asking about personalised ads. Only appears when ads are configured and no choice was made yet. */
export function AdConsentBanner() {
  const consent = useAdConsent();
  if (!adsConfigured || consent !== null) return null;
  return (
    <div className="ad-consent" role="dialog" aria-label="Ads and cookies">
      <p>
        This site is free thanks to ads. Allow <b>personalised</b> ads, or keep them <b>non-personalised</b>? You can change this any time by clearing site data.{" "}
        <Link to="/privacy">Privacy &amp; ads</Link>
      </p>
      <div className="ad-consent-btns">
        <button type="button" onClick={() => setAdConsent("all")}>
          Allow personalised
        </button>
        <button type="button" className="alt" onClick={() => setAdConsent("limited")}>
          Non-personalised only
        </button>
      </div>
    </div>
  );
}
