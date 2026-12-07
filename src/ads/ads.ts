/**
 * ads.ts — optional Google AdSense support for the LANDING PAGE ONLY (never /play).
 *
 * Everything is OFF until you set VITE_ADSENSE_CLIENT (see ADS.md). With no settings the site looks
 * exactly as before: no scripts, no banner, no cookies.
 *
 * Settings (Render → Environment; they are read at BUILD time, so redeploy after changing them):
 *   VITE_ADSENSE_CLIENT              ca-pub-1234567890123456
 *   VITE_ADSENSE_SLOT_AFTER_ABOUT    ad unit id for the slot after "The game"
 *   VITE_ADSENSE_SLOT_BEFORE_FAQ     ad unit id for the slot before the FAQ
 *   VITE_CONTACT_EMAIL               shown on the privacy page
 */
import { useSyncExternalStore } from "react";

const env = import.meta.env as Record<string, string | undefined>;

export const AD_CLIENT = (env.VITE_ADSENSE_CLIENT ?? "").trim();
export const adsConfigured = /^ca-pub-\d{6,}$/.test(AD_CLIENT);
export const CONTACT_EMAIL = (env.VITE_CONTACT_EMAIL ?? "").trim();

export const SLOT_IDS = {
  "landing-after-about": (env.VITE_ADSENSE_SLOT_AFTER_ABOUT ?? "").trim(),
  "landing-before-faq": (env.VITE_ADSENSE_SLOT_BEFORE_FAQ ?? "").trim(),
} as const;
export type AdSlotName = keyof typeof SLOT_IDS;

/* ───────── visitor's choice: "all" = personalised ads, "limited" = non-personalised only ───────── */
export type AdConsent = "all" | "limited" | null;
const KEY = "voidstrike.adconsent";
const listeners = new Set<() => void>();

function read(): AdConsent {
  try {
    const v = localStorage.getItem(KEY);
    return v === "all" || v === "limited" ? v : null;
  } catch {
    return null;
  }
}
let current: AdConsent = read();

export function setAdConsent(v: Exclude<AdConsent, null>): void {
  current = v;
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode: keep for this visit only */
  }
  listeners.forEach((fn) => fn());
}
export function useAdConsent(): AdConsent {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => null,
  );
}

/* ───────── load Google's script once, only after the visitor made a choice ───────── */
type AdsWindow = Window & { adsbygoogle?: unknown[] & { requestNonPersonalizedAds?: number } };
let scriptPromise: Promise<void> | null = null;

export function loadAdScript(consent: Exclude<AdConsent, null>): Promise<void> {
  if (!adsConfigured) return Promise.reject(new Error("ads not configured"));
  const w = window as AdsWindow;
  w.adsbygoogle = w.adsbygoogle || [];
  if (consent === "limited") w.adsbygoogle.requestNonPersonalizedAds = 1;
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.async = true;
      s.crossOrigin = "anonymous";
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(AD_CLIENT)}`;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error("ad script blocked or failed"));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}
