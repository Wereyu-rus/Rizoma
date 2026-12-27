// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { readPref, writePref } from "../storage/uiPrefs";
import { verifyLicenseKey } from "./licenseKey";
import type { RewardedAdAdapter, RewardedAdResult } from "./rewarded";

export type ProSource = "none" | "offline_key" | "rewarded_24h";

export interface ProStatus {
  active: boolean;
  source: ProSource;
  expiresAt?: number;
}

export interface ProAccessProvider {
  init(): Promise<void>;
  isProActive(): boolean;
  getProStatus(): ProStatus;
  activateKey(key: string): Promise<boolean>;
  unlockByAd(): Promise<boolean>;
  subscribe(fn: () => void): () => void;
}

export const PRO_LICENSE_PREF_KEY = "pro_license_key_v1";
export const PRO_REWARDED_PREF_KEY = "pro_rewarded_until_v1";
export const PRO_REWARDED_MS = 24 * 60 * 60 * 1000;

function parseRewardedUntil(raw: string | null): number | null {
  if (raw === null || !/^[0-9]+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function isValidRewarded(until: number, nowMs: number): boolean {
  return until > nowMs && until <= nowMs + PRO_REWARDED_MS;
}

export function createProAccess(
  ads: RewardedAdAdapter,
  now: () => number = () => Date.now(),
  verifyKey: (key: string) => Promise<boolean> = verifyLicenseKey,
): ProAccessProvider {
  let keyActive = false;
  let rewardedUntil: number | null = null;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const fn of Array.from(listeners)) {
      try {
        fn();
      } catch (err) {
        console.error("[pro] access listener error:", err);
      }
    }
  };

  const getProStatus = (): ProStatus => {
    if (keyActive) return { active: true, source: "offline_key" };
    const nowMs = now();
    if (rewardedUntil !== null && isValidRewarded(rewardedUntil, nowMs)) {
      return { active: true, source: "rewarded_24h", expiresAt: rewardedUntil };
    }
    return { active: false, source: "none" };
  };

  return {
    async init(): Promise<void> {
      keyActive = false;
      rewardedUntil = null;
      const [rawKey, rawRewarded] = await Promise.all([
        readPref(PRO_LICENSE_PREF_KEY),
        readPref(PRO_REWARDED_PREF_KEY),
      ]);
      const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
      if (trimmedKey) {
        try {
          keyActive = (await verifyKey(trimmedKey)) === true;
        } catch {
          keyActive = false;
        }
      }
      rewardedUntil = parseRewardedUntil(rawRewarded);
    },

    isProActive(): boolean {
      return getProStatus().active;
    },

    getProStatus,

    async activateKey(key: string): Promise<boolean> {
      const trimmed = (key || "").trim();
      if (!trimmed) return false;
      const ok = await verifyKey(trimmed);
      if (!ok) return false;
      keyActive = true;
      await writePref(PRO_LICENSE_PREF_KEY, trimmed);
      notify();
      return true;
    },

    async unlockByAd(): Promise<boolean> {
      if (!ads.isAvailable()) return false;
      let result: RewardedAdResult;
      try {
        result = await ads.show();
      } catch {
        return false;
      }
      if (result !== "rewarded") return false;
      rewardedUntil = now() + PRO_REWARDED_MS;
      await writePref(PRO_REWARDED_PREF_KEY, String(rewardedUntil));
      notify();
      return true;
    },

    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** ProGate: выполнить `run`, если Pro активен, иначе `locked`. */
export function requirePro(access: ProAccessProvider, run: () => void, locked: () => void): void {
  if (access.isProActive()) run();
  else locked();
}
