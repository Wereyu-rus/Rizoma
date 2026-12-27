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

/**
 * Проверить ключ формата `RZM1.<b64url payload>.<b64url signature>`.
 * Подпись — ECDSA P-256 SHA-256 в формате IEEE P1363 (64 байта).
 */
export async function verifyLicenseKey(
  key: string,
  publicKey: JsonWebKey = PRO_PUBLIC_KEY,
): Promise<boolean> {
  if (typeof key !== "string") return false;
  const parts = key.trim().split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return false;
  if (!parts[1] || !parts[2]) return false;
  const payload = b64urlDecode(parts[1]);
  const signature = b64urlDecode(parts[2]);
  if (!payload || !signature) return false;
  if (payload.length === 0 || signature.length !== P256_SIGNATURE_BYTES) return false;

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
