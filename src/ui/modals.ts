import { BOOK_STATUSES, resolveIcon, statusOf } from "../domain/constants";
import {
  buildBookMarkdown,
  buildBookText,
  buildNoteMarkdown,
  buildNoteText,
  sanitizeFileName,
} from "../domain/exportText";
import { findNodeInBook, pathStringFromIds, traverseGraph, viewOrDefault } from "../domain/graph";
import { genBookId } from "../domain/ids";
import { SNIPPET_TEMPLATES, WRITER_PRESETS } from "../domain/templates";
import type { SnippetId, WriterPresetId } from "../domain/templates";
import type { Book, BookStatus, Graph, Node as DomainNode, SearchScope } from "../domain/types";
import { confirmDialog } from "../storage/dialog";
import { normalizeLibrary } from "../storage/libraryNormalize";
import * as vault from "../storage/vault";
import type { UiContext } from "./context";
import { $, countWords, el, escapeHtml, getEl, toast } from "./dom";
import { highlightMatch } from "./richtext";

interface SearchHit {
  node: DomainNode;
  path: string[];
  book: Book;
}

interface LinkTargetHit {
  node: DomainNode;
  path: string[];
  book: Book;
}

interface HelpItem {
  badge: string;
  text: string;
}
interface HelpSection {
  id: string;
  icon: string;
  title: string;
  items: HelpItem[];
}
interface HelpTab {
  id: string;
  label: string;
  sections: HelpSection[];
}

const HELP_TABS: HelpTab[] = [
  {
    id: "basics",
    label: "🧩 Основы",
    sections: [
      {
        id: "qs",
        icon: "🚀",
        title: "Быстрый старт",
        items: [
          { badge: "+", text: "<b>Новый блок</b> (на ПК — двойной клик по пустому месту)." },
          { badge: "●", text: "Тяни круглый порт справа от блока к другому блоку — <b>связь</b>." },
          { badge: "↳", text: "Войти внутрь блока — <b>вложенность</b> (матрёшка)." },
          { badge: "📄", text: "Сделать блок <b>заметкой/текстом</b>; <b>⤢</b> — открыть полноэкранный редактор." },
          { badge: "🔗", text: "Внутри редактора выдели слово → <b>Связать</b> с нужным блоком." },
          { badge: "🔍", text: "Поиск по ветке, разделу, номеру (#42) и эмодзи-меткам." },
        ],
      },
      {
        id: "blocks",
        icon: "🧱",
        title: "Блоки",
        items: [
          { badge: "+", text: "Создать блок; новый не накладывается на существующие." },
          { badge: "полоска", text: "Двигать блок — тяни за тёмную полоску сверху." },
          { badge: "◢", text: "Размер по диагонали — тяни за треугольный уголок (у заметок размер фиксирован)." },
          { badge: "🎨", text: "Цвет обводки (6 цветов) и эмодзи-метка: 28 готовых + свой. На блоке один значок." },
          { badge: "#", text: "Номер блока всегда виден; счётчик символов — при редактировании." },
          { badge: "🗑", text: "Удалить выбранный блок (или <kbd>Delete</kbd>). Нумерация сжимается без дыр." },
        ],
      },
      {
        id: "nest",
        icon: "🪆",
        title: "Вложенность",
        items: [
          { badge: "↳", text: "Войти внутрь блока; внутри можно строить поддерево любой глубины." },
          { badge: "синий ↳", text: "Индикатор: внутри блока уже что-то есть." },
          { badge: "крошки", text: "Вернуться — тап по хлебным крошкам сверху." },
        ],
      },
      {
        id: "edges",
        icon: "🔗",
        title: "Связи",
        items: [
          { badge: "● →", text: "Тянуть от порта справа к другому блоку." },
          { badge: "авто", text: "Линии сами выбирают сторону соединения, чтобы не проходить под блоками." },
          { badge: "тап", text: "Настройка линии: толщина (1–4), вид (сплошная, пунктир, точки, штрих-пунктир, цепь)." },
          { badge: "🗑", text: "Удалить линию из панели или клавишей <kbd>Delete</kbd>." },
        ],
      },
      {
        id: "gestures",
        icon: "🖐",
        title: "Жесты и клавиатура",
        items: [
          { badge: "🖐", text: "Панорама — тяни по пустому месту." },
          { badge: "🤏", text: "Зум — щипок двумя пальцами (на ПК — колесо)." },
          { badge: "⌨", text: "<kbd>Ctrl/Cmd+C</kbd> / <kbd>V</kbd> — копировать/вставить, <kbd>Delete</kbd> — удалить, <kbd>Esc</kbd> — закрыть/снять выделение." },
        ],
      },
    ],
  },
  {
    id: "manuscript",
    label: "📄 Заметки и метки",
    sections: [
      {
        id: "page",
        icon: "📄",
        title: "Режим заметки и полноэкранный редактор",
        items: [
          { badge: "📄", text: "Включить режим заметки — блок станет компактной карточкой с заголовком, строкой-выжимкой и номером." },
          { badge: "⤢", text: "Открыть полноэкранный редактор. Счётчик вверху справа переключает символы/слова." },
          { badge: "✏️", text: "Заголовок задаётся сверху или через меню ≡ → «Заголовок»." },
          { badge: "≡", text: "Меню редактора: шрифт ±, выравнивание, защита глаз (4 темы), вверх/вниз, связать, метки, страницы, переход между заметками." },
          { badge: "⤒ ⤓", text: "Быстрый прыжок наверх/вниз текста." },
          { badge: "‹ ›", text: "Листание между заметками; внутри можно листать экранными страницами." },
          { badge: "📊", text: "Статистика: символы, слова, абзацы, время чтения." },
        ],
      },
      {
        id: "marks",
        icon: "🔗",
        title: "Метки-термины и переходы",
        items: [
          { badge: "выдели", text: "В редакторе выдели слово или фразу — появится плавающая кнопка <b>🔗 Связать</b> (или через меню ≡ → «Связать»)." },
          { badge: "выбор", text: "Откроется список всех блоков, где встречается это слово/фраза (с поиском и опцией «во всех разделах»). Выбери нужный блок или нажми «+ Создать новый блок»." },
          { badge: "вид", text: "В тексте редактора связанные термины подсвечиваются другим тоном и получают верхний значок <b>°</b> — видно прямо при чтении и печати." },
          { badge: "клик", text: "Нажми на термин <b>°</b> — откроется карточка цели с кнопками «⤢ Перейти к блоку», «🔗 Переназначить», «🗑 Удалить метку»." },
          { badge: "↩", text: "После перехода к блоку вверху появляется кнопка <b>↩ К тексту</b> — возвращает обратно в редактор на то же место." },
          { badge: "🏷", text: "Меню ≡ → «Метки» показывает все метки текущей заметки." },
        ],
      },
    ],
  },
  {
    id: "nav",
    label: "🔍 Поиск и порядок",
    sections: [
      {
        id: "search",
        icon: "🔍",
        title: "Поиск и эмодзи-рубрики",
        items: [
          { badge: "🔍", text: "Три области: <b>Эта ветка</b> (с матрёшкой), <b>Весь раздел</b>, <b>Все разделы</b>." },
          { badge: "#42", text: "Поиск по номеру блока: <kbd>#42</kbd> — точный, <kbd>42</kbd> — номер + текст." },
          { badge: "эмодзи", text: "Чипсы меток с количеством; нажми — фильтр по эмодзи, можно комбинировать с текстом." },
          { badge: "★", text: "Закрепить метку внутри текущего раздела; закреплённые — в кнопке <b>🏷</b> сверху." },
          { badge: "подсветка", text: "Фильтр подсвечивает блоки зелёным; если совпадения внутри ↳ — кнопка <b>⬇ Внутри: N</b> покажет скрытые блоки и перенесёт внутрь." },
        ],
      },
      {
        id: "books",
        icon: "🗂",
        title: "Разделы, статусы и «Продолжить»",
        items: [
          { badge: "🗂", text: "Меню ☰ → Разделы: создать, переименовать, удалить раздел." },
          { badge: "статус", text: "Статусы разделов: 🔵 В работе, ✅ Завершено, ❄️ Заморожено, 🗑 Брошено; есть фильтры." },
          { badge: "⏮", text: "Кнопка «Продолжить» в меню ☰ возвращает к последнему месту печати." },
          { badge: "🕘", text: "Недавние блоки — последние 5 изменённых с путём для быстрого перехода." },
        ],
      },
      {
        id: "archive",
        icon: "📦",
        title: "Мультивыделение, копирование и Архив",
        items: [
          { badge: "☑️", text: "Мультивыделение: тапай блоки или обведи рамкой." },
          { badge: "📋", text: "Копировать выделенное; вставка — кнопка <b>📋</b> в верхней панели (можно в другой раздел)." },
          { badge: "📦", text: "Архив: отправить блок или связку; сохраняются связи, размеры, внутренние миры и метка происхождения." },
          { badge: "⤴️", text: "Достать из архива (с новыми номерами) или удалить навсегда." },
        ],
      },
    ],
  },
  {
    id: "data",
    label: "💾 Данные",
    sections: [
      {
        id: "data",
        icon: "💾",
        title: "Автосохранение и резервные копии",
        items: [
          { badge: "авто", text: "Изменения сохраняются автоматически в браузере (localStorage) и при закрытии вкладки." },
          { badge: "внимание", text: "Автосохранение привязано к браузеру и устройству; очистка кэша удалит данные." },
          { badge: "📤", text: "Экспорт текущего раздела в .json (☰ → Экспорт) — резервная копия." },
          { badge: "📥", text: "Импорт раздела из .json (☰ → Импорт) — перенос на другое устройство." },
          { badge: "совет", text: "Периодически сохраняй экспорт в облако или файлы." },
        ],
      },
    ],
  },
];

