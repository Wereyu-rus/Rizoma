// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
const LICENSE_PREFIX = "RZM1";
const P256_SIGNATURE_BYTES = 64;

/** Публичный ключ ECDSA P-256 для проверки офлайн-ключей Pro (приватный ключ не в репозитории). */
export const PRO_PUBLIC_KEY: JsonWebKey = {
  kty: "EC",
  crv: "P-256",
  x: "ruzoyoFMMyoZVtjgyZ13SmeDxiNYsaOs_h8L-yDi_74",
  y: "1XZDPzGyAsTzAyDnE8rGnAhJ4J6BoADP-tjd8mOUhFU",
};

export type LicensePlan = "month" | "year" | "lifetime";

export interface LicenseInfo {
  tier: "pro";
  plan: LicensePlan;
  expiresAt: number | null;
}

function b64urlDecode(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input) || input.length % 4 === 1) return null;
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const bin = atob(padded + pad);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto (crypto.subtle) is unavailable");
  }
  return subtle;
}

async function verifyPayloadSignature(
  payload: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  publicKey: JsonWebKey,
): Promise<boolean> {
  const subtle = getSubtle();
  try {
    const cryptoKey = await subtle.importKey(
      "jwk",
      publicKey,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return (
      (await subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        cryptoKey,
        signature,
        payload,
      )) === true
    );
  } catch {
    return false;
  }
}

function parseLicensePayload(payload: Uint8Array<ArrayBuffer>): LicenseInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.tier !== "pro") return null;

  if (obj.iat !== undefined) {
    const iat = obj.iat;
    if (typeof iat !== "number" || !Number.isSafeInteger(iat) || iat <= 0) return null;
  }

  let expiresAt: number | null = null;
  const rawExp = obj.exp;
  if (rawExp !== undefined && rawExp !== null) {
    if (
      typeof rawExp !== "number" ||
      !Number.isSafeInteger(rawExp) ||
      rawExp <= 0 ||
      rawExp > Math.floor(Number.MAX_SAFE_INTEGER / 1000)
    ) {
      return null;
    }
    expiresAt = rawExp * 1000;
  }

  const rawPlan = obj.plan;
  let plan: LicensePlan;
  if (rawPlan === undefined) {
    if (expiresAt !== null) return null;
    plan = "lifetime";
  } else if (rawPlan === "month" || rawPlan === "year" || rawPlan === "lifetime") {
    plan = rawPlan;
  } else {
    return null;
  }
  if (plan !== "lifetime" && expiresAt === null) return null;

  return { tier: "pro", plan, expiresAt };
}

/**
 * Проверить подпись и разобрать payload ключа `RZM1.<b64url payload>.<b64url signature>`.
 * Старые ключи без `plan`/`exp` считаются бессрочными. Подпись — ECDSA P-256 SHA-256
 * в формате IEEE P1363 (64 байта).
 */
export async function readLicenseKey(
  key: string,
  publicKey: JsonWebKey = PRO_PUBLIC_KEY,
): Promise<LicenseInfo | null> {
  if (typeof key !== "string") return null;
  const parts = key.trim().split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return null;
  if (!parts[1] || !parts[2]) return null;
  const payload = b64urlDecode(parts[1]);
  const signature = b64urlDecode(parts[2]);
  if (!payload || !signature) return null;
  if (payload.length === 0 || signature.length !== P256_SIGNATURE_BYTES) return null;

  let valid = false;
  try {
    valid = await verifyPayloadSignature(payload, signature, publicKey);
  } catch {
    return null;
  }
  if (!valid) return null;
  return parseLicensePayload(payload);
}

/** Обёртка совместимости: ключ валиден, если подпись и payload корректны. */
export async function verifyLicenseKey(
  key: string,
  publicKey: JsonWebKey = PRO_PUBLIC_KEY,
): Promise<boolean> {
  return (await readLicenseKey(key, publicKey)) !== null;
}
