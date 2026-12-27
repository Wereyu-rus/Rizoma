import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => false),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  isTauri: isTauriMock,
}));

import { isOnboardingDone, resetOnboarding, setOnboardingDone } from "../src/storage/uiPrefs";
import {
  detectDeviceMode,
  deviceModeFromSignals,
  isMobileSignals,
  isMobileUserAgent,
} from "../src/ui/device";
import { TourController, getTutorialSteps } from "../src/ui/onboarding";

describe("Определение типа устройства", () => {
  const desktopSignals = {
    innerWidth: 1280,
    maxWidthMobile: false,
    coarsePointer: false,
    maxTouchPoints: 0,
    mobilePlatform: false,
  };

  it("возвращает desktop при отсутствии мобильных сигналов", () => {
    expect(isMobileSignals(desktopSignals)).toBe(false);
    expect(deviceModeFromSignals(desktopSignals)).toBe("desktop");
  });

  it("узкая ширина (<768) и matchMedia(max-width:767px) дают mobile", () => {
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 390 })).toBe("mobile");
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 767 })).toBe("mobile");
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 768 })).toBe("desktop");
    expect(deviceModeFromSignals({ ...desktopSignals, maxWidthMobile: true })).toBe("mobile");
  });

  it("мобильная платформа из Tauri всегда даёт mobile", () => {
    expect(deviceModeFromSignals({ ...desktopSignals, mobilePlatform: true })).toBe("mobile");
  });

  it("coarse pointer или touch дают mobile только при ширине меньше 1024", () => {
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 900, coarsePointer: true })).toBe("mobile");
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 900, maxTouchPoints: 5 })).toBe("mobile");
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 1024, coarsePointer: true })).toBe("desktop");
    expect(deviceModeFromSignals({ ...desktopSignals, innerWidth: 1200, maxTouchPoints: 5 })).toBe("desktop");
  });

  it("распознаёт мобильный User-Agent", () => {
    expect(isMobileUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
    expect(isMobileUserAgent("")).toBe(false);
    expect(isMobileUserAgent(null)).toBe(false);
  });

  function stubBrowser(opts: {
    width: number;
    narrow?: boolean;
    coarse?: boolean;
    ua?: string;
    touch?: number;
  }): void {
    vi.stubGlobal("window", {
      innerWidth: opts.width,
      matchMedia: (query: string) => ({
        matches: query.includes("max-width") ? !!opts.narrow : query.includes("coarse") ? !!opts.coarse : false,
      }),
    });
    vi.stubGlobal("navigator", {
      userAgent: opts.ua ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      maxTouchPoints: opts.touch ?? 0,
    });
  }

  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("detectDeviceMode: ПК по умолчанию", async () => {
    stubBrowser({ width: 1280 });
    expect(await detectDeviceMode()).toBe("desktop");
  });

  it("detectDeviceMode: узкий экран — mobile", async () => {
    stubBrowser({ width: 390, narrow: true });
    expect(await detectDeviceMode()).toBe("mobile");
  });

  it("detectDeviceMode: мобильный User-Agent — mobile (fallback без Tauri)", async () => {
    stubBrowser({ width: 1280, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
    expect(await detectDeviceMode()).toBe("mobile");
  });

  it("detectDeviceMode: touch-экран шириной меньше 1024 — mobile", async () => {
    stubBrowser({ width: 900, coarse: true, touch: 5 });
    expect(await detectDeviceMode()).toBe("mobile");
  });
});

describe("Состояние spotlight-тура", () => {
  it("содержит 8 шагов квеста в нужном порядке", () => {
    const steps = getTutorialSteps();
    expect(steps).toHaveLength(8);
    expect(steps.map((s) => s.id)).toEqual([
      "welcome",
      "create",
      "nesting",
      "back",
      "link",
      "templates",
      "terms",
      "compare",
    ]);
  });

  it("переключает шаги 1 → 8 и не выходит за границы", () => {
    const tour = new TourController();
    expect(tour.stepNumber).toBe(1);
    expect(tour.current.id).toBe("welcome");
    expect(tour.isFirst).toBe(true);
    expect(tour.isLast).toBe(false);

    for (let expected = 2; expected <= 8; expected++) {
      expect(tour.next()).toBe(true);
      expect(tour.stepNumber).toBe(expected);
    }
    expect(tour.current.id).toBe("compare");
    expect(tour.isLast).toBe(true);
    expect(tour.next()).toBe(false);
    expect(tour.stepNumber).toBe(8);
  });

  it("возврат назад и переход по индексу работают с ограничением границ", () => {
    const tour = new TourController();
    expect(tour.prev()).toBe(false);
    expect(tour.stepNumber).toBe(1);

    tour.goTo(3);
    expect(tour.stepNumber).toBe(4);
    expect(tour.current.id).toBe("back");
    expect(tour.prev()).toBe(true);
    expect(tour.stepNumber).toBe(3);

    tour.goTo(-10);
    expect(tour.stepNumber).toBe(1);
    tour.goTo(99);
    expect(tour.stepNumber).toBe(8);

    expect(tour.prev()).toBe(true);
    expect(tour.stepNumber).toBe(7);
  });

  it("пропуск и завершение деактивируют тур", () => {
    const skipped = new TourController();
    skipped.skip();
    expect(skipped.active).toBe(false);
    expect(skipped.next()).toBe(false);
    expect(skipped.prev()).toBe(false);

    const finished = new TourController();
    finished.goTo(7);
    expect(finished.stepNumber).toBe(8);
    finished.finish();
    expect(finished.active).toBe(false);
    expect(finished.next()).toBe(false);
  });
});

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

function installWindow(storage: MemoryStorage): void {
  vi.stubGlobal("window", {
    localStorage: storage,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
}

describe("Флаг обучения в uiPrefs", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
    storage = new MemoryStorage();
    installWindow(storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("в браузере пишет и читает rizoma_onboarding_done в localStorage", async () => {
    expect(await isOnboardingDone()).toBe(false);

    await setOnboardingDone(true);
    expect(storage.getItem("rizoma_onboarding_done")).toBe("1");
    expect(await isOnboardingDone()).toBe(true);

    await resetOnboarding();
    expect(storage.getItem("rizoma_onboarding_done")).toBe("0");
    expect(await isOnboardingDone()).toBe(false);

    await setOnboardingDone(true);
    await setOnboardingDone(false);
    expect(await isOnboardingDone()).toBe(false);
  });

  it("в Tauri использует app_state с ключом onboarding_done", async () => {
    isTauriMock.mockReturnValue(true);
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_app_state" ? "1" : undefined));

    expect(await isOnboardingDone()).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("get_app_state", { key: "onboarding_done" });

    await setOnboardingDone(true);
    expect(invokeMock).toHaveBeenCalledWith("set_app_state", { key: "onboarding_done", value: "1" });

    await resetOnboarding();
    expect(invokeMock).toHaveBeenLastCalledWith("set_app_state", { key: "onboarding_done", value: "0" });

    invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_app_state" ? "0" : undefined));
    expect(await isOnboardingDone()).toBe(false);
  });

  it("при ошибке Tauri-команды чтения откатывается на localStorage", async () => {
    isTauriMock.mockReturnValue(true);
    storage.setItem("rizoma_onboarding_done", "1");
    invokeMock.mockRejectedValue(new Error("no sqlite"));
    expect(await isOnboardingDone()).toBe(true);
  });
});
