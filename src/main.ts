import "./ui/styles/base.css";
import "./ui/styles/nodes.css";
import "./ui/styles/tools.css";
import "./ui/styles/modals.css";
import "./ui/styles/page.css";
import "./ui/styles/onboarding.css";
import "./ui/styles/tutorial.css";
import "./pro/pro.css";
import { t } from "./i18n";
import { installPro } from "./pro";
import { createStorageAdapter } from "./storage/createStorageAdapter";
import { App } from "./ui/app";
import { toast } from "./ui/dom";
import { wireViewportMetrics } from "./ui/viewportMetrics";

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error(t("app.unhandledConsole"), reason);
  toast(t("app.unhandledError", { message }), 5000);
});

async function bootstrap(): Promise<void> {
  wireViewportMetrics();

  const world = document.getElementById("world");
  if (world) {
    world.setAttribute("data-rizoma", "2.0");
  }

  const app = new App();
  const adapter = await createStorageAdapter();
  try {
    await installPro(app);
  } catch (err) {
    console.error("[pro] init failed:", err);
  }
  await app.init(adapter);

  const book = app.store.currentBook();
  if (world && book) {
    world.setAttribute("data-book", book.name);
    world.setAttribute("data-nodes", String(Object.keys(app.store.currentGraph().nodes).length));
  }
  if (book) {
    console.log(t("app.loadedBook", { name: book.name }));
  }
}

void bootstrap().catch((err: unknown) => {
  console.error(t("app.bootstrapConsole"), err);
  const message = err instanceof Error ? err.message : String(err);
  toast(t("app.bootstrapError", { message }), 8000);
});
