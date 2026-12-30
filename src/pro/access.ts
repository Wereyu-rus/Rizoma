// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { readPref, writePref } from "../storage/uiPrefs";
import { readLicenseKey } from "./licenseKey";
import type { LicenseInfo } from "./licenseKey";
import {
  PRO_TRIAL_CLOCK_SKEW_MS,
  PRO_TRIAL_MS,
  PRO_TRIAL_PREF_KEY,
  createTrialMarkerStore,
  parseTrialRecord,
  serializeTrialRecord,
} from "./trial";
import type { TrialMarkerStore, TrialRecord, TrialResult, TrialState } from "./trial";

export type { LicenseInfo } from "./licenseKey";
export type { TrialMarker, TrialMarkerStore, TrialResult, TrialState } from "./trial";
export {
  PRO_TRIAL_CLOCK_SKEW_MS,
  PRO_TRIAL_MS,
  PRO_TRIAL_PREF_KEY,
} from "./trial";

export type ProSource = "none" | "offline_key" | "trial_24h";

export interface ProStatus {
  active: boolean;
  source: ProSource;
  expiresAt?: number;
  expiredKey?: boolean;
}

export type LicenseReader = (key: string) => Promise<LicenseInfo | null | boolean>;

export interface ProAccessProvider {
  init(): Promise<void>;
  isProActive(): boolean;
  getProStatus(): ProStatus;
  activateKey(key: string): Promise<boolean>;
  activateTrial(): Promise<TrialResult>;
  getTrialState(): TrialState;
  touch(): Promise<void>;
  subscribe(fn: () => void): () => void;
}

export const PRO_LICENSE_PREF_KEY = "pro_license_key_v1";

function normalizeLicense(value: LicenseInfo | null | boolean): LicenseInfo | null {
  if (value === true) return { tier: "pro", plan: "lifetime", expiresAt: null };
  if (!value || typeof value !== "object") return null;
  if (value.tier !== "pro") return null;
  if (value.plan !== "month" && value.plan !== "year" && value.plan !== "lifetime") return null;
  const expiresAt = value.expiresAt;
  if (
    expiresAt !== null &&
    (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= 0)
  ) {
    return null;
  }
  return { tier: "pro", plan: value.plan, expiresAt };
}

function isKeyValid(info: LicenseInfo, nowMs: number): boolean {
  return info.expiresAt === null || nowMs < info.expiresAt;
}

