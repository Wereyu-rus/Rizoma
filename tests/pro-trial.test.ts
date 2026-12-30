import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PRO_LICENSE_PREF_KEY,
  createProAccess,
} from "../src/pro/access";
import { readLicenseKey, verifyLicenseKey } from "../src/pro/licenseKey";
import {
  PRO_TRIAL_CLOCK_SKEW_MS,
  PRO_TRIAL_MS,
  PRO_TRIAL_PREF_KEY,
  unavailableTrialMarkerStore,
} from "../src/pro/trial";
import type { TrialMarker, TrialMarkerStore } from "../src/pro/trial";

class MemoryStorage {
  private map = new Map<string, string>();
  throwOnSet = false;
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error("quota exceeded");
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function installStorage(): MemoryStorage {
  const storage = new MemoryStorage();
  vi.stubGlobal("window", { localStorage: storage });
  return storage;
}

function prefKey(key: string): string {
  return "rizoma_" + key;
}

class MemoryTrialStore implements TrialMarkerStore {
  marker: TrialMarker | null = null;
  claims = 0;
  unavailable = false;
  onClaim: ((startedAt: number) => Promise<"claimed" | "used" | "unavailable">) | null = null;

  async read(): Promise<TrialMarker> {
    if (this.unavailable) return { status: "unavailable", startedAt: null };
    return this.marker ?? { status: "none", startedAt: null };
  }

  async claim(startedAt: number): Promise<"claimed" | "used" | "unavailable"> {
    this.claims++;
    if (this.onClaim) return this.onClaim(startedAt);
    if (this.unavailable) return "unavailable";
    if (this.marker && this.marker.status === "used") return "used";
    this.marker = { status: "used", startedAt };
    return "claimed";
  }
}

let keyPair: CryptoKeyPair;
let publicJwk: JsonWebKey;

function b64url(data: Uint8Array): string {
  return Buffer.from(data).toString("base64url");
}

async function makeLicense(payload: unknown): Promise<string> {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  const data = new TextEncoder().encode(text);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256", dsaEncoding: "ieee-p1363" } as EcdsaParams,
    keyPair.privateKey,
    data,
  );
  return "RZM1." + b64url(data) + "." + b64url(new Uint8Array(sig));
}

