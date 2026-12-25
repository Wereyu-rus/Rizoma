/**
 * Метрики видимой области WebView (visualViewport) для мобильных платформ.
 * CSS-переменные на `:root`:
 * - `--viz-h`    — высота видимой области (px),
 * - `--viz-top`  — смещение видимой области сверху (px),
 * - `--kb-inset` — высота экранной клавиатуры (px), 0 когда клавиатура закрыта.
 */

export interface ViewportMetrics {
  vizH: number;
  vizTop: number;
  kbInset: number;
}

/** Чистая функция расчёта метрик (удобна для unit-тестов без DOM). */
export function computeViewportMetrics(
  innerHeight: number,
  vvHeight: number,
  vvOffsetTop: number,
): ViewportMetrics {
  const kbInset = Math.max(0, innerHeight - (vvHeight + vvOffsetTop));
  return { vizH: vvHeight, vizTop: vvOffsetTop, kbInset };
}

let wired = false;

/** Подписать CSS-переменные метрик на `visualViewport`/`resize`/`orientationchange`. */
export function wireViewportMetrics(): void {
  if (wired) return;
  wired = true;

  const root = document.documentElement;
  const vv = window.visualViewport;
  if (vv) {
    const update = (): void => {
      const m = computeViewportMetrics(window.innerHeight, vv.height, vv.offsetTop);
      root.style.setProperty("--viz-h", m.vizH.toFixed(1) + "px");
      root.style.setProperty("--viz-top", m.vizTop.toFixed(1) + "px");
      root.style.setProperty("--kb-inset", m.kbInset.toFixed(1) + "px");
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
  }

  // Поле ввода может оказаться под клавиатурой/за нижней панелью — подкручиваем к нему.
  document.addEventListener("focusin", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const isField =
      target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
    if (!isField) return;
    if (!target.closest("#modalOverlay, #pageMode, #iconPicker")) return;
    window.setTimeout(() => {
      try {
        target.scrollIntoView({ block: "nearest" });
      } catch {
        // ignore
      }
    }, 150);
  });
}
