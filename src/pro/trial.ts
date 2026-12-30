// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { invoke, isTauri } from "@tauri-apps/api/core";
import { readPref, writePref } from "../storage/uiPrefs";

export const PRO_TRIAL_PREF_KEY = "pro_trial_v1";
export const PRO_TRIAL_MS = 24 * 60 * 60 * 1000;
export const PRO_TRIAL_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type TrialState = "available" | "active" | "used";
export type TrialResult = "activated" | "used" | "failed";

export interface TrialMarker {
  status: "none" | "used" | "unavailable";
  startedAt: number | null;
}

export interface TrialMarkerStore {
  read(): Promise<TrialMarker>;
  claim(startedAt: number): Promise<"claimed" | "used" | "unavailable">;
}

export interface TrialRecord {
  startedAt: number;
  lastSeen: number;
}

function parsePositiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function parseTrialRecord(raw: string | null): TrialRecord | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const startedAt = parsePositiveInt(obj.startedAt);
  if (startedAt === null) return null;
  const lastSeenRaw = parsePositiveInt(obj.lastSeen);
  const lastSeen = lastSeenRaw === null ? startedAt : Math.max(startedAt, lastSeenRaw);
  return { startedAt, lastSeen };
}

export function serializeTrialRecord(record: TrialRecord): string {
  return JSON.stringify({ startedAt: record.startedAt, lastSeen: record.lastSeen });
}

function normalizeMarker(value: unknown): TrialMarker {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { status: "unavailable", startedAt: null };
  }
  const obj = value as Record<string, unknown>;
  const status =
    obj.status === "none" || obj.status === "used" || obj.status === "unavailable"
      ? obj.status
      : "unavailable";
  if (status !== "used") return { status, startedAt: null };
  return { status, startedAt: parsePositiveInt(obj.startedAt) };
}

export const unavailableTrialMarkerStore: TrialMarkerStore = {
  read: async () => ({ status: "unavailable", startedAt: null }),
  claim: async () => "unavailable",
};

export const tauriTrialMarkerStore: TrialMarkerStore = {
  async read(): Promise<TrialMarker> {
    try {
      return normalizeMarker(await invoke<TrialMarker>("trial_read"));
    } catch {
      return { status: "unavailable", startedAt: null };
    }
  },
  async claim(startedAt: number): Promise<"claimed" | "used" | "unavailable"> {
    try {
      const result = await invoke<string>("trial_claim", { startedAt });
      if (result === "claimed" || result === "used" || result === "unavailable") return result;
      return "unavailable";
    } catch {
      return "unavailable";
    }
  },
};

export function createTrialMarkerStore(): TrialMarkerStore {
  return isTauri() ? tauriTrialMarkerStore : unavailableTrialMarkerStore;
}

export async function readTrialRecord(): Promise<TrialRecord | null> {
  return parseTrialRecord(await readPref(PRO_TRIAL_PREF_KEY));
}

export async function writeTrialRecord(record: TrialRecord): Promise<void> {
  await writePref(PRO_TRIAL_PREF_KEY, serializeTrialRecord(record));
}