function readWithTestKey(key: string) {
  return readLicenseKey(key, publicJwk);
}

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  keyPair = pair as CryptoKeyPair;
  publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Пробный период Pro", () => {
  it("активен на границах 24 ч - 1 мс и выключается ровно в 24 ч", async () => {
    installStorage();
    const clock = { now: 1_000_000 };
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();

    expect(access.getTrialState()).toBe("available");
    expect(access.getProStatus()).toEqual({ active: false, source: "none" });
    expect(await access.activateTrial()).toBe("activated");
    const expiresAt = 1_000_000 + PRO_TRIAL_MS;
    expect(access.getProStatus()).toEqual({ active: true, source: "trial_24h", expiresAt });

    clock.now = expiresAt - 1;
    expect(access.isProActive()).toBe(true);
    expect(access.getTrialState()).toBe("active");

    clock.now = expiresAt;
    expect(access.isProActive()).toBe(false);
    expect(access.getTrialState()).toBe("used");
    expect(access.getProStatus()).toEqual({ active: false, source: "none" });
  });

  it("повторная активация даёт used, а перезапуск сохраняет исходный срок", async () => {
    const storage = installStorage();
    const clock = { now: 2_000_000 };
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();

    expect(await access.activateTrial()).toBe("activated");
    expect(await access.activateTrial()).toBe("used");
    expect(trials.claims).toBe(1);

    clock.now = 2_000_000 + 60 * 60 * 1000;
    const reloaded = createProAccess(trials, () => clock.now, readWithTestKey);
    await reloaded.init();
    expect(reloaded.getTrialState()).toBe("active");
    expect(reloaded.getProStatus()).toEqual({
      active: true,
      source: "trial_24h",
      expiresAt: 2_000_000 + PRO_TRIAL_MS,
    });
    expect(await reloaded.activateTrial()).toBe("used");
    expect(trials.claims).toBe(1);
    expect(storage.getItem(prefKey(PRO_TRIAL_PREF_KEY))).toContain("2000000");
  });

  it("пустой app_state с нативной меткой продолжает исходный срок", async () => {
    const storage = installStorage();
    const start = 3_000_000;
    const trials = new MemoryTrialStore();
    trials.marker = { status: "used", startedAt: start };
    const clock = { now: start + 2 * 60 * 60 * 1000 };
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();

    expect(access.getTrialState()).toBe("active");
    expect(access.getProStatus()).toEqual({
      active: true,
      source: "trial_24h",
      expiresAt: start + PRO_TRIAL_MS,
    });
    expect(await access.activateTrial()).toBe("used");
    expect(trials.claims).toBe(0);
    expect(storage.getItem(prefKey(PRO_TRIAL_PREF_KEY))).toContain(String(start));
  });

  it("нативная метка без даты считается использованной", async () => {
    installStorage();
    const trials = new MemoryTrialStore();
    trials.marker = { status: "used", startedAt: null };
    const access = createProAccess(trials, () => 5_000_000, readWithTestKey);
    await access.init();
    expect(access.getTrialState()).toBe("used");
    expect(access.isProActive()).toBe(false);
    expect(await access.activateTrial()).toBe("used");
  });

  it("unavailable допускает активацию при успешной записи app_state", async () => {
    const storage = installStorage();
    const trials = new MemoryTrialStore();
    trials.unavailable = true;
    const access = createProAccess(trials, () => 4_000_000, readWithTestKey);
    await access.init();

    expect(await access.activateTrial()).toBe("activated");
    expect(access.getProStatus().source).toBe("trial_24h");
    expect(storage.getItem(prefKey(PRO_TRIAL_PREF_KEY))).toContain("4000000");

    const reloaded = createProAccess(trials, () => 4_100_000, readWithTestKey);
    await reloaded.init();
    expect(reloaded.getProStatus().source).toBe("trial_24h");
  });

  it("сбой обеих записей возвращает failed и не активирует срок", async () => {
    const storage = installStorage();
    storage.throwOnSet = true;
    const trials = new MemoryTrialStore();
    trials.unavailable = true;
    const access = createProAccess(trials, () => 6_000_000, readWithTestKey);
    await access.init();

    expect(await access.activateTrial()).toBe("failed");
    expect(access.getTrialState()).toBe("available");
    expect(access.isProActive()).toBe(false);
  });

  it("повреждённый JSON не роняет init и не выдаёт активный срок", async () => {
    const storage = installStorage();
    storage.setItem(prefKey(PRO_TRIAL_PREF_KEY), "{broken");
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => 7_000_000, readWithTestKey);
    await access.init();
    expect(access.getTrialState()).toBe("available");
    expect(access.isProActive()).toBe(false);
    expect(await access.activateTrial()).toBe("activated");

    storage.setItem(prefKey(PRO_TRIAL_PREF_KEY), '{"startedAt":"bad","lastSeen":null}');
    const corrupt = createProAccess(new MemoryTrialStore(), () => 7_000_000, readWithTestKey);
    await corrupt.init();
    expect(corrupt.getTrialState()).toBe("available");
  });

  it("двойное нажатие вызывает claim один раз", async () => {
    installStorage();
    const trials = new MemoryTrialStore();
    let resolveClaim: ((value: "claimed") => void) | null = null;
    trials.onClaim = () =>
      new Promise<"claimed">((resolve) => {
        resolveClaim = resolve;
      });
    const access = createProAccess(trials, () => 8_000_000, readWithTestKey);
    await access.init();

    const first = access.activateTrial();
    const second = access.activateTrial();
    expect(trials.claims).toBe(1);
    resolveClaim?.("claimed");
    expect(await Promise.all([first, second])).toEqual(["activated", "activated"]);
    expect(trials.claims).toBe(1);
  });

  it("перевод часов назад выключает Pro, возврат часов включает снова", async () => {
    installStorage();
    const start = 10_000_000;
    const clock = { now: start };
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();
    await access.activateTrial();
    await access.touch();

    const lastSeen = start + 10 * 60 * 1000;
    clock.now = lastSeen;
    await access.touch();
    expect(access.isProActive()).toBe(true);

    clock.now = lastSeen - PRO_TRIAL_CLOCK_SKEW_MS - 1;
    await access.touch();
    expect(access.isProActive()).toBe(false);

    clock.now = lastSeen;
    expect(access.isProActive()).toBe(true);
  });

  it("touch обновляет lastSeen в активном окне и не двигает его назад", async () => {
    const storage = installStorage();
    const start = 20_000_000;
    const clock = { now: start };
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();
    await access.activateTrial();

    clock.now = start + 1000;
    await access.touch();
    expect(storage.getItem(prefKey(PRO_TRIAL_PREF_KEY))).toBe(
      JSON.stringify({ startedAt: start, lastSeen: start + 1000 }),
    );

    clock.now = start - 1000;
    await access.touch();
    expect(storage.getItem(prefKey(PRO_TRIAL_PREF_KEY))).toBe(
      JSON.stringify({ startedAt: start, lastSeen: start + 1000 }),
    );
  });
});

