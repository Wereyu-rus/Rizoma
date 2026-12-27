import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PRO_LICENSE_PREF_KEY,
  PRO_REWARDED_MS,
  PRO_REWARDED_PREF_KEY,
  createProAccess,
  requirePro,
} from "../src/pro/access";
import { verifyLicenseKey } from "../src/pro/licenseKey";
import { createMockRewardedAds, productionRewardedAds } from "../src/pro/rewarded";
import type { RewardedAdAdapter } from "../src/pro/rewarded";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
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

let keyPair: CryptoKeyPair;
let publicJwk: JsonWebKey;

function b64url(data: Uint8Array): string {
  return Buffer.from(data).toString("base64url");
}

async function makeLicense(payload: string): Promise<string> {
  const data = new TextEncoder().encode(payload);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256", dsaEncoding: "ieee-p1363" } as EcdsaParams,
    keyPair.privateKey,
    data,
  );
  return "RZM1." + b64url(data) + "." + b64url(new Uint8Array(sig));
}

function verifyWithTestKey(key: string): Promise<boolean> {
  return verifyLicenseKey(key, publicJwk);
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

describe("Проверка лицензионного ключа", () => {
  it("принимает верный ключ и отклоняет подмену payload, подписи, мусор и пустую строку", async () => {
    const payload = '{"v":1,"tier":"pro"}';
    const key = await makeLicense(payload);
    const [prefix, payloadSeg, sigSeg] = key.split(".");

    expect(await verifyLicenseKey(key, publicJwk)).toBe(true);

    const fakePayload = b64url(new TextEncoder().encode('{"v":1,"tier":"free"}'));
    expect(await verifyLicenseKey(`${prefix}.${fakePayload}.${sigSeg}`, publicJwk)).toBe(false);

    const sigBytes = Buffer.from(sigSeg, "base64url");
    sigBytes[0] ^= 0xff;
    const fakeSig = b64url(new Uint8Array(sigBytes));
    expect(await verifyLicenseKey(`${prefix}.${payloadSeg}.${fakeSig}`, publicJwk)).toBe(false);

    const bad = [
      "",
      "   ",
      "garbage",
      "RZM1",
      "RZM1..",
      `RZM1.${payloadSeg}.AAAA`,
      `RZM2.${payloadSeg}.${sigSeg}`,
      `RZM1.!!!.${sigSeg}`,
    ];
    for (const value of bad) {
      expect(await verifyLicenseKey(value, publicJwk), JSON.stringify(value)).toBe(false);
    }

    const otherPair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const otherPublic = await crypto.subtle.exportKey("jwk", otherPair.publicKey);
    expect(await verifyLicenseKey(key, otherPublic)).toBe(false);
  });
});

describe("Pro-доступ", () => {
  it("активирует верный ключ, сохраняет его и переживает init", async () => {
    const storage = installStorage();
    const access = createProAccess(createMockRewardedAds(), () => 1000, verifyWithTestKey);
    await access.init();

    const key = await makeLicense('{"v":1,"tier":"pro"}');
    expect(await access.activateKey(key)).toBe(true);
    expect(access.isProActive()).toBe(true);
    expect(access.getProStatus()).toEqual({ active: true, source: "offline_key" });
    expect(storage.getItem(prefKey(PRO_LICENSE_PREF_KEY))).toBe(key);

    const reloaded = createProAccess(createMockRewardedAds(), () => 1000, verifyWithTestKey);
    await reloaded.init();
    expect(reloaded.isProActive()).toBe(true);
    expect(reloaded.getProStatus()).toEqual({ active: true, source: "offline_key" });
  });

  it("не активирует неверный или пустой ключ и ничего не сохраняет", async () => {
    const storage = installStorage();
    const access = createProAccess(createMockRewardedAds(), () => 1000, verifyWithTestKey);
    await access.init();

    expect(await access.activateKey("garbage")).toBe(false);
    expect(await access.activateKey("   ")).toBe(false);
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus()).toEqual({ active: false, source: "none" });
    expect(storage.getItem(prefKey(PRO_LICENSE_PREF_KEY))).toBeNull();
  });

  it("реклама dismissed/failed/ошибка не открывает Pro", async () => {
    for (const result of ["dismissed", "failed"] as const) {
      installStorage();
      const access = createProAccess(createMockRewardedAds(result), () => 1000, verifyWithTestKey);
      await access.init();
      expect(await access.unlockByAd()).toBe(false);
      expect(access.isProActive()).toBe(false);
    }

    installStorage();
    const throwing: RewardedAdAdapter = {
      isAvailable: () => true,
      show: async () => {
        throw new Error("ad sdk error");
      },
    };
    const access = createProAccess(throwing, () => 1000, verifyWithTestKey);
    await access.init();
    expect(await access.unlockByAd()).toBe(false);
    expect(access.isProActive()).toBe(false);
  });

  it("реклама rewarded открывает Pro на 24 часа с точными границами", async () => {
    installStorage();
    const clock = { now: 1_000_000 };
    const access = createProAccess(createMockRewardedAds("rewarded"), () => clock.now, verifyWithTestKey);
    await access.init();

    expect(await access.unlockByAd()).toBe(true);
    const expiresAt = 1_000_000 + PRO_REWARDED_MS;
    expect(access.getProStatus()).toEqual({ active: true, source: "rewarded_24h", expiresAt });

    clock.now = expiresAt - 1;
    expect(access.isProActive()).toBe(true);

    clock.now = expiresAt;
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus().source).toBe("none");
  });

  it("перевод часов назад делает expiresAt больше now + 24ч недействительным", async () => {
    const storage = installStorage();
    const clock = { now: 5_000_000 };
    storage.setItem(prefKey(PRO_REWARDED_PREF_KEY), String(clock.now + PRO_REWARDED_MS + 1));
    const access = createProAccess(createMockRewardedAds(), () => clock.now, verifyWithTestKey);
    await access.init();
    expect(access.isProActive()).toBe(false);

    storage.setItem(prefKey(PRO_REWARDED_PREF_KEY), String(clock.now + PRO_REWARDED_MS));
    const exact = createProAccess(createMockRewardedAds(), () => clock.now, verifyWithTestKey);
    await exact.init();
    expect(exact.isProActive()).toBe(true);
  });

  it("ключ важнее рекламы", async () => {
    installStorage();
    const clock = { now: 2_000_000 };
    const access = createProAccess(createMockRewardedAds("rewarded"), () => clock.now, verifyWithTestKey);
    await access.init();

    expect(await access.unlockByAd()).toBe(true);
    expect(access.getProStatus().source).toBe("rewarded_24h");

    const key = await makeLicense('{"v":1,"tier":"pro"}');
    expect(await access.activateKey(key)).toBe(true);
    expect(access.getProStatus()).toEqual({ active: true, source: "offline_key" });
  });

  it("production-адаптер рекламы недоступен", async () => {
    expect(productionRewardedAds.isAvailable()).toBe(false);
    expect(await productionRewardedAds.show()).toBe("failed");

    installStorage();
    const access = createProAccess(productionRewardedAds, () => 1000, verifyWithTestKey);
    await access.init();
    expect(await access.unlockByAd()).toBe(false);
    expect(access.isProActive()).toBe(false);
  });

  it("при чистом хранилище Pro выключен до и после init", async () => {
    installStorage();
    const access = createProAccess(productionRewardedAds);
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus()).toEqual({ active: false, source: "none" });

    await access.init();
    expect(access.isProActive()).toBe(false);
    expect(access.getProStatus()).toEqual({ active: false, source: "none" });
  });

  it("пустой, повреждённый или подписанный чужим ключом ключ не открывает Pro", async () => {
    const badKeys = [
      "",
      "   ",
      "garbage",
      "RZM1",
      "RZM1..",
      "RZM1.eyJ2IjoxLCJ0aWVyIjoicHJvIn0.AAAA",
      await makeLicense('{"v":1,"tier":"pro"}'),
    ];
    for (const bad of badKeys) {
      const storage = installStorage();
      storage.setItem(prefKey(PRO_LICENSE_PREF_KEY), bad);
      const access = createProAccess(productionRewardedAds, () => 1000);
      await access.init();
      expect(access.isProActive(), JSON.stringify(bad)).toBe(false);
      expect(access.getProStatus()).toEqual({ active: false, source: "none" });
    }
  });

  it("повреждённое значение срока рекламного Pro не открывает доступ", async () => {
    for (const raw of ["NaN", "Infinity", "", "   ", "0", "-1", "abc", "0x10", "1e12"]) {
      const storage = installStorage();
      storage.setItem(prefKey(PRO_REWARDED_PREF_KEY), raw);
      const access = createProAccess(productionRewardedAds, () => 1000);
      await access.init();
      expect(access.isProActive(), JSON.stringify(raw)).toBe(false);
      expect(access.getProStatus()).toEqual({ active: false, source: "none" });
    }
  });

  it("requirePro и subscribe работают по статусу и при активации", async () => {
    installStorage();
    const access = createProAccess(createMockRewardedAds(), () => 1000, verifyWithTestKey);
    await access.init();
    let notifications = 0;
    const unsubscribe = access.subscribe(() => {
      notifications++;
    });

    let ran = 0;
    let locked = 0;
    requirePro(
      access,
      () => ran++,
      () => locked++,
    );
    expect({ ran, locked }).toEqual({ ran: 0, locked: 1 });

    expect(await access.activateKey(await makeLicense('{"v":1,"tier":"pro"}'))).toBe(true);
    expect(notifications).toBe(1);
    requirePro(
      access,
      () => ran++,
      () => locked++,
    );
    expect({ ran, locked }).toEqual({ ran: 1, locked: 1 });

    unsubscribe();
    expect(await access.unlockByAd()).toBe(true);
    expect(notifications).toBe(1);
  });
});
