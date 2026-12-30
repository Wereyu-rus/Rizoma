# Схема базы данных SQLite и FTS5 (Rizoma 2.0)

Структура реляционных таблиц и полнотекстового индекса для движка на базе SQLite (Tauri 2.0).

> **Примечание по подключению:** `PRAGMA foreign_keys = ON` — настройка per-connection.
> Rust-бэкенд обязан выполнять её при каждом новом соединении с базой.

---

## 1. DDL: Таблицы базы данных

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- ============================================================================
-- 1. КНИГИ / РАЗДЕЛЫ (BOOKS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY NOT NULL,              -- 'b' + 8 символов
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'progress'    -- progress|done|frozen|abandoned
        CHECK (status IN ('progress', 'done', 'frozen', 'abandoned')),
    next_num INTEGER NOT NULL DEFAULT 1,
    pinned_emojis TEXT NOT NULL DEFAULT '[]',  -- JSON-массив закрепленных эмодзи
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- ============================================================================
-- 2. УЗЛЫ И БЛОКИ (NODES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY NOT NULL,              -- 'n' + 8 символов (TEXT PK => неявный rowid)
    book_id TEXT NOT NULL,
    parent_id TEXT DEFAULT NULL,               -- NULL для корневого уровня
    num INTEGER NOT NULL,                      -- номер §N в рамках раздела
    text TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL DEFAULT 240,
    h REAL NOT NULL DEFAULT 56,
    custom_size INTEGER NOT NULL DEFAULT 0,
    color TEXT DEFAULT NULL,                   -- red|orange|yellow|green|blue|purple
    icon TEXT DEFAULT NULL,
    type TEXT DEFAULT NULL,                    -- 'page' или NULL

    -- атрибуты режима заметок
    page_title TEXT DEFAULT NULL,
    page_theme TEXT DEFAULT 'dark',            -- dark|sepia|green|night
    page_font_size INTEGER DEFAULT 18,
    page_align TEXT DEFAULT 'left',            -- left|justify|center

    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,

    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES nodes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_nodes_book_parent ON nodes(book_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_nodes_num ON nodes(book_id, num);

-- ============================================================================
-- 3. СВЯЗИ МЕЖДУ БЛОКАМИ (EDGES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS edges (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    parent_id TEXT DEFAULT NULL,               -- уровень графа, которому принадлежит ребро
    from_node_id TEXT NOT NULL,
    to_node_id TEXT NOT NULL,
    thickness REAL NOT NULL DEFAULT 1.5,
    dash TEXT NOT NULL DEFAULT 'solid'         -- solid|dashed|dotted|dashdot|chain
        CHECK (dash IN ('solid', 'dashed', 'dotted', 'dashdot', 'chain')),
    color TEXT DEFAULT NULL,                   -- ключ NODE_COLORS (red|orange|yellow|green|blue|purple) или NULL

    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES nodes(id) ON DELETE CASCADE
    -- from_node_id/to_node_id — мягкие ссылки (цель может быть удалена / висячее ребро)
);

CREATE INDEX IF NOT EXISTS idx_edges_nodes ON edges(from_node_id, to_node_id);

-- ============================================================================
-- 4. МЕТКИ-ТЕРМИНЫ ЗАМЕТОК (TERM_MARKS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS term_marks (
    id TEXT PRIMARY KEY NOT NULL,
    source_node_id TEXT NOT NULL,              -- заметка, содержащая термин
    term TEXT NOT NULL,
    target_book_id TEXT NOT NULL,
    target_node_id TEXT NOT NULL,
    target_path TEXT NOT NULL DEFAULT '[]',    -- JSON-массив ID пути к цели
    order_idx INTEGER NOT NULL DEFAULT 0,

    FOREIGN KEY (source_node_id) REFERENCES nodes(id) ON DELETE CASCADE
    -- target_book_id/target_node_id — мягкие ссылки (цель может быть удалена)
);

CREATE INDEX IF NOT EXISTS idx_term_marks_source ON term_marks(source_node_id);
CREATE INDEX IF NOT EXISTS idx_term_marks_term ON term_marks(term COLLATE NOCASE);

-- ============================================================================
-- 5. АРХИВ (ARCHIVE_ITEMS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS archive_items (
    id TEXT PRIMARY KEY NOT NULL,              -- 'a' + 8 символов
    title TEXT NOT NULL,
    preview TEXT NOT NULL,
    origin TEXT NOT NULL,
    fragment_data TEXT NOT NULL,               -- полный JSON-граф фрагмента
    created_at INTEGER NOT NULL
);

-- ============================================================================
-- 6. СОСТОЯНИЕ И МЕТАДАННЫЕ (APP_STATE)
-- ============================================================================
CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY NOT NULL,             -- current_book_id, last_edited, recent_blocks...
    value TEXT NOT NULL
);
```

---

## 2. Полнотекстовый поиск FTS5 (`nodes_fts`)

Внешняя виртуальная таблица: тексты хранятся только в `nodes`, FTS5 индексирует их без дублирования. Токенизатор `unicode61` c `remove_diacritics 2` (корректная работа с русским языком и диакритикой).

```sql
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    text,
    page_title,
    content='nodes',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
);

-- Синхронизация FTS5 при изменениях в nodes
CREATE TRIGGER IF NOT EXISTS trg_nodes_ai AFTER INSERT ON nodes BEGIN
    INSERT INTO nodes_fts(rowid, text, page_title)
    VALUES (new.rowid, new.text, coalesce(new.page_title, ''));
END;

CREATE TRIGGER IF NOT EXISTS trg_nodes_ad AFTER DELETE ON nodes BEGIN
    INSERT INTO nodes_fts(nodes_fts, rowid, text, page_title)
    VALUES ('delete', old.rowid, old.text, coalesce(old.page_title, ''));
END;

CREATE TRIGGER IF NOT EXISTS trg_nodes_au AFTER UPDATE ON nodes BEGIN
    INSERT INTO nodes_fts(nodes_fts, rowid, text, page_title)
    VALUES ('delete', old.rowid, old.text, coalesce(old.page_title, ''));
    INSERT INTO nodes_fts(rowid, text, page_title)
    VALUES (new.rowid, new.text, coalesce(new.page_title, ''));
END;
```

> Колонка `id` таблицы `nodes` имеет тип TEXT PRIMARY KEY, поэтому у таблицы есть неявный `rowid`, на который и ссылается `content_rowid='rowid'`.

---

## 3. Примеры запросов поиска

### Поиск по слову (FTS5) с ограничением по разделу:
```sql
SELECT n.id, n.book_id, n.num, n.page_title, n.text,
       snippet(nodes_fts, 1, '<b>', '</b>', '...', 12) AS matched
FROM nodes_fts
JOIN nodes n ON n.rowid = nodes_fts.rowid
WHERE nodes_fts MATCH 'конфликт*'
  AND n.book_id = :book_id
ORDER BY bm25(nodes_fts);
```

### Поиск по точному номеру блока (`#42`):
```sql
SELECT * FROM nodes WHERE book_id = :book_id AND num = 42;
```

---

## 4. Поля только в `library_json` (без проекции)

Некоторые расширения домена хранятся только в авторитетном JSON-документе `app_state.library_json` (в браузере — `localStorage` под `plot_blueprint_v194`) и **не входят** в реляционную проекцию `nodes`/`term_marks`/`edges` и полнотекстовый индекс `nodes_fts`:

- **`Node.sceneVersions?: SceneVersion[] | null`** — именованные снимки блока/ветки для Pro-функции «Варианты сцены»:
  - `id` — `'v'` + 8 символов, `name` — до 80 знаков, `createdAt` — мс эпохи;
  - `scope: "node" | "branch"`, `words`, `nodes`, `preview`;
  - `snapshot: Node` — клон узла без `sceneVersions` и `view` на любом уровне; для `scope: "node"` без `child`, для `scope: "branch"` — с нормализованным `child`;
  - массив иммутабелен (заменяется новым массивом), лимит — 20 вариантов на узел;
  - версия библиотеки остаётся `194`, поле необязательное: старые книги без него не меняются при нормализации.
- При загрузке `normalizeLibrary` (`src/storage/libraryNormalize.ts`) отбрасывает битые элементы `sceneVersions` (не-объекты, без строковых `id`/`name`, без объекта `snapshot`), чинит `snapshot.id = node.id` и числовые/строковые поля метаданных.
- При экспорте/импорте книги `bookIO` переназначает id узлов и **внутри снимков** (`snapshot.id`, `snapshot.child.nodes`, рёбра и `termMarks`), чтобы восстановление варианта после импорта ссылалось на новые id.
- Проекция SQLite (`books`, `nodes`, `edges`, `term_marks`) и FTS5 (`nodes_fts`) `sceneVersions` не видят: текст из снимков не попадает в поиск, а удаление/замена в основном дереве не трогает варианты. Rust-тест `scene_versions_survive_json_and_do_not_pollute_projection` подтверждает round-trip поля в `library_json` и отсутствие записи в `nodes`/FTS.
- **`Node.locked?: boolean`** — фиксация блока (запрет перетаскивания и ручного изменения размера; правка текста, цвет, метка, связи, вход внутрь и удаление разрешены):
  - хранится только значение `true`; при снятии замка поле удаляется;
  - `normalizeLibrary` (`src/storage/libraryNormalize.ts`) удаляет поле, если `locked !== true`, поэтому старые файлы и значения вроде `"yes"` читаются как незафиксированные;
  - в реляционную проекцию `nodes` и FTS5 поле не входит; SQL-миграция не требуется, источник истины — `app_state.library_json`.

## 5. Ключи `app_state` вне библиотеки

Таблица `app_state` хранит служебные значения в формате `TEXT`, не входящие в `library_json`:

- **`pro_license_key_v1`** — введённый офлайн-ключ Pro `RZM1.<payload>.<signature>` (payload содержит `tier`, `plan` и необязательный `exp` в Unix-секундах; ключи без `exp` бессрочные).
- **`pro_trial_v1`** — JSON `{ "startedAt": <мс>, "lastSeen": <мс> }` факта активации 24-часового пробного периода Pro. Дополнительно нативная метка хранится вне каталога приложения: Windows/macOS/iOS — Credential Manager/Keychain через `keyring` (сервис `com.wereyu.rizoma.trial`, пользователь `v1`), Linux — `$XDG_STATE_HOME/rizoma/trial-v1` (fallback `~/.local/state/rizoma/trial-v1`), Android — пока не создаётся (`unavailable`), Web — только `localStorage`. При удалении приложения `app_state` пропадает, а нативная метка на Windows/macOS/iOS/Linux остаётся до ручного удаления (см. `PRIVACY.md`).
- **`pro_appearance_v1`** — JSON выбранной темы/шрифтов/размера заметок Pro.
- **`onboarding_*`, `template_chosen_v1`** — UI-флаги онбординга и выбора стартового шаблона (`src/storage/uiPrefs.ts`).