describe("Сроки лицензионных ключей", () => {
  const nowSec = 1_700_000_000;
  const day = 24 * 60 * 60;

  it("месяц, год, бессрочный и старый ключ без exp", async () => {
    const month = await readLicenseKey(
      await makeLicense({ v: 1, tier: "pro", plan: "month", iat: nowSec, exp: nowSec + 30 * day }),
      publicJwk,
    );
    expect(month).toEqual({
      tier: "pro",
      plan: "month",
      expiresAt: (nowSec + 30 * day) * 1000,
    });

    const year = await readLicenseKey(
      await makeLicense({ v: 1, tier: "pro", plan: "year", iat: nowSec, exp: nowSec + 365 * day }),
      publicJwk,
    );
    expect(year).toEqual({
      tier: "pro",
      plan: "year",
      expiresAt: (nowSec + 365 * day) * 1000,
    });

    const lifetime = await readLicenseKey(
      await makeLicense({ v: 1, tier: "pro", plan: "lifetime", iat: nowSec }),
      publicJwk,
    );
    expect(lifetime).toEqual({ tier: "pro", plan: "lifetime", expiresAt: null });

    const old = await readLicenseKey(await makeLicense('{"v":1,"tier":"pro"}'), publicJwk);
    expect(old).toEqual({ tier: "pro", plan: "lifetime", expiresAt: null });
    expect(await verifyLicenseKey(await makeLicense('{"v":1,"tier":"pro"}'), publicJwk)).toBe(true);
  });

  it("отклоняет некорректный exp, tier и plan", async () => {
    const badPayloads: unknown[] = [
      { v: 1, tier: "free", plan: "lifetime" },
      { v: 1, tier: "pro", plan: "month", exp: "tomorrow" },
      { v: 1, tier: "pro", plan: "month", exp: 0 },
      { v: 1, tier: "pro", plan: "month", exp: -10 },
      { v: 1, tier: "pro", plan: "month", exp: 1.5 },
      { v: 1, tier: "pro", plan: "week", exp: nowSec + 10 },
      { v: 1, tier: "pro", plan: "month" },
    ];
    for (const payload of badPayloads) {
      const key = await makeLicense(payload);
      expect(await readLicenseKey(key, publicJwk), JSON.stringify(payload)).toBeNull();
      expect(await verifyLicenseKey(key, publicJwk), JSON.stringify(payload)).toBe(false);
    }
  });

  it("подмена exp в подписанном ключе отклоняется", async () => {
    const key = await makeLicense({
      v: 1,
      tier: "pro",
      plan: "month",
      iat: nowSec,
      exp: nowSec + 30 * day,
    });
    const [prefix, , sig] = key.split(".");
    const forged = b64url(
      new TextEncoder().encode(
        JSON.stringify({ v: 1, tier: "pro", plan: "lifetime", iat: nowSec }),
      ),
    );
    expect(await readLicenseKey(`${prefix}.${forged}.${sig}`, publicJwk)).toBeNull();
  });

  it("истёкший ключ даёт отдельный признак и не активирует Pro", async () => {
    const storage = installStorage();
    const clock = { now: nowSec * 1000 };
    const expired = await makeLicense({
      v: 1,
      tier: "pro",
      plan: "month",
      iat: nowSec - 31 * day,
      exp: nowSec - day,
    });
    storage.setItem(prefKey(PRO_LICENSE_PREF_KEY), expired);
    const access = createProAccess(unavailableTrialMarkerStore, () => clock.now, readWithTestKey);
    await access.init();
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus()).toEqual({ active: false, source: "none", expiredKey: true });

    const fresh = await makeLicense({
      v: 1,
      tier: "pro",
      plan: "month",
      iat: nowSec - 10 * day,
      exp: nowSec + 20 * day,
    });
    expect(await access.activateKey(fresh)).toBe(true);
    expect(access.getProStatus()).toEqual({
      active: true,
      source: "offline_key",
      expiresAt: (nowSec + 20 * day) * 1000,
    });
  });

  it("ключ важнее пробного срока, а после окончания ключа остаётся пробный срок", async () => {
    installStorage();
    const clock = { now: nowSec * 1000 };
    const trials = new MemoryTrialStore();
    const access = createProAccess(trials, () => clock.now, readWithTestKey);
    await access.init();
    expect(await access.activateTrial()).toBe("activated");
    expect(access.getProStatus().source).toBe("trial_24h");

    const key = await makeLicense({
      v: 1,
      tier: "pro",
      plan: "month",
      iat: nowSec,
      exp: nowSec + 30 * day,
    });
    expect(await access.activateKey(key)).toBe(true);
    expect(access.getProStatus()).toEqual({
      active: true,
      source: "offline_key",
      expiresAt: (nowSec + 30 * day) * 1000,
    });

    clock.now = (nowSec + 30 * day) * 1000;
    expect(access.getProStatus()).toEqual({ active: false, source: "none", expiredKey: true });
    expect(access.isProActive()).toBe(false);
  });

  it("после окончания ключа Pro выключается, если пробный срок не активен", async () => {
    const storage = installStorage();
    const clock = { now: nowSec * 1000 };
    const key = await makeLicense({
      v: 1,
      tier: "pro",
      plan: "month",
      iat: nowSec,
      exp: nowSec + 30 * day,
    });
    storage.setItem(prefKey(PRO_LICENSE_PREF_KEY), key);
    const access = createProAccess(unavailableTrialMarkerStore, () => clock.now, readWithTestKey);
    await access.init();
    expect(access.isProActive()).toBe(true);

    clock.now = (nowSec + 30 * day) * 1000 - 1;
    expect(access.isProActive()).toBe(true);

    clock.now = (nowSec + 30 * day) * 1000;
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus().source).toBe("none");
  });
});

describe("Удаление рекламных артефактов", () => {
  it("в src, tests и scripts нет старых рекламных имён", () => {
    const forbidden = [
      "re" + "wa" + "rded",
      "unlock" + "By" + "Ad",
      "Rew" + "ar" + "dedAd",
      "ad" + ".un" + "lock",
      "ad" + "Avai" + "lable",
      "pro." + "act" + "iveAd",
      "pro" + "-" + "ad" + "-btn",
      "PRO_" + "RE" + "WA" + "RDED",
    ].map((item) => item.toLowerCase());
    const roots = ["src", "tests", "scripts"].map((dir) => join(process.cwd(), dir));
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|js|mjs|css|html)$/.test(entry.name)) files.push(full);
      }
    };
    for (const root of roots) walk(root);
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8").toLowerCase();
      for (const word of forbidden) {
        if (text.includes(word)) offenders.push(`${file}: ${word}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
