import * as vault from "../storage/vault";

export type DeviceMode = "mobile" | "desktop";

export interface DeviceSignals {
  innerWidth: number;
  maxWidthMobile: boolean;
  coarsePointer: boolean;
  maxTouchPoints: number;
  mobilePlatform: boolean;
}

const MOBILE_UA_RE = /Android|iPhone|iPad|iPod/i;

export function isMobileUserAgent(ua: string | null | undefined): boolean {
  return !!ua && MOBILE_UA_RE.test(ua);
}

/** Чистое правило выбора сценария обучения по сигналам устройства. */
export function isMobileSignals(s: DeviceSignals): boolean {
  if (s.innerWidth < 768) return true;
  if (s.maxWidthMobile) return true;
  if (s.mobilePlatform) return true;
  if ((s.coarsePointer || s.maxTouchPoints > 0) && s.innerWidth < 1024) return true;
  return false;
}

export function deviceModeFromSignals(s: DeviceSignals): DeviceMode {
  return isMobileSignals(s) ? "mobile" : "desktop";
}

/** Определить сценарий обучения: смартфон/планшет (spotlight-тур) или ПК (угловая плашка). */
export async function detectDeviceMode(): Promise<DeviceMode> {
  let mobilePlatform = false;
  try {
    mobilePlatform = await vault.isMobilePlatform();
  } catch {
    mobilePlatform = false;
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  mobilePlatform = mobilePlatform || isMobileUserAgent(ua);

  const innerWidth =
    typeof window !== "undefined" && typeof window.innerWidth === "number" ? window.innerWidth : 1280;

  const matchMedia = (query: string): boolean => {
    try {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
      return window.matchMedia(query).matches;
    } catch {
      return false;
    }
  };

  const maxTouchPoints =
    typeof navigator !== "undefined" && typeof navigator.maxTouchPoints === "number"
      ? navigator.maxTouchPoints
      : 0;

  return deviceModeFromSignals({
    innerWidth,
    maxWidthMobile: matchMedia("(max-width: 767px)"),
    coarsePointer: matchMedia("(pointer: coarse)"),
    maxTouchPoints,
    mobilePlatform,
  });
}