export function createProAccess(
  trials: TrialMarkerStore = createTrialMarkerStore(),
  now: () => number = () => Date.now(),
  readKey: LicenseReader = readLicenseKey,
): ProAccessProvider {
  let keyInfo: LicenseInfo | null = null;
  let keyExpired = false;
  let trial: TrialRecord | null = null;
  let trialVoidUsed = false;
  let trialInFlight: Promise<TrialResult> | null = null;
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

  const isTrialWindow = (record: TrialRecord, nowMs: number): boolean =>
    nowMs >= record.startedAt && nowMs < record.startedAt + PRO_TRIAL_MS;

  const isTrialClockOk = (record: TrialRecord, nowMs: number): boolean =>
    nowMs >= record.lastSeen - PRO_TRIAL_CLOCK_SKEW_MS;

  const getProStatus = (): ProStatus => {
    const nowMs = now();
    if (keyInfo) {
      if (isKeyValid(keyInfo, nowMs)) {
        const status: ProStatus = { active: true, source: "offline_key" };
        if (keyInfo.expiresAt !== null) status.expiresAt = keyInfo.expiresAt;
        return status;
      }
      keyExpired = true;
    }
    if (trial && isTrialWindow(trial, nowMs) && isTrialClockOk(trial, nowMs)) {
      return {
        active: true,
        source: "trial_24h",
        expiresAt: trial.startedAt + PRO_TRIAL_MS,
      };
    }
    const inactive: ProStatus = { active: false, source: "none" };
    if (keyExpired) inactive.expiredKey = true;
    return inactive;
  };

  const persistTrial = async (record: TrialRecord): Promise<boolean> => {
    try {
      const raw = serializeTrialRecord(record);
      await writePref(PRO_TRIAL_PREF_KEY, raw);
      const readBack = parseTrialRecord(await readPref(PRO_TRIAL_PREF_KEY));
      return readBack !== null && readBack.startedAt === record.startedAt;
    } catch {
      return false;
    }
  };

  const persistTrialBestEffort = async (record: TrialRecord): Promise<void> => {
    try {
      await writePref(PRO_TRIAL_PREF_KEY, serializeTrialRecord(record));
    } catch {
      // The native marker already records the trial, so a failed pref write is recoverable.
    }
  };

  const touch = async (): Promise<void> => {
    if (trialVoidUsed || !trial) return;
    const nowMs = now();
    if (!isTrialWindow(trial, nowMs)) return;
    if (!isTrialClockOk(trial, nowMs)) return;
    if (nowMs <= trial.lastSeen) return;
    trial = { startedAt: trial.startedAt, lastSeen: nowMs };
    await persistTrialBestEffort(trial);
  };

  const runActivateTrial = async (): Promise<TrialResult> => {
    if (trialVoidUsed || trial !== null) return "used";
    const startedAt = now();
    let claim: "claimed" | "used" | "unavailable";
    try {
      claim = await trials.claim(startedAt);
    } catch {
      claim = "unavailable";
    }
    if (claim === "used") {
      trialVoidUsed = true;
      return "used";
    }
    const record: TrialRecord = { startedAt, lastSeen: startedAt };
    if (claim === "claimed") {
      trial = record;
      await persistTrialBestEffort(record);
      notify();
      return "activated";
    }
    const saved = await persistTrial(record);
    if (!saved) return "failed";
    trial = record;
    notify();
    return "activated";
  };

  return {
    async init(): Promise<void> {
      keyInfo = null;
      keyExpired = false;
      trial = null;
      trialVoidUsed = false;
      const [rawKey, rawTrial] = await Promise.all([
        readPref(PRO_LICENSE_PREF_KEY),
        readPref(PRO_TRIAL_PREF_KEY),
      ]);
      const trimmedKey = typeof rawKey === "string" ? rawKey.trim() : "";
      if (trimmedKey) {
        try {
          const info = normalizeLicense(await readKey(trimmedKey));
          if (info) {
            keyInfo = info;
            keyExpired = !isKeyValid(info, now());
          }
        } catch {
          keyInfo = null;
          keyExpired = false;
        }
      }

      const stored = parseTrialRecord(typeof rawTrial === "string" ? rawTrial : null);
      if (stored) trial = stored;

      let marker: { status: "none" | "used" | "unavailable"; startedAt: number | null } | null;
      try {
        marker = await trials.read();
      } catch {
        marker = null;
      }
      if (marker && marker.status === "used") {
        if (marker.startedAt !== null && Number.isSafeInteger(marker.startedAt) && marker.startedAt > 0) {
          const markerStarted = marker.startedAt;
          if (!trial) {
            trial = { startedAt: markerStarted, lastSeen: markerStarted };
          } else if (markerStarted < trial.startedAt) {
            trial = { startedAt: markerStarted, lastSeen: Math.max(trial.lastSeen, markerStarted) };
          }
          await persistTrialBestEffort(trial);
        } else {
          trial = null;
          trialVoidUsed = true;
        }
      }
      await touch();
    },

    isProActive(): boolean {
      return getProStatus().active;
    },

    getProStatus,

    getTrialState(): TrialState {
      if (trialVoidUsed) return "used";
      if (!trial) return "available";
      const nowMs = now();
      if (isTrialWindow(trial, nowMs) && isTrialClockOk(trial, nowMs)) return "active";
      return "used";
    },

    async activateKey(key: string): Promise<boolean> {
      const trimmed = (key || "").trim();
      if (!trimmed) return false;
      let info: LicenseInfo | null;
      try {
        info = normalizeLicense(await readKey(trimmed));
      } catch {
        return false;
      }
      if (!info) return false;
      if (!isKeyValid(info, now())) {
        keyInfo = info;
        keyExpired = true;
        return false;
      }
      keyInfo = info;
      keyExpired = false;
      await writePref(PRO_LICENSE_PREF_KEY, trimmed);
      notify();
      return true;
    },

    activateTrial(): Promise<TrialResult> {
      if (trialInFlight) return trialInFlight;
      trialInFlight = runActivateTrial().finally(() => {
        trialInFlight = null;
      });
      return trialInFlight;
    },

    touch,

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
