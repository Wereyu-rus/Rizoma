import type { Store } from "../state/store";
import type { CanvasView } from "./canvas";
import type { ModalsView } from "./modals";
import type { OnboardingView } from "./onboarding";
import type { PageEditorView } from "./page";
import type { PanelsView } from "./panels";
import type { Viewport } from "./viewport";

/**
 * Общий контекст UI-слоя. Собирается в App и передаётся всем вью,
 * чтобы они могли обращаться друг к другу без жёстких импортов.
 */
export interface UiContext {
  store: Store;
  viewport: Viewport;
  canvas: CanvasView;
  panels: PanelsView;
  page: PageEditorView;
  modals: ModalsView;
  onboarding: OnboardingView;
}
