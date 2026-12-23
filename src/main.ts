import { BrowserStorageAdapter } from "./storage/BrowserStorageAdapter";
import { Store } from "./state/store";
import "./ui/styles/base.css";
import "./ui/styles/nodes.css";
import "./ui/styles/tools.css";
import "./ui/styles/modals.css";
import "./ui/styles/page.css";

async function bootstrap(): Promise<void> {
  const world = document.getElementById("world");
  if (world) {
    world.setAttribute("data-rizoma", "2.0");
  }

  const adapter = new BrowserStorageAdapter();
  const store = new Store();
  await store.init(adapter);

  const book = store.currentBook();
  if (world && book) {
    world.setAttribute("data-book", book.name);
    world.setAttribute("data-nodes", String(Object.keys(store.currentGraph().nodes).length));
  }
  if (book) {
    console.log(`Ризома 2.0: загружен раздел «${book.name}»`);
  }
}

void bootstrap();
