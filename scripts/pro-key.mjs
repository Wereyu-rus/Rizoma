#!/usr/bin/env node
import { webcrypto } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const subtle = globalThis.crypto?.subtle ?? webcrypto.subtle;
const KEY_ALG = { name: "ECDSA", namedCurve: "P-256" };
const SIGN_ALG = { name: "ECDSA", hash: "SHA-256", dsaEncoding: "ieee-p1363" };
const DEFAULT_PRIVATE_KEY_FILE = ".pro-private-key.json";
const PLANS = {
  month: 30,
  year: 365,
  lifetime: null,
};

function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

function usage() {
  console.log(`Rizoma Pro key tool

Usage:
  node scripts/pro-key.mjs keygen [--out <file>]
  node scripts/pro-key.mjs sign [--plan month|year|lifetime] [--key <file>] [payload]

keygen  generates an ECDSA P-256 key pair and writes the private JWK to
        ${DEFAULT_PRIVATE_KEY_FILE} (add it to .gitignore). The public JWK is printed
        for embedding into src/pro/licenseKey.ts.
sign    signs the payload and prints RZM1.<b64url payload>.<b64url signature>.
        With --plan (default: lifetime) the payload is
        {"v":1,"tier":"pro","plan":<plan>,"iat":<now>[, "exp":<iat + days>]}.
        month = 30 days, year = 365 days, lifetime = no exp.
        A custom payload overrides --plan when both are passed.`);
}

async function keygen(args) {
  let outFile = DEFAULT_PRIVATE_KEY_FILE;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") {
      const next = args[++i];
      if (!next) throw new Error("--out requires a file path");
      outFile = next;
    }
  }
  const { publicKey, privateKey } = await subtle.generateKey(KEY_ALG, true, ["sign", "verify"]);
  const pub = await subtle.exportKey("jwk", publicKey);
  const priv = await subtle.exportKey("jwk", privateKey);
  await writeFile(outFile, JSON.stringify(priv, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  const publicJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  console.log(JSON.stringify(publicJwk, null, 2));
  console.error(`Private key saved to ${outFile} (keep it out of git).`);
}

async function sign(args) {
  let keyFile = DEFAULT_PRIVATE_KEY_FILE;
  let plan = "lifetime";
  let planGiven = false;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--key") {
      const next = args[++i];
      if (!next) throw new Error("--key requires a file path");
      keyFile = next;
    } else if (args[i] === "--plan") {
      const next = args[++i];
      if (!next) throw new Error("--plan requires month, year or lifetime");
      if (!Object.prototype.hasOwnProperty.call(PLANS, next)) {
        throw new Error(`unknown plan: ${next} (expected month, year or lifetime)`);
      }
      plan = next;
      planGiven = true;
    } else {
      rest.push(args[i]);
    }
  }
  const customPayload = rest.join(" ").trim();
  let payload = customPayload;
  if (!payload) {
    const iat = Math.floor(Date.now() / 1000);
    const days = PLANS[plan];
    const body = { v: 1, tier: "pro", plan, iat };
    if (days !== null) body.exp = iat + days * 24 * 60 * 60;
    payload = JSON.stringify(body);
  } else if (planGiven) {
    console.error("Custom payload supplied; --plan is ignored.");
  }
  const privateJwk = JSON.parse(await readFile(keyFile, "utf8"));
  const privateKey = await subtle.importKey("jwk", privateJwk, KEY_ALG, false, ["sign"]);
  const data = new TextEncoder().encode(payload);
  const signature = await subtle.sign(SIGN_ALG, privateKey, data);
  console.log(`RZM1.${b64url(data)}.${b64url(new Uint8Array(signature))}`);
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === "help" || command === "--help" || command === "-h") {
  usage();
} else if (command === "keygen") {
  await keygen(args);
} else if (command === "sign") {
  await sign(args);
} else {
  usage();
  process.exitCode = 1;
}
