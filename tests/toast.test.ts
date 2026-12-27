import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "../src/ui/dom";

function createToastElement(): {
  textContent: string;
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    contains: (name: string) => boolean;
  };
} {
  const classes = new Set<string>();
  return {
    textContent: "",
    classList: {
      add: (name: string) => {
        classes.add(name);
      },
      remove: (name: string) => {
        classes.delete(name);
      },
      contains: (name: string) => classes.has(name),
    },
  };
}

let toastEl: ReturnType<typeof createToastElement>;

beforeEach(() => {
  vi.useFakeTimers();
  toastEl = createToastElement();
  vi.stubGlobal("document", {
    getElementById: (id: string) => (id === "toast" ? toastEl : null),
  });
  vi.stubGlobal("window", {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("toast", () => {
  it("добавляет .visible и снимает его через 1400 мс", () => {
    toast("Привет");
    expect(toastEl.textContent).toBe("Привет");
    expect(toastEl.classList.contains("visible")).toBe(true);

    vi.advanceTimersByTime(1399);
    expect(toastEl.classList.contains("visible")).toBe(true);

    vi.advanceTimersByTime(1);
    expect(toastEl.classList.contains("visible")).toBe(false);
  });

  it("index.html не скрывает #toast через display:none", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(html);
    const css = styleMatch?.[1] ?? "";
    expect(css).not.toMatch(/#toast[^{}]*\{[^{}]*display\s*:\s*none/);
  });

  it("CSS тоста задаёт opacity:0 и .visible с opacity:1", () => {
    const css = readFileSync(
      join(process.cwd(), "src", "ui", "styles", "tools.css"),
      "utf8",
    );
    expect(css).toMatch(/#toast\s*\{[^}]*opacity\s*:\s*0/);
    expect(css).toMatch(/#toast\.visible\s*\{[^}]*opacity\s*:\s*1/);
  });
});
