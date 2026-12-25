import { createStorageAdapter } from "./storage/createStorageAdapter";
import { App } from "./ui/app";
import { toast } from "./ui/dom";
import { wireViewportMetrics } from "./ui/viewportMetrics";
import "./ui/styles/base.css";
import "./ui/styles/nodes.css";
import "./ui/styles/tools.css";
import "./ui/styles/modals.css";
import "./ui/styles/page.css";
import "./ui/styles/onboarding.css";

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error("[rizoma] Необработанный промис:", reason);
  toast("⚠️ Необработанная ошибка: " + message, 5000);
});

async function bootstrap(): Promise<void> {
  wireViewportMetrics();

  const world = document.getElementById("world");
  if (world) {
    world.setAttribute("data-rizoma", "2.0");
  }

  const app = new App();
  const adapter = await createStorageAdapter();
  await app.init(adapter);

  const book = app.store.currentBook();
  if (world && book) {
    world.setAttribute("data-book", book.name);
    world.setAttribute("data-nodes", String(Object.keys(app.store.currentGraph().nodes).length));
  }
  if (book) {
    console.log(`Ризома 2.0: загружен раздел «${book.name}»`);
  }
}

void bootstrap().catch((err: unknown) => {
  console.error("[rizoma] Не удалось запустить приложение:", err);
  const message = err instanceof Error ? err.message : String(err);
  toast("⚠️ Не удалось запустить приложение: " + message, 8000);
});