/**
 * Модальные окна: меню, поиск, разделы, архив, недавние, справка, линковка термина,
 * карточка метки, список меток и статистика заметки.
 */
export class ModalsView {
  private readonly ctx: UiContext;
  private readonly modalOverlay: HTMLElement;
  private readonly modalContent: HTMLElement;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    this.modalOverlay = $("modalOverlay");
    this.modalContent = $("modalContent");
  }

  isOpen(): boolean {
    return this.modalOverlay.classList.contains("visible");
  }

  openModal(html: string): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.modalOverlay.contains(active)) active.blur();
    this.modalContent.classList.remove("vault-panel");
    this.modalContent.innerHTML = html;
    this.modalOverlay.classList.add("visible");
  }

  closeModal(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    this.modalOverlay.classList.remove("visible");
    this.modalContent.innerHTML = "";
    this.modalContent.onclick = null;
    this.modalContent.onchange = null;
  }

  // ===== Меню =====

  openMenu(): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>🌱 Ризома</h2><button class="modal-close" data-act="close">×</button></div>';
    if (store.library.lastEdited) {
      const ref = store.library.lastEdited;
      const book = store.library.books[ref.bookId];
      let title = book ? "Блок #" + (ref.num || "?") + " · " + book.name : "Последний блок";
      if (book) {
        const sanitized = sanitizePathForMenu(book, ref.path);
        let g: Graph = book.root;
        for (const id of sanitized) g = g.nodes[id].child ?? { nodes: {}, edges: [] };
        if (g.nodes[ref.nodeId]) title = "Блок #" + (g.nodes[ref.nodeId].num || "?") + " · " + book.name;
      }
      html +=
        '<div class="menu-item continue-item" data-act="continue">' +
        '<span class="mi-icon">⏮</span><span class="mi-label">Продолжить: ' +
        escapeHtml(title) +
        '</span><span class="mi-arrow">›</span></div>';
    }
    if (store.library.recentBlocks && store.library.recentBlocks.length > 0) {
      html +=
        '<div class="menu-item" data-act="recent"><span class="mi-icon">🕘</span><span class="mi-label">Недавние блоки (' +
        store.library.recentBlocks.length +
        ')</span><span class="mi-arrow">›</span></div>';
    }
    html +=
      '<div class="menu-item" data-act="books"><span class="mi-icon">🗂</span><span class="mi-label">Разделы</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="snippets"><span class="mi-icon">🪄</span><span class="mi-label">Вставить шаблон</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="archive"><span class="mi-icon">📦</span><span class="mi-label">Архив</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="import"><span class="mi-icon">📥</span><span class="mi-label">Импорт раздела</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="export"><span class="mi-icon">📤</span><span class="mi-label">Экспорт текущего раздела</span><span class="mi-arrow">›</span></div>';
    if (vault.isDesktopVault()) {
      html +=
        '<div class="menu-item" data-act="vault"><span class="mi-icon">💾</span><span class="mi-label">Vault и бэкапы</span><span class="mi-arrow">›</span></div>';
    }
    html +=
      '<div class="menu-item" data-act="help"><span class="mi-icon">❓</span><span class="mi-label">Справка</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="restart-tour"><span class="mi-icon">🎓</span><span class="mi-label">Пройти обучение заново</span><span class="mi-arrow">›</span></div>';
    this.openModal(html);
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      const menuEl = t.closest(".menu-item") as HTMLElement | null;
      const el2 = menuEl || (t.dataset.act === "close" ? t : null);
      if (!el2) return;
      const act = el2.dataset.act;
      if (act === "close") this.closeModal();
      else if (act === "continue") {
        this.closeModal();
        const r = store.library.lastEdited;
        if (r) this.ctx.canvas.jumpToRef(r, true);
      } else if (act === "recent") {
        this.closeModal();
        window.setTimeout(() => this.openRecentPanel(), 50);
      } else if (act === "books") {
        this.closeModal();
        window.setTimeout(() => this.openBooksPanel(), 50);
      } else if (act === "snippets") {
        this.closeModal();
        window.setTimeout(() => this.openSnippetPanel(), 55);
      } else if (act === "archive") {
        this.closeModal();
        window.setTimeout(() => this.openArchivePanel(), 50);
      } else if (act === "import") {
        this.closeModal();
        $("fileInput").click();
      } else if (act === "export") {
        this.closeModal();
        this.exportCurrentBook();
      } else if (act === "vault") {
        this.closeModal();
        window.setTimeout(() => this.openVaultPanel(), 50);
      } else if (act === "help") {
        this.closeModal();
        window.setTimeout(() => this.openHelp(), 50);
      } else if (act === "restart-tour") {
        this.closeModal();
        void this.ctx.onboarding.restartTour();
      }
    };
  }

  // ===== Недавние =====

  openRecentPanel(): void {
    const store = this.ctx.store;
    const recs = store.library.recentBlocks || [];
    let html =
      '<div class="modal-header"><h2>🕘 Недавние блоки</h2><button class="modal-close" data-act="close">×</button></div>';
    if (recs.length === 0) html += '<div class="search-empty">Пока нет недавно изменённых блоков</div>';
    else {
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        const book = store.library.books[r.bookId];
        const bName = book ? book.name : r.bookName || "Раздел";
        html +=
          '<div class="recent-item" data-rec-idx="' +
          i +
          '">' +
          '<div class="ri-title">#' +
          escapeHtml(String(r.num || "?")) +
          " · " +
          escapeHtml(bName) +
          "</div>" +
          '<div class="ri-preview">' +
          escapeHtml(r.preview || "") +
          "</div>" +
          '<div class="ri-origin">📍 ' +
          escapeHtml(pathStringFromIds(book, r.path)) +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const item = t.closest(".recent-item") as HTMLElement | null;
      if (item) {
        const idx = parseInt(item.dataset.recIdx ?? "0", 10);
        const rec = store.library.recentBlocks && store.library.recentBlocks[idx];
        if (rec) {
          this.closeModal();
          this.ctx.canvas.jumpToRef(rec, true);
        }
      }
    };
  }

  // ===== Архив =====

  openArchivePanel(): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>📦 Архив</h2><button class="modal-close" data-act="close">×</button></div>';
    if (store.library.archive.length === 0) html += '<div class="search-empty">Архив пуст</div>';
    else {
      for (let i = store.library.archive.length - 1; i >= 0; i--) {
        const a = store.library.archive[i];
        html +=
          '<div class="archive-item" data-arch-id="' +
          a.id +
          '">' +
          '<div class="ai-title">' +
          escapeHtml(a.title) +
          "</div>" +
          '<div class="ai-preview">' +
          escapeHtml(a.preview) +
          "</div>" +
          '<div class="ai-origin">📍 ' +
          escapeHtml(a.origin) +
          "</div>" +
          '<div class="ai-actions">' +
          '<button class="restore" data-act="restore" data-arch-id="' +
          a.id +
          '">⤴️ Достать</button>' +
          '<button class="delete" data-act="delete-arch" data-arch-id="' +
          a.id +
          '">🗑 Удалить навсегда</button>' +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.modalContent.onclick = async (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const archId = t.dataset.archId;
      if (!archId) return;
      if (t.dataset.act === "delete-arch") {
        if (!(await confirmDialog("Удалить этот элемент из архива навсегда?"))) return;
        store.deleteArchiveItem(archId);
        this.closeModal();
        this.openArchivePanel();
        return;
      }
      if (t.dataset.act === "restore") {
        const archItem = store.library.archive.find((x) => x.id === archId);
        if (!archItem) return;
        const c = this.ctx.viewport.worldCenter();
        store.restoreArchiveItem(archId, c.x, c.y);
        this.closeModal();
        this.ctx.canvas.render();
        toast("⤴️ Возвращено из архива: " + archItem.title);
      }
    };
  }

  // ===== Разделы =====

  openBooksPanel(): void {
    const store = this.ctx.store;
    let currentFilter = "all";
    const renderBooksModal = (): void => {
      let tabsHtml = '<div class="status-tabs">';
      const tabDefs = [
        { k: "all", label: "Все" },
        { k: "progress", label: "🔵 В работе" },
        { k: "done", label: "✅ Завершено" },
        { k: "frozen", label: "❄️ Заморожено" },
        { k: "abandoned", label: "🗑 Брошено" },
      ];
      tabDefs.forEach((t) => {
        tabsHtml +=
          '<button class="status-tab' +
          (currentFilter === t.k ? " active" : "") +
          '" data-filter="' +
          t.k +
          '">' +
          t.label +
          "</button>";
      });
      tabsHtml += "</div>";
      let html =
        '<div class="modal-header"><h2>🗂 Разделы</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<div class="book-actions"><button class="tool" data-act="new" style="font-size:13px;padding:7px 12px">+ Новый раздел</button></div>' +
        tabsHtml;
      const ids = Object.keys(store.library.books);
      let shown = 0;
      for (const id of ids) {
        const b = store.library.books[id];
        const stKey = statusOf(b);
        if (currentFilter !== "all" && stKey !== currentFilter) continue;
        shown++;
        const cur = id === store.library.currentBookId;
        const st = this.bookStats(b);
        html +=
          '<div class="book-item' +
          (cur ? " current" : "") +
          " status-" +
          stKey +
          '" data-book="' +
          id +
          '">' +
          '<div class="book-name">' +
          escapeHtml(b.name) +
          '<span class="book-meta">' +
          st.count +
          " блоков · " +
          st.chars +
          " символов</span></div>" +
          '<select class="status-select" data-book="' +
          id +
          '" title="Статус раздела">';
        Object.keys(BOOK_STATUSES).forEach((k) => {
          const meta = BOOK_STATUSES[k as BookStatus];
          html +=
            '<option value="' +
            k +
            '"' +
            (k === stKey ? " selected" : "") +
            ">" +
            meta.icon +
            " " +
            meta.label +
            "</option>";
        });
        html +=
          "</select>" +
          '<button data-act="rename" data-book="' +
          id +
          '" title="Переименовать">✏️</button>' +
          (ids.length > 1 ? '<button data-act="delete" data-book="' + id + '" title="Удалить">🗑</button>' : "") +
          "</div>";
      }
      if (shown === 0) html += '<div class="search-empty">Разделов с таким статусом нет</div>';
      this.openModal(html);
      this.modalContent.onclick = async (e) => {
        const t = e.target as HTMLElement;
        const filterBtn = t.closest(".status-tab") as HTMLElement | null;
        if (filterBtn) {
          currentFilter = filterBtn.dataset.filter ?? "all";
          renderBooksModal();
          return;
        }
        if (t.closest(".status-select")) return;
        const act = t.dataset.act;
        if (act === "close") {
          this.closeModal();
          return;
        }
        if (act === "new") {
          this.openNewBookPresetModal();
          return;
        }
        const bookId = t.dataset.book;
        if (act === "rename" && bookId) {
          const b = store.library.books[bookId];
          this.openRenameBookModal(
            b.name,
            (name) => {
              store.renameBook(bookId, name);
              renderBooksModal();
              this.ctx.canvas.updateCrumbs();
            },
            () => renderBooksModal(),
          );
          return;
        }
        if (act === "delete" && bookId) {
          if (Object.keys(store.library.books).length <= 1) return;
          const bb = store.library.books[bookId];
          if (!(await confirmDialog("Удалить раздел «" + bb.name + "»?"))) return;
          store.deleteBook(bookId);
          this.ctx.viewport.applyView();
          this.ctx.canvas.render();
          this.ctx.panels.updatePinnedUI();
          renderBooksModal();
          return;
        }
        const item = t.closest(".book-item") as HTMLElement | null;
        if (item && item.dataset.book) {
          const targetId = item.dataset.book;
          this.closeModal();
          if (targetId !== store.library.currentBookId) this.ctx.canvas.switchBook(targetId);
        }
      };
      this.modalContent.onchange = (e) => {
        const sel = e.target as HTMLSelectElement;
        if (sel.classList.contains("status-select")) {
          const bid = sel.dataset.book ?? "";
          store.setBookStatus(bid, sel.value as BookStatus);
          this.ctx.canvas.updateCrumbs();
          renderBooksModal();
        }
      };
    };
    renderBooksModal();
  }

  private createNewBook(): void {
    this.ctx.store.createBook();
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.panels.updatePinnedUI();
    this.closeModal();
    toast("🗂 Раздел создан");
  }

  /** Диалог выбора каркаса нового раздела: пустой или один из писательских пресетов. */
  private openNewBookPresetModal(): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>🗂 Новый раздел</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<p class="nb-hint">Выберите каркас нового раздела или начните с чистого листа.</p>' +
      '<div class="preset-grid">' +
      '<button class="preset-card" data-preset="empty">' +
      '<span class="preset-icon">📄</span>' +
      '<span class="preset-name">Пустой раздел</span>' +
      '<span class="preset-desc">Чистый холст без блоков.</span>' +
      "</button>";
    for (const p of WRITER_PRESETS) {
      html +=
        '<button class="preset-card" data-preset="' +
        p.id +
        '">' +
        '<span class="preset-icon">' +
        escapeHtml(p.icon) +
        "</span>" +
        '<span class="preset-name">' +
        escapeHtml(p.name) +
        "</span>" +
        '<span class="preset-desc">' +
        escapeHtml(p.description) +
        "</span>" +
        "</button>";
    }
    html += "</div>";
    this.openModal(html);
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const card = t.closest(".preset-card") as HTMLElement | null;
      if (!card) return;
      const presetId = card.dataset.preset;
      if (!presetId || presetId === "empty") {
        this.createNewBook();
        return;
      }
      const book = store.createBookFromPreset(presetId as WriterPresetId);
      this.ctx.viewport.applyView();
      this.ctx.canvas.render();
      this.ctx.panels.updatePinnedUI();
      this.closeModal();
      toast("Создан раздел «" + book.name + "»");
    };
  }

  // ===== Вставка готовых заготовок (сниппетов) =====

  openSnippetPanel(): void {
    const store = this.ctx.store;
    let filter: "all" | "writer" | "everyday" = "all";

    const render = (): void => {
      const tabs: Array<{ k: "all" | "writer" | "everyday"; label: string }> = [
        { k: "all", label: "Все" },
        { k: "writer", label: "✍️ Писательские" },
        { k: "everyday", label: "🏠 Повседневные" },
      ];
      let tabsHtml = '<div class="scope-tabs snippet-tabs">';
      for (const tab of tabs) {
        tabsHtml +=
          '<button class="scope-tab snippet-tab' +
          (filter === tab.k ? " active" : "") +
          '" data-filter="' +
          tab.k +
          '">' +
          tab.label +
          "</button>";
      }
      tabsHtml += "</div>";

      const items = SNIPPET_TEMPLATES.filter((s) => filter === "all" || s.category === filter);
      let html =
        '<div class="modal-header"><h2>🪄 Вставить заготовку в раздел</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<p class="nb-hint">Готовые блоки и связи добавятся на текущий холст. Существующие заметки останутся на месте, новые блоки не будут их перекрывать.</p>' +
        tabsHtml +
        '<div class="preset-grid snippet-grid">';
      for (const s of items) {
        html +=
          '<button class="preset-card snippet-card" data-snippet="' +
          s.id +
          '" data-category="' +
          s.category +
          '">' +
          '<span class="preset-icon">' +
          escapeHtml(s.icon) +
          "</span>" +
          '<span class="preset-name">' +
          escapeHtml(s.name) +
          "</span>" +
          '<span class="preset-desc">' +
          escapeHtml(s.description) +
          "</span></button>";
      }
      html += "</div>";
      this.openModal(html);

      this.modalContent.onclick = (e) => {
        const t = e.target as HTMLElement;
        if (t.closest('[data-act="close"]')) {
          this.closeModal();
          return;
        }
        const tab = t.closest(".snippet-tab") as HTMLElement | null;
        if (tab) {
          filter = (tab.dataset.filter ?? "all") as "all" | "writer" | "everyday";
          render();
          return;
        }
        const card = t.closest(".snippet-card") as HTMLElement | null;
        if (!card) return;
        const snippetId = card.dataset.snippet as SnippetId | undefined;
        if (!snippetId) return;
        const meta = SNIPPET_TEMPLATES.find((s) => s.id === snippetId);
        store.applySnippetToCurrentGraph(snippetId);
        this.ctx.viewport.applyView();
        this.ctx.canvas.render();
        this.ctx.canvas.updateEmptyHint();
        this.ctx.panels.updatePinnedUI();
        this.closeModal();
        toast("🪄 Вставлена заготовка: " + (meta ? meta.name : snippetId));
      };
    };

    render();
  }

  /** Встроенное окно переименования (не зависит от window.prompt в WebView2/WebKitGTK). */
  private openRenameBookModal(
    initial: string,
    onApply: (name: string) => void,
    onCancel: () => void,
  ): void {
    const html =
      '<div class="modal-header"><h2>✏️ Переименовать раздел</h2><button class="modal-close" data-act="cancel">×</button></div>' +
      '<input type="text" class="search-input" id="renameBookInput" value="' +
      escapeHtml(initial) +
      '" placeholder="Название раздела..." autocomplete="off">' +
      '<div class="book-actions">' +
      '<button class="tool" id="renameBookApply" style="font-size:13px;padding:7px 12px">Сохранить</button>' +
      '<button class="tool" id="renameBookCancel" style="font-size:13px;padding:7px 12px">Отмена</button>' +
      "</div>";
    this.openModal(html);
    const input = getEl<HTMLInputElement>("renameBookInput");
    const apply = (): void => {
      const value = (input?.value || "").trim();
      if (!value) return;
      this.closeModal();
      onApply(value);
    };
    const cancel = (): void => {
      this.closeModal();
      onCancel();
    };
    if (input) {
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          apply();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      });
      input.focus();
      input.select();
    }
    const applyBtn = getEl("renameBookApply");
    if (applyBtn) applyBtn.onclick = apply;
    const cancelBtn = getEl("renameBookCancel");
    if (cancelBtn) cancelBtn.onclick = cancel;
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="cancel"]')) cancel();
    };
  }

  private bookStats(book: Book): { count: number; chars: number } {
    let count = 0;
    let chars = 0;
    traverseGraph(book.root, (n) => {
      count++;
      chars += (n.text || "").length;
    });
    return { count, chars };
  }

  // ===== Поиск =====

  openSearchPanel(): void {
    const store = this.ctx.store;
    const defaultScope: SearchScope = store.path.length > 0 ? "branch" : "book";
    let currentScope: SearchScope = defaultScope;
    const html =
      '<div class="modal-header"><h2>🔍 Поиск</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<input type="text" class="search-input" id="searchInput" placeholder="Слово, фраза или номер блока (#42)..." autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<div class="scope-tabs" id="scopeTabs">' +
      '<button class="scope-tab" data-scope="branch">🌿 Эта ветка</button>' +
      '<button class="scope-tab" data-scope="book">📖 Весь раздел</button>' +
      '<button class="scope-tab" data-scope="all">🗂 Все разделы</button>' +
      "</div>" +
      '<div id="emojiChips" class="emoji-chips"></div>' +
      '<button id="btnHighlightEmoji" class="search-highlight-btn" style="display:none">✨ Подсветить на полотне</button>' +
      '<div id="searchResults"><div class="search-empty">Введи запрос или выбери эмодзи</div></div>';
    this.openModal(html);

    const input = getEl<HTMLInputElement>("searchInput");
    const scopeTabs = getEl("scopeTabs");
    const chipsBox = getEl("emojiChips");
    const highlightBtn = getEl("btnHighlightEmoji");
    if (!input || !scopeTabs || !chipsBox || !highlightBtn) return;
    let currentEmoji: string | null = store.activeEmojiFilter || null;

    const updateScopeTabsUI = (): void => {
      const btns = scopeTabs.querySelectorAll(".scope-tab");
      for (const b of Array.from(btns)) {
        (b as HTMLElement).classList.toggle("active", (b as HTMLElement).dataset.scope === currentScope);
      }
      if (store.path.length === 0) {
        const branchBtn = scopeTabs.querySelector('[data-scope="branch"]');
        if (branchBtn) branchBtn.textContent = "🌿 Это древо";
      }
    };

    const getSearchTargets = (): { book: Book; graph: Graph; basePath: string[] }[] => {
      if (currentScope === "all") {
        return Object.values(store.library.books).map((b) => ({ book: b, graph: b.root, basePath: [] as string[] }));
      }
      const book = store.currentBook();
      if (!book) return [];
      if (currentScope === "branch" && store.path.length > 0) {
        return [{ book, graph: store.currentGraph(), basePath: store.path.slice() }];
      }
      return [{ book, graph: book.root, basePath: [] as string[] }];
    };

    const rebuildChips = (): void => {
      const targets = getSearchTargets();
      const stats: Record<string, { emoji: string; count: number }> = {};
      for (const t of targets) {
        const st = this.collectEmojiStatsFromGraph(t.graph);
        for (const k of Object.keys(st)) {
          if (!stats[k]) stats[k] = { emoji: k, count: 0 };
          stats[k].count += st[k].count;
        }
      }
      const pinned = store.getBookPinned();
      const keySet: Record<string, boolean> = {};
      Object.keys(stats).forEach((k) => {
        keySet[k] = true;
      });
      if (currentScope !== "all") pinned.forEach((k) => (keySet[k] = true));
      const keys = Object.keys(keySet);
      keys.sort((a, b) => {
        const pa = pinned.indexOf(a);
        const pb = pinned.indexOf(b);
        if (pa !== -1 || pb !== -1) {
          if (pa === -1) return 1;
          if (pb === -1) return -1;
          return pa - pb;
        }
        return (stats[b] ? stats[b].count : 0) - (stats[a] ? stats[a].count : 0);
      });
      chipsBox.innerHTML = "";
      if (keys.length === 0) {
        chipsBox.innerHTML = '<span style="font-size:12px;color:#6c7c92">Эмодзи-меток пока нет</span>';
        return;
      }
      keys.forEach((k) => {
        const count = stats[k] ? stats[k].count : 0;
        const isPin = store.isPinnedEmoji(k);
        const chip = el<HTMLDivElement>("div", "emoji-chip" + (currentEmoji === k ? " active" : ""));
        chip.innerHTML = "<span>" + escapeHtml(k) + '</span><span class="cnt">' + count + "</span>";
        if (currentScope !== "all") {
          const pinBtn = el<HTMLButtonElement>("button", "pin-btn" + (isPin ? " pinned" : ""), isPin ? "★" : "☆");
          pinBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            store.togglePinEmoji(k);
            this.ctx.panels.updatePinnedUI();
            rebuildChips();
            updateHighlightBtn();
          });
          chip.appendChild(pinBtn);
        }
        chip.addEventListener("click", () => {
          currentEmoji = currentEmoji === k ? null : k;
          rebuildChips();
          updateHighlightBtn();
          runSearch();
        });
        chipsBox.appendChild(chip);
      });
    };

    const updateHighlightBtn = (): void => {
      if (currentEmoji) {
        highlightBtn.style.display = "block";
        highlightBtn.textContent = "✨ Подсветить на полотне: " + currentEmoji;
      } else highlightBtn.style.display = "none";
    };

    let searchSeq = 0;
    const runSearch = async (): Promise<void> => {
      const seq = ++searchSeq;
      const raw = input.value.trim().normalize("NFC");
      const qLower = raw.toLowerCase().normalize("NFC");
      const results: SearchHit[] = [];
      if (raw || currentEmoji) {
        try {
          const found = await this.ctx.store.search({
            text: raw,
            scope: currentScope,
            emoji: currentEmoji ?? undefined,
          });
          if (seq !== searchSeq) return;
          for (const r of found) {
            const book = store.library.books[r.bookId];
            if (!book) continue;
            const ref = findNodeInBook(book, r.nodeId);
            if (!ref) continue;
            results.push({ node: ref.node, path: r.path.slice(), book });
          }
        } catch (err) {
          console.error("[search] ошибка поиска:", err);
          toast("Ошибка поиска: " + ((err as Error).message || String(err)), 2200);
        }
      }
      if (seq !== searchSeq) return;
      this.renderResults(qLower, currentEmoji, results);
    };

    updateScopeTabsUI();
    scopeTabs.onclick = (e) => {
      const btn = (e.target as HTMLElement).closest(".scope-tab") as HTMLElement | null;
      if (!btn) return;
      currentScope = (btn.dataset.scope ?? "book") as SearchScope;
      updateScopeTabsUI();
      rebuildChips();
      updateHighlightBtn();
      runSearch();
    };
    input.addEventListener("input", runSearch);
    input.addEventListener("change", runSearch);
    input.addEventListener("compositionend", runSearch);
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        runSearch();
        input.blur();
      }
    });
    highlightBtn.onclick = () => {
      if (!currentEmoji) return;
      this.ctx.panels.setEmojiFilter(currentEmoji);
      this.closeModal();
      const hiddenCount = store.findHiddenEmojiMatches(currentEmoji).length;
      if (hiddenCount > 0) toast("Подсвечено: " + currentEmoji + ". Внутри поддеревьев: " + hiddenCount, 2200);
      else toast("Подсвечено: " + currentEmoji);
    };
    rebuildChips();
    updateHighlightBtn();
    runSearch();
    input.focus();
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const r = t.closest(".search-result") as HTMLElement | null;
      if (r && r.dataset.bookId && r.dataset.nodeId) {
        this.jumpToResult(r.dataset.bookId, r.dataset.nodeId, JSON.parse(r.dataset.path || "[]") as string[]);
      }
    };
  }

  private collectEmojiStatsFromGraph(rootGraph: Graph): Record<string, { emoji: string; count: number }> {
    const stats: Record<string, { emoji: string; count: number }> = {};
    const walk = (g: Graph): void => {
      for (const id of Object.keys(g.nodes)) {
        const n = g.nodes[id];
        const ic = resolveIcon(n.icon);
        if (ic) {
          if (!stats[ic]) stats[ic] = { emoji: ic, count: 0 };
          stats[ic].count++;
        }
        if (n.child) walk(n.child);
      }
    };
    walk(rootGraph);
    return stats;
  }

  private renderResults(q: string, emoji: string | null, results: SearchHit[]): void {
    const box = getEl("searchResults");
    if (!box) return;
    if (!q && !emoji) {
      box.innerHTML = '<div class="search-empty">Введи запрос или выбери эмодзи</div>';
      return;
    }
    if (results.length === 0) {
      box.innerHTML = '<div class="search-empty">Ничего не найдено</div>';
      return;
    }
    let html = "";
    for (let i = 0; i < results.length && i < 150; i++) {
      const r = results[i];
      const ic = resolveIcon(r.node.icon);
      const pathJson = JSON.stringify(r.path).replace(/'/g, "&#39;").replace(/"/g, "&quot;");
      const displayText =
        r.node.type === "page" && r.node.pageTitle ? r.node.pageTitle + " · " + (r.node.text || "") : r.node.text || "";
      html +=
        '<div class="search-result" data-book-id="' +
        r.book.id +
        '" data-node-id="' +
        r.node.id +
        '" data-path="' +
        pathJson +
        '">' +
        '<div class="sr-text">' +
        (ic ? escapeHtml(ic) + " " : "") +
        (r.node.type === "page" ? "📄 " : "") +
        "§" +
        (r.node.num || "?") +
        " · " +
        highlightMatch(displayText, q) +
        "</div>" +
        '<div class="sr-path">' +
        escapeHtml(pathStringFromIds(r.book, r.path)) +
        "</div></div>";
    }
    if (results.length > 150) html += '<div class="search-empty">…и ещё ' + (results.length - 150) + "</div>";
    box.innerHTML = html;
  }

  private jumpToResult(bookId: string, nodeId: string, path: string[]): void {
    this.closeModal();
    this.ctx.canvas.jumpToRef({ bookId, path, nodeId }, false);
  }

  // ===== Эмодзи-совпадения во вложенных графах =====

  openEmojiMatchesModal(emoji: string, matches: { bookId: string; bookName: string; path: string[]; nodeId: string; num: number | string; text: string }[]): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>⬇ ' +
      escapeHtml(emoji) +
      ' внутри поддеревьев</h2><button class="modal-close" data-act="close">×</button></div>';
    if (!matches || matches.length === 0) html += '<div class="search-empty">Скрытых совпадений нет</div>';
    else {
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const book = store.library.books[m.bookId];
        let preview = (m.text || "").trim().replace(/\s+/g, " ");
        if (preview.length > 70) preview = preview.slice(0, 70) + "…";
        html +=
          '<div class="nested-match-item" data-match-idx="' +
          i +
          '">' +
          '<div class="ni-title">' +
          escapeHtml(emoji) +
          " §" +
          escapeHtml(String(m.num)) +
          " · " +
          escapeHtml(m.bookName) +
          "</div>" +
          '<div class="ni-preview">' +
          escapeHtml(preview || "(без текста)") +
          "</div>" +
          '<div class="ni-origin">📍 ' +
          escapeHtml(pathStringFromIds(book, m.path)) +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const item = t.closest(".nested-match-item") as HTMLElement | null;
      if (item) {
        const idx = parseInt(item.dataset.matchIdx ?? "0", 10);
        const target = matches[idx];
        if (target) {
          this.closeModal();
          this.ctx.canvas.jumpToRef(target, false);
          toast("Переход к " + emoji + " §" + target.num);
        }
      }
    };
  }

  // ===== Линковка термина =====

  openLinkTargetModal(term: string, existingIdx: number | null): void {
    const store = this.ctx.store;
    const html =
      '<div class="modal-header"><h2>🔗 Связать «' +
      escapeHtml(term) +
      '»</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<p style="font-size:12px;color:#8fa3bb;margin:0 0 10px">Выбери блок, к которому будет вести эта метка (или создай новый блок для термина).</p>' +
      '<input type="text" class="search-input" id="linkSearchInput" value="' +
      escapeHtml(term) +
      '" placeholder="Поиск по блокам..." autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<label class="search-opt"><input type="checkbox" id="linkAllBooks"> Искать во всех разделах</label>' +
      '<div class="book-actions"><button class="tool" id="btnCreateTargetBlock" style="font-size:13px;padding:7px 12px">+ Создать новый блок «' +
      escapeHtml(term) +
      '»</button></div>' +
      '<div id="linkTargetResults"></div>';
    this.openModal(html);

    const input = getEl<HTMLInputElement>("linkSearchInput");
    const allCheck = getEl<HTMLInputElement>("linkAllBooks");
    const resultsBox = getEl("linkTargetResults");
    const createBtn = getEl("btnCreateTargetBlock");
    if (!input || !allCheck || !resultsBox || !createBtn) return;

    const runSearch = (): void => {
      const q = input.value.trim().normalize("NFC").toLowerCase().normalize("NFC");
      if (!q) {
        resultsBox.innerHTML = '<div class="search-empty">Введи слово для поиска</div>';
        return;
      }
      const allBooks = allCheck.checked ? Object.values(store.library.books) : [store.currentBook()].filter((b): b is Book => !!b);
      const results: LinkTargetHit[] = [];
      for (const bk of allBooks) {
        const walk = (g: Graph, path: string[]): void => {
          for (const id of Object.keys(g.nodes)) {
            const n = g.nodes[id];
            const hay = ((n.text || "") + " " + (n.pageTitle || "")).normalize("NFC").toLowerCase();
            if (hay.indexOf(q) !== -1) {
              const skipCurrent = this.ctx.page.currentNode && bk.id === this.ctx.page.currentBookId && id === this.ctx.page.currentNode.id;
              if (!skipCurrent) results.push({ book: bk, node: n, path: path.slice() });
            }
            if (n.child) walk(n.child, path.concat([id]));
          }
        };
        walk(bk.root, []);
      }
      if (results.length === 0) {
        resultsBox.innerHTML = '<div class="search-empty">Совпадений нет. Можно создать новый блок кнопкой выше.</div>';
        return;
      }
      let rHtml = "";
      for (let i = 0; i < results.length && i < 50; i++) {
        const r = results[i];
        const disp = (r.node.pageTitle ? r.node.pageTitle + " · " : "") + (r.node.text || "");
        const pathJson = JSON.stringify(r.path).replace(/'/g, "&#39;").replace(/"/g, "&quot;");
        rHtml +=
          '<div class="link-target-item" data-book-id="' +
          r.book.id +
          '" data-node-id="' +
          r.node.id +
          '" data-path="' +
          pathJson +
          '">' +
          '<div class="sr-text">§' +
          (r.node.num || "?") +
          " · " +
          highlightMatch(disp, q) +
          "</div>" +
          '<div class="sr-path">' +
          escapeHtml(pathStringFromIds(r.book, r.path)) +
          "</div></div>";
      }
      resultsBox.innerHTML = rHtml;
    };

    input.addEventListener("input", runSearch);
    input.addEventListener("change", runSearch);
    input.addEventListener("compositionend", runSearch);
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        runSearch();
        input.blur();
      }
    });
    allCheck.addEventListener("change", runSearch);
    runSearch();
    input.focus();

    createBtn.onclick = () => {
      const book = store.currentBook();
      if (!book) return;
      const newN = store.createTargetNode(term);
      this.ctx.page.applyTermMark(term, book.id, store.path.slice(), newN.id, existingIdx);
      this.closeModal();
      toast("Создан блок «" + term + "» и добавлена метка");
    };

    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const item = t.closest(".link-target-item") as HTMLElement | null;
      if (item) {
        const bid = item.dataset.bookId ?? "";
        const nid = item.dataset.nodeId ?? "";
        const pth = JSON.parse(item.dataset.path || "[]") as string[];
        this.ctx.page.applyTermMark(term, bid, pth, nid, existingIdx);
        this.closeModal();
      }
    };
  }

  // ===== Карточка метки =====

  openMarkDetailsModal(idx: number): void {
    const n = this.ctx.page.currentNode;
    if (!n || !n.termMarks || !n.termMarks[idx]) return;
    const mark = n.termMarks[idx];
    const store = this.ctx.store;
    const tb = store.library.books[mark.targetBookId];
    const found = tb ? findNodeInBook(tb, mark.targetNodeId) : null;
    let html =
      '<div class="modal-header"><h2>🏷 Метка «' +
      escapeHtml(mark.term) +
      '»</h2><button class="modal-close" data-act="close">×</button></div>';
    if (found && tb) {
      const tNode = found.node;
      const title = (tNode.pageTitle || ((tNode.text || "").split("\n")[0] || "Блок")).slice(0, 40);
      let prev = (tNode.text || "").trim().replace(/\s+/g, " ");
      if (prev.length > 120) prev = prev.slice(0, 120) + "…";
      html +=
        '<div class="archive-item">' +
        '<div class="ai-title">§' +
        (tNode.num || "?") +
        " · " +
        escapeHtml(title) +
        "</div>" +
        '<div class="ai-preview">' +
        escapeHtml(prev || "(без текста)") +
        "</div>" +
        '<div class="ai-origin">📍 ' +
        escapeHtml(pathStringFromIds(tb, found.path)) +
        "</div></div>";
    } else {
      html += '<div class="search-empty" style="color:#ff9b9b">Блок-цель не найден (возможно, удалён).</div>';
    }
    html +=
      '<div class="book-actions">' +
      (found ? '<button class="tool" id="mdGo" style="font-size:13px;padding:7px 12px">⤢ Перейти к блоку</button>' : "") +
      '<button class="tool" id="mdReassign" style="font-size:13px;padding:7px 12px">🔗 Переназначить</button>' +
      '<button class="tool" id="mdDelete" style="font-size:13px;padding:7px 12px;color:#ffb0b0">🗑 Удалить метку</button>' +
      "</div>";
    this.openModal(html);

    const goBtn = getEl("mdGo");
    if (goBtn)
      goBtn.onclick = () => {
        this.closeModal();
        this.ctx.page.goToMarkTarget(mark);
      };
    const reassignBtn = getEl("mdReassign");
    if (reassignBtn)
      reassignBtn.onclick = () => {
        this.closeModal();
        this.openLinkTargetModal(mark.term, idx);
      };
    const deleteBtn = getEl("mdDelete");
    if (deleteBtn)
      deleteBtn.onclick = () => {
        this.closeModal();
        this.ctx.page.removeTermMark(idx);
      };
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="close"]')) this.closeModal();
    };
  }

  // ===== Список меток =====

  openMarksListModal(): void {
    const n = this.ctx.page.currentNode;
    if (!n) return;
    const marks = n.termMarks || [];
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>🏷 Метки в заметке</h2><button class="modal-close" data-act="close">×</button></div>';
    if (marks.length === 0) {
      html += '<div class="search-empty">Меток пока нет. Выдели слово в тексте и нажми «🔗 Связать».</div>';
    } else {
      for (let i = 0; i < marks.length; i++) {
        const m = marks[i];
        const tb = store.library.books[m.targetBookId];
        const found = tb ? findNodeInBook(tb, m.targetNodeId) : null;
        const targetTitle = found
          ? "§" + (found.node.num || "?") + " · " + ((found.node.pageTitle || found.node.text || "").split("\n")[0] || "").slice(0, 30)
          : "цель удалена";
        const targetPath = tb ? pathStringFromIds(tb, found ? found.path : []) : "";
        html +=
          '<div class="mark-item" data-mark-idx="' +
          i +
          '">' +
          '<div class="mi-title">«' +
          escapeHtml(m.term) +
          "» → " +
          escapeHtml(targetTitle) +
          "</div>" +
          '<div class="mi-origin">📍 ' +
          escapeHtml(targetPath) +
          "</div>" +
          '<div class="mi-actions">' +
          (found ? '<button class="go">Перейти</button>' : "") +
          '<button class="reassign">Переназначить</button>' +
          '<button class="delete">Удалить</button>' +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const item = t.closest(".mark-item") as HTMLElement | null;
      if (!item) return;
      const idx = parseInt(item.dataset.markIdx ?? "0", 10);
      const mark = (n.termMarks || [])[idx];
      if (!mark) return;
      if (t.classList.contains("go")) {
        this.closeModal();
        this.ctx.page.goToMarkTarget(mark);
      } else if (t.classList.contains("reassign")) {
        this.closeModal();
        this.openLinkTargetModal(mark.term, idx);
      } else if (t.classList.contains("delete")) {
        this.closeModal();
        this.ctx.page.removeTermMark(idx);
      }
    };
  }

  // ===== Статистика =====

  openStatsModal(text: string): void {
    this.openModal(
      '<div class="modal-header"><h2>📊 Статистика заметки</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<p style="font-size:14px;line-height:1.7">Символов: <b>' +
        text.length +
        "</b><br>" +
        "Слов: <b>" +
        countWords(text) +
        "</b><br>" +
        "Абзацев: <b>" +
        text.split(/\n+/).filter(Boolean).length +
        "</b><br>" +
        "Время чтения (≈200 сл/мин): <b>" +
        Math.max(1, Math.round(countWords(text) / 200)) +
        " мин.</b></p>",
    );
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="close"]')) this.closeModal();
    };
  }

  // ===== Справка =====

  openHelp(): void {
    const helpState = { tab: "basics", query: "", open: new Set<string>(["basics:qs"]) };
    const stripHtml = (s: string): string => String(s).replace(/<[^>]*>/g, "");

    this.openModal(
      '<div class="modal-header"><h2>🌱 Ризома — Справка</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<div class="h-toolbar">' +
        '<input type="text" class="h-search" id="helpSearch" placeholder="Поиск по справке..." autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
        '<button class="h-toggle-all" id="helpToggleAll">Развернуть всё</button>' +
        '<button class="h-toggle-all" id="helpStartTour">🎓 Обучение</button>' +
        "</div>" +
        '<div class="h-tabs" id="helpTabs"></div>' +
        '<div id="helpBody"></div>',
    );

    const tabsEl = getEl("helpTabs");
    if (tabsEl) {
      HELP_TABS.forEach((t) => {
        const b = el<HTMLButtonElement>("button", "h-tab" + (t.id === helpState.tab ? " active" : ""), t.label);
        b.dataset.tab = t.id;
        tabsEl.appendChild(b);
      });
    }

    const renderBody = (): void => {
      const body = getEl("helpBody");
      if (!body) return;
      const q = helpState.query.trim().toLowerCase().normalize("NFC");
      let html = "";

      if (q) {
        let found = false;
        HELP_TABS.forEach((tab) => {
          tab.sections.forEach((sec) => {
            const titleMatch = sec.title.normalize("NFC").toLowerCase().indexOf(q) !== -1;
            const matchedItems = sec.items.filter((it) => {
              const hay = (stripHtml(it.text) + " " + it.badge).normalize("NFC").toLowerCase();
              return hay.indexOf(q) !== -1;
            });
            if (titleMatch || matchedItems.length) {
              found = true;
              const itemsToShow = titleMatch ? sec.items : matchedItems;
              html +=
                '<div class="h-acc open">' +
                '<div class="h-acc-head">' +
                '<span class="h-ico">' +
                sec.icon +
                "</span>" +
                '<span class="h-title">' +
                sec.title +
                '<span class="h-section-tab">' +
                tab.label +
                "</span></span>" +
                '<span class="h-arrow">▸</span>' +
                '</div><div class="h-acc-body">';
              itemsToShow.forEach((it) => {
                html +=
                  '<div class="h-item"><span class="h-badge">' +
                  it.badge +
                  '</span><span class="h-text">' +
                  it.text +
                  "</span></div>";
              });
              html += "</div></div>";
            }
          });
        });
        if (!found) {
          html = '<div class="h-empty">Ничего не найдено по запросу «' + escapeHtml(helpState.query) + "»</div>";
        }
      } else {
        const tab = HELP_TABS.find((t) => t.id === helpState.tab) || HELP_TABS[0];
        tab.sections.forEach((sec) => {
          const key = tab.id + ":" + sec.id;
          const isOpen = helpState.open.has(key);
          html +=
            '<div class="h-acc' +
            (isOpen ? " open" : "") +
            '">' +
            '<div class="h-acc-head" data-key="' +
            key +
            '">' +
            '<span class="h-ico">' +
            sec.icon +
            "</span>" +
            '<span class="h-title">' +
            sec.title +
            "</span>" +
            '<span class="h-arrow">▸</span>' +
            '</div><div class="h-acc-body">';
          sec.items.forEach((it) => {
            html +=
              '<div class="h-item"><span class="h-badge">' +
              it.badge +
              '</span><span class="h-text">' +
              it.text +
              "</span></div>";
          });
          html += "</div></div>";
        });
      }

      body.innerHTML = html;

      const tabs = getEl("helpTabs");
      if (tabs) {
        for (const b of Array.from(tabs.children)) {
          (b as HTMLElement).classList.toggle("active", (b as HTMLElement).dataset.tab === helpState.tab && !helpState.query.trim());
        }
      }

      const toggleBtn = getEl("helpToggleAll");
      if (toggleBtn) {
        if (helpState.query.trim()) toggleBtn.style.display = "none";
        else {
          toggleBtn.style.display = "";
          const curTab = HELP_TABS.find((t) => t.id === helpState.tab) || HELP_TABS[0];
          const allOpen = curTab.sections.every((s) => helpState.open.has(curTab.id + ":" + s.id));
          toggleBtn.textContent = allOpen ? "Свернуть всё" : "Развернуть всё";
        }
      }
    };

    const helpSearch = getEl<HTMLInputElement>("helpSearch");
    if (helpSearch) {
      const syncHelpQuery = (): void => {
        helpState.query = helpSearch.value.normalize("NFC");
        renderBody();
      };
      helpSearch.addEventListener("input", syncHelpQuery);
      helpSearch.addEventListener("change", syncHelpQuery);
      helpSearch.addEventListener("compositionend", syncHelpQuery);
      helpSearch.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          syncHelpQuery();
          helpSearch.blur();
        }
      });
    }

    const toggleAll = getEl("helpToggleAll");
    if (toggleAll)
      toggleAll.onclick = () => {
        const tab = HELP_TABS.find((t) => t.id === helpState.tab) || HELP_TABS[0];
        const allOpen = tab.sections.every((s) => helpState.open.has(tab.id + ":" + s.id));
        tab.sections.forEach((s) => {
          const key = tab.id + ":" + s.id;
          if (allOpen) helpState.open.delete(key);
          else helpState.open.add(key);
        });
        renderBody();
      };

    const startTourBtn = getEl("helpStartTour");
    if (startTourBtn)
      startTourBtn.onclick = () => {
        this.closeModal();
        void this.ctx.onboarding.restartTour();
      };

    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const tabBtn = t.closest(".h-tab") as HTMLElement | null;
      if (tabBtn) {
        helpState.tab = tabBtn.dataset.tab ?? "basics";
        helpState.query = "";
        const search = getEl<HTMLInputElement>("helpSearch");
        if (search) search.value = "";
        renderBody();
        return;
      }
      const head = t.closest(".h-acc-head") as HTMLElement | null;
      if (head) {
        if (helpState.query.trim()) return;
        const key = head.dataset.key;
        if (!key) return;
        if (helpState.open.has(key)) helpState.open.delete(key);
        else helpState.open.add(key);
        renderBody();
      }
    };

    renderBody();
  }

  // ===== Импорт / Экспорт =====

  async exportCurrentBook(): Promise<void> {
    const store = this.ctx.store;
    const book = store.currentBook();
    if (!book) return;
    const data = {
      format: "plot-blueprint-book",
      version: 194,
      name: book.name,
      status: book.status,
      pinnedEmojis: book.pinnedEmojis || [],
      nextNum: book.nextNum,
      root: book.root,
    };
    const json = JSON.stringify(data, null, 1);
    const name = sanitizeFileName(book.name) + ".json";
    // В десктопе браузерный `<a download>` молча игнорируется — сохраняем через
    // нативный диалог; в браузере оставляем Blob-скачивание.
    if (vault.isDesktopVault()) {
      try {
        const path = await vault.saveTextFile(name, json, "json");
        if (path) toast("📤 Экспорт раздела: " + path, 2400);
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("📤 Экспорт раздела: " + book.name);
  }

  importBookFromFile(file: File): void {
    const store = this.ctx.store;
    const reader = new FileReader();
    reader.onerror = () => {
      toast("Ошибка чтения файла: " + (reader.error?.message || "не удалось открыть"), 4000);
    };
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as {
          format?: string;
          name?: string;
          status?: string;
          nextNum?: number;
          pinnedEmojis?: unknown;
          root?: Graph;
          books?: Record<string, Book>;
          archive?: unknown;
          nodes?: Record<string, DomainNode>;
          edges?: Graph["edges"];
          view?: { x: number; y: number; z: number };
        };
        if (!data || typeof data !== "object") throw new Error("Некорректный JSON");
        if (data.format === "plot-blueprint-book" && data.root && typeof data.root === "object") {
          const id = genBookId();
          store.library.books[id] = {
            id,
            name: data.name || file.name.replace(/\.json$/, ""),
            root: data.root,
            nextNum: data.nextNum || 1,
            status: BOOK_STATUSES[data.status as BookStatus] ? (data.status as BookStatus) : "progress",
            pinnedEmojis: Array.isArray(data.pinnedEmojis)
              ? data.pinnedEmojis.filter((e): e is string => typeof e === "string")
              : [],
          };
          store.library.currentBookId = id;
          store.path = [];
          normalizeLibrary(store.library);
          store.view = viewOrDefault(store.currentBook()?.root.view);
          this.ctx.panels.setEmojiFilter(null);
          this.ctx.viewport.applyView();
          this.ctx.canvas.render();
          store.scheduleSave();
          this.ctx.panels.updatePinnedUI();
          toast("📥 Раздел импортирован");
        } else if (data.books && typeof data.books === "object" && !Array.isArray(data.books)) {
          let count = 0;
          let firstId: string | null = null;
          for (const bid of Object.keys(data.books)) {
            const src = data.books[bid];
            if (!src || typeof src !== "object") continue;
            const nid = genBookId();
            store.library.books[nid] = { ...src, id: nid };
            if (!BOOK_STATUSES[store.library.books[nid].status]) {
              store.library.books[nid].status = "progress";
            }
            if (!Array.isArray(store.library.books[nid].pinnedEmojis)) {
              store.library.books[nid].pinnedEmojis = [];
            }
            if (!firstId) firstId = nid;
            count++;
          }
          if (count === 0) throw new Error("Файл не содержит разделов");
          if (Array.isArray(data.archive)) {
            store.library.archive = store.library.archive.concat(data.archive as typeof store.library.archive);
          }
          normalizeLibrary(store.library);
          if (firstId) {
            store.library.currentBookId = firstId;
            store.path = [];
          }
          store.scheduleSave();
          this.ctx.canvas.render();
          this.ctx.panels.updatePinnedUI();
          toast("📥 Импортировано разделов: " + count);
        } else if (data.nodes && typeof data.nodes === "object" && Array.isArray(data.edges)) {
          const bid = genBookId();
          store.library.books[bid] = {
            id: bid,
            name: file.name.replace(/\.json$/, "") || "Импорт",
            root: { nodes: data.nodes, edges: data.edges, view: data.view },
            nextNum: 1,
            status: "progress",
            pinnedEmojis: [],
          };
          store.library.currentBookId = bid;
          store.path = [];
          normalizeLibrary(store.library);
          store.view = viewOrDefault(store.currentBook()?.root.view);
          this.ctx.panels.setEmojiFilter(null);
          this.ctx.viewport.applyView();
          this.ctx.canvas.render();
          store.scheduleSave();
          this.ctx.panels.updatePinnedUI();
          toast("📥 Импортировано");
        } else {
          throw new Error("Неизвестный формат");
        }
      } catch (err) {
        toast("Ошибка импорта: " + ((err as Error).message || String(err)), 4000);
      }
    };
    reader.readAsText(file);
  }

  // ===== Vault и бэкапы (desktop only) =====

  openVaultPanel(): void {
    const render = async (): Promise<void> => {
      let path = "";
      let backups: vault.BackupInfo[] = [];
      try {
        path = await vault.getVaultPath();
        backups = await vault.listBackups();
      } catch (err) {
        toast("Ошибка Vault: " + (err as Error).message, 2200);
      }
      let mobile = false;
      try {
        mobile = await vault.isMobilePlatform();
      } catch {
        mobile = false;
      }
      const note = this.ctx.page.getLastOpenedNote();

      let html =
        '<div class="modal-header"><h2>💾 Vault и данные</h2><button class="modal-close" data-act="close">×</button></div>';
      html += '<div class="vault-section-title">📁 Папка хранилища</div>';
      html += '<div class="vault-path">' + escapeHtml(path) + "</div>";
      if (mobile) {
        html += '<div class="vault-hint">Хранилище расположено во внутренней папке приложения</div>';
      } else {
        html +=
          '<div class="book-actions"><button class="tool" data-act="choose-vault" style="font-size:13px;padding:7px 12px">📁 Сменить папку...</button></div>';
      }

      html += '<div class="vault-section-title">🛟 Резервные копии</div>';
      html +=
        '<div class="book-actions"><button class="tool" data-act="backup-now" style="font-size:13px;padding:7px 12px">+ Создать бэкап</button></div>';
      if (backups.length === 0) {
        html += '<div class="search-empty">Резервных копий пока нет</div>';
      } else {
        for (const b of backups) {
          html +=
            '<div class="archive-item">' +
            '<div class="ai-title">' +
            escapeHtml(b.name) +
            "</div>" +
            '<div class="ai-preview">' +
            formatBytes(b.size) +
            " · " +
            formatTime(b.createdMs) +
            "</div>" +
            '<div class="ai-actions">' +
            '<button class="restore" data-act="restore-backup" data-path="' +
            escapeHtml(b.path) +
            '">↩ Восстановить</button>' +
            "</div></div>";
        }
      }

      html += '<div class="vault-section-title">🗄 Вся библиотека</div>';
      html +=
        '<div class="book-actions">' +
        '<button class="tool" data-act="export-riz" style="font-size:13px;padding:7px 12px">📤 Экспорт (.riz)</button>' +
        '<button class="tool" data-act="import-riz" style="font-size:13px;padding:7px 12px">📥 Импорт (.riz / .json)</button>' +
        "</div>";

      html += '<div class="vault-section-title">📄 Экспорт раздела</div>';
      html +=
        '<div class="book-actions vault-export-section">' +
        '<button class="tool" data-act="export-section-txt" style="font-size:13px;padding:7px 12px">📄 В .txt</button>' +
        '<button class="tool" data-act="export-section-md" style="font-size:13px;padding:7px 12px">📝 В .md</button>' +
        "</div>";

      if (note) {
        html += '<div class="vault-section-title">🗒 Экспорт заметки</div>';
        html +=
          '<div class="book-actions vault-export-section">' +
          '<button class="tool" data-act="export-note-txt" style="font-size:13px;padding:7px 12px">📄 В .txt</button>' +
          '<button class="tool" data-act="export-note-md" style="font-size:13px;padding:7px 12px">📝 В .md</button>' +
          "</div>";
      }

      this.openModal(html);
      this.modalContent.classList.add("vault-panel");
      this.modalContent.onclick = (e) => {
        void this.handleVaultAction(e, render).catch((err: unknown) => {
          toast("Ошибка: " + ((err as Error).message || String(err)), 3000);
        });
      };
    };
    void render().catch((err: unknown) => {
      toast("Ошибка Vault: " + ((err as Error).message || String(err)), 3000);
    });
  }

  private async handleVaultAction(e: MouseEvent, render: () => Promise<void>): Promise<void> {
    const el = (e.target as HTMLElement).closest("[data-act]") as HTMLElement | null;
    if (!el) return;
    const act = el.dataset.act;

    if (act === "close") {
      this.closeModal();
      return;
    }
    if (act === "choose-vault") {
      try {
        const path = await vault.chooseVaultFolder();
        if (path) {
          await this.ctx.store.reloadFromDisk();
          this.refreshCanvasAfterReload();
          toast("Папка хранилища: " + path, 2200);
        }
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      await render();
      return;
    }
    if (act === "backup-now") {
      try {
        await vault.backupVault();
        toast("🛟 Резервная копия создана");
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      await render();
      return;
    }
    if (act === "restore-backup") {
      const path = el.dataset.path;
      if (!path) return;
      if (!(await confirmDialog("Восстановить библиотеку из этой копии? Текущие данные будут заменены."))) return;
      try {
        await vault.restoreBackup(path);
        await this.ctx.store.reloadFromDisk();
        this.refreshCanvasAfterReload();
        this.closeModal();
        toast("↩ Библиотека восстановлена");
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      return;
    }
    if (act === "export-riz") {
      try {
        const path = await vault.exportFullLibrary();
        if (path) toast("📤 Экспорт: " + path, 2400);
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      return;
    }
    if (act === "import-riz") {
      try {
        const summary = await vault.importFullLibrary();
        if (summary) {
          await this.ctx.store.reloadFromDisk();
          this.refreshCanvasAfterReload();
          this.closeModal();
          toast("📥 " + summary, 2200);
        }
      } catch (err) {
        toast("Ошибка: " + (err as Error).message, 2200);
      }
      return;
    }
    if (act === "export-section-txt" || act === "export-section-md") {
      await this.exportSectionAs(act === "export-section-md" ? "md" : "txt");
      return;
    }
    if (act === "export-note-txt" || act === "export-note-md") {
      await this.exportNoteAs(act === "export-note-md" ? "md" : "txt");
    }
  }

  private async exportSectionAs(format: "txt" | "md"): Promise<void> {
    const book = this.ctx.store.currentBook();
    if (!book) return;
    const content = format === "md" ? buildBookMarkdown(book) : buildBookText(book);
    const name = sanitizeFileName(book.name) + (format === "md" ? ".md" : ".txt");
    try {
      const path = await vault.saveTextFile(name, content, format);
      if (path) toast("📤 Сохранено: " + path, 2400);
    } catch (err) {
      toast("Ошибка: " + (err as Error).message, 2200);
    }
  }

  private async exportNoteAs(format: "txt" | "md"): Promise<void> {
    const node = this.ctx.page.getLastOpenedNote();
    if (!node) return;
    const content = format === "md" ? buildNoteMarkdown(node) : buildNoteText(node);
    const title = node.pageTitle || "заметка";
    const name = sanitizeFileName(title) + (format === "md" ? ".md" : ".txt");
    try {
      const path = await vault.saveTextFile(name, content, format);
      if (path) toast("📤 Сохранено: " + path, 2400);
    } catch (err) {
      toast("Ошибка: " + (err as Error).message, 2200);
    }
  }

  private refreshCanvasAfterReload(): void {
    this.ctx.panels.setEmojiFilter(null);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.panels.updatePinnedUI();
  }

  wire(): void {
    this.modalOverlay.addEventListener("click", (e) => {
      if (e.target === this.modalOverlay) this.closeModal();
    });
    const btnSnippets = getEl("btnSnippets");
    if (btnSnippets) btnSnippets.addEventListener("click", () => this.openSnippetPanel());
    const btnSnippetsFab = getEl("btnSnippetsFab");
    if (btnSnippetsFab) btnSnippetsFab.addEventListener("click", () => this.openSnippetPanel());
    $("fileInput").addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement;
      const f = input.files && input.files[0];
      if (!f) return;
      input.value = "";
      this.importBookFromFile(f);
    });
  }
}

function sanitizePathForMenu(book: Book, path: string[] | null | undefined): string[] {
  if (!book || !Array.isArray(path)) return [];
  let g: Graph = book.root;
  const out: string[] = [];
  for (const id of path) {
    if (g && g.nodes && g.nodes[id] && g.nodes[id].child) {
      out.push(id);
      g = g.nodes[id].child as Graph;
    } else break;
  }
  return out;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КБ";
  return (bytes / 1024 / 1024).toFixed(1) + " МБ";
}

function formatTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "-" +
    pad(d.getMonth() + 1) +
    "-" +
    pad(d.getDate()) +
    " " +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes())
  );
}
