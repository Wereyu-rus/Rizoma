use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const MIGRATIONS: &str = include_str!("../migrations/001_schema.sql");
const LIBRARY_KEY: &str = "library_json";
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Монотонно возрастающий счётчик для служебных id проекции (рёбра, метки).
static PROJ_SEQ: AtomicU64 = AtomicU64::new(0);

/// Сериализует запись библиотеки: несколько одновременных `save_library`
/// (таймер + flush-and-close + ретрай) не должны конкурировать за write-lock SQLite
/// и перезаписывать более свежий снимок более старым.
static WRITE_LOCK: Mutex<()> = Mutex::new(());

/// Флаг «есть несохранённые в бэкап изменения»: взводится при каждом `save_library`
/// и сбрасывается `vault::auto_backup` после успешной ротации.
pub static DIRTY: AtomicBool = AtomicBool::new(false);

fn lock_writes() -> std::sync::MutexGuard<'static, ()> {
    WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Открыть соединение по конкретному пути с PRAGMA на каждое соединение
/// (см. docs/DATA_SCHEMA.md). Использует расширенный путь Windows при необходимости.
fn open_at(path: &Path) -> Result<Connection, String> {
    let fs_path = crate::vault::to_fs_path(path);
    let conn = Connection::open(fs_path).map_err(|e| e.to_string())?;
    conn.busy_timeout(BUSY_TIMEOUT).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

/// Открыть соединение с базой в текущем хранилище Vault.
fn open(app: &AppHandle) -> Result<Connection, String> {
    let path = crate::vault::db_path(app)?;
    open_at(&path)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Создать схему (DDL + FTS5 + триггеры), если её ещё нет. Идемпотентно.
pub fn migrate_path(path: &Path) -> Result<(), String> {
    let _guard = lock_writes();
    let conn = open_at(path)?;
    migrate_conn(&conn)
}

fn migrate_conn(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(MIGRATIONS).map_err(|e| e.to_string())?;
    migrate_soft_links(conn)?;
    migrate_edge_color(conn)
}

/// Выполняется в блокирующем пуле, чтобы не вешать главный поток WebView.
#[tauri::command]
pub async fn migrate(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::vault::db_path(&app)?;
        migrate_path(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ссылки на удалённые узлы/разделы легальны в JSON-домене (карточка
/// «Блок-цель не найден»), поэтому у `term_marks.target_*` и `edges.*_node_id`
/// не должно быть жёстких FK. Для уже существующих баз из беты пересоздаём
/// эти таблицы без мягких FK (это проекция, она пересобирается при сохранении).
fn migrate_soft_links(conn: &Connection) -> Result<(), String> {
    let term_fks = foreign_key_columns(conn, "term_marks")?;
    if term_fks
        .iter()
        .any(|c| c == "target_book_id" || c == "target_node_id")
    {
        conn.execute_batch(
            "DROP TABLE term_marks; \
             CREATE TABLE term_marks ( \
               id TEXT PRIMARY KEY NOT NULL, \
               source_node_id TEXT NOT NULL, \
               term TEXT NOT NULL, \
               target_book_id TEXT NOT NULL, \
               target_node_id TEXT NOT NULL, \
               target_path TEXT NOT NULL DEFAULT '[]', \
               order_idx INTEGER NOT NULL DEFAULT 0, \
               FOREIGN KEY (source_node_id) REFERENCES nodes(id) ON DELETE CASCADE \
             ); \
             CREATE INDEX IF NOT EXISTS idx_term_marks_source ON term_marks(source_node_id); \
             CREATE INDEX IF NOT EXISTS idx_term_marks_term ON term_marks(term COLLATE NOCASE);",
        )
        .map_err(|e| e.to_string())?;
    }

    let edge_fks = foreign_key_columns(conn, "edges")?;
    if edge_fks
        .iter()
        .any(|c| c == "from_node_id" || c == "to_node_id")
    {
        conn.execute_batch(
            "DROP TABLE edges; \
             CREATE TABLE edges ( \
               id TEXT PRIMARY KEY NOT NULL, \
               book_id TEXT NOT NULL, \
               parent_id TEXT DEFAULT NULL, \
               from_node_id TEXT NOT NULL, \
               to_node_id TEXT NOT NULL, \
               thickness REAL NOT NULL DEFAULT 1.5, \
               dash TEXT NOT NULL DEFAULT 'solid' \
                 CHECK (dash IN ('solid', 'dashed', 'dotted', 'dashdot', 'chain')), \
               color TEXT DEFAULT NULL, \
               FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE, \
               FOREIGN KEY (parent_id) REFERENCES nodes(id) ON DELETE CASCADE \
             ); \
             CREATE INDEX IF NOT EXISTS idx_edges_nodes ON edges(from_node_id, to_node_id);",
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// Добавить `edges.color`, если колонки ещё нет (базы беты). Идемпотентно.
fn migrate_edge_color(conn: &Connection) -> Result<(), String> {
    if !table_columns(conn, "edges")?.iter().any(|c| c == "color") {
        conn.execute_batch("ALTER TABLE edges ADD COLUMN color TEXT DEFAULT NULL;")
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info(\"{table}\")"))
        .map_err(|e| e.to_string())?;
    let mut cols = Vec::new();
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?;
    for r in rows {
        cols.push(r.map_err(|e| e.to_string())?);
    }
    Ok(cols)
}

fn foreign_key_columns(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list(\"{table}\")"))
        .map_err(|e| e.to_string())?;
    let mut cols = Vec::new();
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(3))
        .map_err(|e| e.to_string())?;
    for r in rows {
        cols.push(r.map_err(|e| e.to_string())?);
    }
    Ok(cols)
}

/// Слить WAL в основной файл БД перед файловым копированием/переносом Vault.
pub fn checkpoint_db_file(path: &Path) -> Result<(), String> {
    if !crate::vault::to_fs_path(path).exists() {
        return Ok(());
    }
    let _guard = lock_writes();
    let conn = open_at(path)?;
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Прочитать авторитетный снимок библиотеки по пути к БД.
/// Возвращает пустую строку, если библиотека ещё не сохранялась.
pub fn load_library_json_from_path(path: &Path) -> Result<String, String> {
    let conn = open_at(path)?;
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key = ?1",
            [LIBRARY_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(value.unwrap_or_default())
}

/// Прочитать авторитетный снимок библиотеки (`app_state.library_json`).
pub fn load_library_json(app: &AppHandle) -> Result<String, String> {
    let path = crate::vault::db_path(app)?;
    load_library_json_from_path(&path)
}

/// Записать библиотеку в БД по пути (с сериализацией записей).
pub fn apply_library_json_to_path(path: &Path, json: &str) -> Result<(), String> {
    let value: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let _guard = lock_writes();
    let mut conn = open_at(path)?;
    write_library(&mut conn, &value).map_err(|e| e.to_string())?;
    DIRTY.store(true, Ordering::SeqCst);
    Ok(())
}

/// Разобрать JSON библиотеки, записать авторитетный снимок + проекцию + FTS5
/// и взвести флаг «есть изменения» для автобэкапа.
pub fn apply_library_json(app: &AppHandle, json: &str) -> Result<(), String> {
    let path = crate::vault::db_path(app)?;
    apply_library_json_to_path(&path, json)
}

/// Поиск по БД по пути.
pub fn search_nodes_in_path(path: &Path, text: &str) -> Result<Vec<Value>, String> {
    let conn = open_at(path)?;
    run_search(&conn, text.trim()).map_err(|e| e.to_string())
}

/// Вернуть полную библиотеку как JSON (авторитетный снимок в app_state).
#[tauri::command]
pub async fn load_library(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || load_library_json(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Сохранить библиотеку: полный JSON + нормализованная реляционная проекция + FTS5.
#[tauri::command]
pub async fn save_library(app: AppHandle, json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || apply_library_json(&app, &json))
        .await
        .map_err(|e| e.to_string())?
}

/// Полнотекстовый поиск по nodes_fts (или точный поиск по номеру блока #42).
/// Возвращает массив JSON-значений напрямую: Tauri IPC передаёт тип как есть,
/// без промежуточной сериализации в строку.
#[tauri::command]
pub async fn search_nodes(app: AppHandle, text: String) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::vault::db_path(&app)?;
        search_nodes_in_path(&path, &text)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Прочитать UI-флаг из `app_state` (онбординг, выбор шаблона и т.п.).
#[tauri::command]
pub async fn get_app_state(app: AppHandle, key: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = open(&app)?;
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM app_state WHERE key = ?1",
                [&key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(value.unwrap_or_default())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Записать UI-флаг в `app_state` (не трогает авторитетный снимок библиотеки).
#[tauri::command]
pub async fn set_app_state(app: AppHandle, key: String, value: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock_writes();
        let conn = open(&app)?;
        conn.execute(
            "INSERT INTO app_state(key, value) VALUES(?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_search(conn: &Connection, text: &str) -> rusqlite::Result<Vec<Value>> {
    let mut rows: Vec<Value> = Vec::new();
    if text.is_empty() {
        return Ok(rows);
    }

    // `#42` — только точное совпадение по номеру; `42` — по номеру ИЛИ тексту.
    let exact_num = parse_num_query(text);
    let bare_num = parse_bare_num(text);

    let mut seen: HashSet<(String, String)> = HashSet::new();

    if let Some(num) = exact_num.or(bare_num) {
        let mut stmt =
            conn.prepare("SELECT id, book_id FROM nodes WHERE num = ?1 ORDER BY book_id, num")?;
        let iter = stmt.query_map([num], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for r in iter {
            let (node_id, book_id) = r?;
            push_match(&mut rows, &mut seen, node_id, book_id);
        }
    }

    if exact_num.is_none() {
        let fts = to_fts_query(text);
        let mut fts_ok = false;
        if !fts.is_empty() {
            match run_fts(conn, &fts) {
                Ok(matches) => {
                    fts_ok = true;
                    for (node_id, book_id) in matches {
                        push_match(&mut rows, &mut seen, node_id, book_id);
                    }
                }
                Err(err) => {
                    eprintln!("[db::search] ошибка FTS5 для запроса {fts:?}: {err}");
                }
            }
        }

        // Символьные/эмодзи-запросы (без буквенно-цифровых токенов), «голые»
        // числовые запросы и ошибки FTS5 дополняем подстрочным фолбэком, чтобы
        // семантика совпадала с браузерным адаптером («42» находит «142» в тексте).
        if !fts_ok || bare_num.is_some() {
            like_fallback(conn, text, &mut rows, &mut seen)?;
        }
    }

    Ok(rows)
}

fn run_fts(conn: &Connection, fts: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT n.id, n.book_id FROM nodes_fts \
         JOIN nodes n ON n.rowid = nodes_fts.rowid \
         WHERE nodes_fts MATCH ?1 \
         ORDER BY bm25(nodes_fts)",
    )?;
    let iter = stmt.query_map([fts], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut out = Vec::new();
    for r in iter {
        out.push(r?);
    }
    Ok(out)
}

/// Резервный подстрочный поиск: SQLite `LIKE` в обычной сборке сворачивает
/// регистр только для ASCII, поэтому сравниваем в Rust через Unicode
/// `to_lowercase()` — это гарантирует регистронезависимость по кириллице.
fn like_fallback(
    conn: &Connection,
    text: &str,
    rows: &mut Vec<Value>,
    seen: &mut HashSet<(String, String)>,
) -> rusqlite::Result<()> {
    let lower_q = text.to_lowercase();
    let mut stmt = conn.prepare(
        "SELECT id, book_id, text, coalesce(page_title, '') FROM nodes ORDER BY book_id, num",
    )?;
    let iter = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    for r in iter {
        let (node_id, book_id, node_text, page_title) = r?;
        if node_text.to_lowercase().contains(&lower_q)
            || page_title.to_lowercase().contains(&lower_q)
        {
            push_match(rows, seen, node_id, book_id);
        }
    }
    Ok(())
}

fn push_match(
    rows: &mut Vec<Value>,
    seen: &mut HashSet<(String, String)>,
    node_id: String,
    book_id: String,
) {
    if seen.insert((node_id.clone(), book_id.clone())) {
        rows.push(json!({ "nodeId": node_id, "bookId": book_id }));
    }
}

/// Распознать запрос вида `#42` как точный номер блока.
fn parse_num_query(text: &str) -> Option<i64> {
    let digits = text.strip_prefix('#')?;
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse::<i64>().ok()
}

/// Распознать запрос вида `42` (без `#`) как «чисто числовой» (номер ИЛИ текст).
fn parse_bare_num(text: &str) -> Option<i64> {
    if text.is_empty() || !text.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    text.parse::<i64>().ok()
}

/// Преобразовать пользовательский текст в безопасный префиксный FTS5-запрос.
/// Каждый токен заключается в кавычки, поэтому операторы FTS5 (`OR`, `AND`,
/// `NOT`, `NEAR`) и спецсимволы не ломают синтаксис MATCH.
fn to_fts_query(text: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for token in text.split_whitespace() {
        let mut run = String::new();
        for ch in token.chars() {
            if ch.is_alphanumeric() || ch == '_' {
                run.push(ch);
            } else if !run.is_empty() {
                parts.push(format!("\"{run}\"*"));
                run.clear();
            }
        }
        if !run.is_empty() {
            parts.push(format!("\"{run}\"*"));
        }
    }
    parts.join(" ")
}

fn write_library(conn: &mut Connection, lib: &Value) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;

    upsert_state(&tx, LIBRARY_KEY, &lib.to_string())?;
    if let Some(current) = lib.get("currentBookId").and_then(Value::as_str) {
        upsert_state(&tx, "current_book_id", current)?;
    }
    if let Some(recents) = lib.get("recentBlocks") {
        upsert_state(&tx, "recent_blocks", &recents.to_string())?;
    }
    if let Some(last) = lib.get("lastEdited") {
        upsert_state(&tx, "last_edited", &last.to_string())?;
    }

    tx.execute("DELETE FROM edges", [])?;
    tx.execute("DELETE FROM term_marks", [])?;
    tx.execute("DELETE FROM nodes", [])?;
    tx.execute("DELETE FROM books", [])?;
    tx.execute("DELETE FROM archive_items", [])?;

    let now = now_ms();

    // Проход 1: разделы (только метаданные).
    if let Some(books) = lib.get("books").and_then(Value::as_object) {
        for (book_id, book) in books {
            let name = book.get("name").and_then(Value::as_str).unwrap_or("");
            let status = sanitize_status(book.get("status").and_then(Value::as_str));
            let next_num = book.get("nextNum").and_then(Value::as_i64).unwrap_or(1);
            let pinned = book
                .get("pinnedEmojis")
                .cloned()
                .unwrap_or_else(|| json!([]));
            tx.execute(
                "INSERT INTO books(id, name, status, next_num, pinned_emojis, created_at, updated_at) \
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![book_id, name, status, next_num, pinned.to_string(), now, now],
            )?;
        }
    }

    // Проход 2: узлы (рекурсивно) — раньше любых ссылающихся на них строк,
    // чтобы жёсткие FK (book_id, parent_id, source_node_id) не нарушались
    // при любом порядке обхода ключей JSON (serde_json хранит объекты в BTreeMap).
    if let Some(books) = lib.get("books").and_then(Value::as_object) {
        for (book_id, book) in books {
            if let Some(root) = book.get("root") {
                insert_nodes(&tx, book_id, None, root, now)?;
            }
        }
    }

    // Проход 3: метки-термины. Ссылки target_book_id/target_node_id — мягкие
    // (как в JSON-домене): цель могла быть удалена.
    if let Some(books) = lib.get("books").and_then(Value::as_object) {
        for (_, book) in books {
            if let Some(root) = book.get("root") {
                insert_term_marks(&tx, root)?;
            }
        }
    }

    // Проход 4: рёбра. Ссылки from_node_id/to_node_id — мягкие.
    if let Some(books) = lib.get("books").and_then(Value::as_object) {
        for (book_id, book) in books {
            if let Some(root) = book.get("root") {
                insert_edges(&tx, book_id, None, root)?;
            }
        }
    }

    if let Some(archive) = lib.get("archive").and_then(Value::as_array) {
        let mut seen_ids: HashSet<String> = HashSet::new();
        for item in archive {
            let raw_id = item.get("id").and_then(Value::as_str).unwrap_or("");
            let id_owned;
            let id: &str = if raw_id.is_empty() || !seen_ids.insert(raw_id.to_string()) {
                id_owned = next_proj_id("a");
                seen_ids.insert(id_owned.clone());
                id_owned.as_str()
            } else {
                raw_id
            };
            let title = item.get("title").and_then(Value::as_str).unwrap_or("");
            let preview = item.get("preview").and_then(Value::as_str).unwrap_or("");
            let origin = item.get("origin").and_then(Value::as_str).unwrap_or("");
            let fragment = item.get("fragment").cloned().unwrap_or_else(|| json!({}));
            tx.execute(
                "INSERT INTO archive_items(id, title, preview, origin, fragment_data, created_at) \
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, title, preview, origin, fragment.to_string(), now],
            )?;
        }
    }

    tx.commit()
}

fn sanitize_status(status: Option<&str>) -> &str {
    match status {
        Some("done") => "done",
        Some("frozen") => "frozen",
        Some("abandoned") => "abandoned",
        _ => "progress",
    }
}

fn sanitize_dash(dash: Option<&str>) -> &str {
    match dash {
        Some("dashed") => "dashed",
        Some("dotted") => "dotted",
        Some("dashdot") => "dashdot",
        Some("chain") => "chain",
        _ => "solid",
    }
}

fn upsert_state(tx: &Transaction, key: &str, value: &str) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO app_state(key, value) VALUES(?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

fn insert_nodes(
    tx: &Transaction,
    book_id: &str,
    parent_id: Option<&str>,
    graph: &Value,
    now: i64,
) -> rusqlite::Result<()> {
    if let Some(nodes) = graph.get("nodes").and_then(Value::as_object) {
        for (node_id, node) in nodes {
            let num = node.get("num").and_then(Value::as_i64).unwrap_or(0);
            let text = node.get("text").and_then(Value::as_str).unwrap_or("");
            let x = node.get("x").and_then(Value::as_f64).unwrap_or(0.0);
            let y = node.get("y").and_then(Value::as_f64).unwrap_or(0.0);
            let w = node.get("w").and_then(Value::as_f64).unwrap_or(240.0);
            let h = node.get("h").and_then(Value::as_f64).unwrap_or(56.0);
            let custom_size = if node
                .get("customSize")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                1
            } else {
                0
            };
            let color = node.get("color").and_then(Value::as_str);
            let icon = node.get("icon").and_then(Value::as_str);
            let node_type = node.get("type").and_then(Value::as_str);
            let page_title = node.get("pageTitle").and_then(Value::as_str);
            let page_theme = node.get("pageTheme").and_then(Value::as_str);
            let page_font_size = node.get("pageFontSize").and_then(Value::as_i64);
            let page_align = node.get("pageAlign").and_then(Value::as_str);

            tx.execute(
                "INSERT INTO nodes(id, book_id, parent_id, num, text, x, y, w, h, custom_size, \
                 color, icon, type, page_title, page_theme, page_font_size, page_align, created_at, updated_at) \
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
                params![
                    node_id,
                    book_id,
                    parent_id,
                    num,
                    text,
                    x,
                    y,
                    w,
                    h,
                    custom_size,
                    color,
                    icon,
                    node_type,
                    page_title,
                    page_theme,
                    page_font_size,
                    page_align,
                    now,
                    now
                ],
            )?;

            if let Some(child) = node.get("child") {
                insert_nodes(tx, book_id, Some(node_id.as_str()), child, now)?;
            }
        }
    }

    Ok(())
}

fn insert_term_marks(tx: &Transaction, graph: &Value) -> rusqlite::Result<()> {
    if let Some(nodes) = graph.get("nodes").and_then(Value::as_object) {
        for (node_id, node) in nodes {
            if let Some(marks) = node.get("termMarks").and_then(Value::as_array) {
                for (idx, mark) in marks.iter().enumerate() {
                    let term = mark.get("term").and_then(Value::as_str).unwrap_or("");
                    let target_book = mark
                        .get("targetBookId")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let target_node = mark
                        .get("targetNodeId")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let target_path = mark.get("targetPath").cloned().unwrap_or_else(|| json!([]));
                    let mark_id = next_proj_id("tm");
                    tx.execute(
                        "INSERT INTO term_marks(id, source_node_id, term, target_book_id, target_node_id, target_path, order_idx) \
                         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            mark_id,
                            node_id,
                            term,
                            target_book,
                            target_node,
                            target_path.to_string(),
                            idx as i64
                        ],
                    )?;
                }
            }

            if let Some(child) = node.get("child") {
                insert_term_marks(tx, child)?;
            }
        }
    }

    Ok(())
}

fn insert_edges(
    tx: &Transaction,
    book_id: &str,
    parent_id: Option<&str>,
    graph: &Value,
) -> rusqlite::Result<()> {
    if let Some(nodes) = graph.get("nodes").and_then(Value::as_object) {
        for (node_id, node) in nodes {
            if let Some(child) = node.get("child") {
                insert_edges(tx, book_id, Some(node_id.as_str()), child)?;
            }
        }
    }

    if let Some(edges) = graph.get("edges").and_then(Value::as_array) {
        for edge in edges {
            let from = edge.get("from").and_then(Value::as_str).unwrap_or("");
            let to = edge.get("to").and_then(Value::as_str).unwrap_or("");
            let style = edge.get("style");
            let thickness = style
                .and_then(|s| s.get("thickness"))
                .and_then(Value::as_f64)
                .unwrap_or(1.5);
            let dash = sanitize_dash(style.and_then(|s| s.get("dash")).and_then(Value::as_str));
            let color = style.and_then(|s| s.get("color")).and_then(Value::as_str);
            let edge_id = next_proj_id("e");
            tx.execute(
                "INSERT INTO edges(id, book_id, parent_id, from_node_id, to_node_id, thickness, dash, color) \
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![edge_id, book_id, parent_id, from, to, thickness, dash, color],
            )?;
        }
    }

    Ok(())
}

fn next_proj_id(prefix: &str) -> String {
    let n = PROJ_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}{n}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn mem_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        conn.execute_batch(MIGRATIONS).unwrap();
        conn
    }

    fn sample_library() -> Value {
        json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1",
                    "name": "Тест",
                    "status": "progress",
                    "nextNum": 2,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "n1": {
                                "id": "n1", "num": 1, "text": "конфликт в сюжете",
                                "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0
                            }
                        },
                        "edges": []
                    }
                }
            },
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null
        })
    }

    #[test]
    fn migrations_create_schema_and_fts() {
        let conn = mem_conn();
        let tables: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('books','nodes','edges','term_marks','archive_items','app_state')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(tables, 6);
        let fts: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='nodes_fts'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fts, 1);
    }

    #[test]
    fn fts_search_finds_russian_text() {
        let mut conn = mem_conn();
        write_library(&mut conn, &sample_library()).unwrap();
        let rows = run_search(&conn, "конфликт").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["nodeId"], "n1");
        assert_eq!(rows[0]["bookId"], "b1");
    }

    #[test]
    fn numeric_search_matches_node_num() {
        let mut conn = mem_conn();
        write_library(&mut conn, &sample_library()).unwrap();
        let rows = run_search(&conn, "#1").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["nodeId"], "n1");
    }

    #[test]
    fn query_helpers() {
        assert_eq!(parse_num_query("#42"), Some(42));
        assert_eq!(parse_num_query("42"), None);
        assert_eq!(parse_bare_num("42"), Some(42));
        assert_eq!(parse_bare_num("#42"), None);
        assert_eq!(parse_num_query("слово"), None);
        assert_eq!(parse_bare_num("слово"), None);
        assert_eq!(to_fts_query("красная шапочка"), "\"красная\"* \"шапочка\"*");
        // Операторы и спецсимволы не ломают синтаксис MATCH.
        assert_eq!(
            to_fts_query("OR AND NOT NEAR"),
            "\"OR\"* \"AND\"* \"NOT\"* \"NEAR\"*"
        );
        assert_eq!(to_fts_query("C++ foo-bar!"), "\"C\"* \"foo\"* \"bar\"*");
        assert_eq!(to_fts_query("😀 !!!"), "");
    }

    #[test]
    fn fts_search_handles_prefixes_operators_and_specials() {
        let mut conn = mem_conn();
        let lib = json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1",
                    "name": "Тест",
                    "status": "progress",
                    "nextNum": 4,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "n1": { "id": "n1", "num": 1, "text": "Конфликт героев и OR-условие",
                                    "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0 },
                            "n2": { "id": "n2", "num": 2, "text": "Заметка про 😀 и C++",
                                    "pageTitle": "Эмодзи-заголовок",
                                    "x": 0.0, "y": 100.0, "w": 252.0, "h": 84.0, "type": "page" },
                            "n3": { "id": "n3", "num": 3, "text": "обычный текст",
                                    "x": 0.0, "y": 200.0, "w": 240.0, "h": 56.0 }
                        },
                        "edges": []
                    }
                }
            },
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null
        });
        write_library(&mut conn, &lib).unwrap();

        // Префикс по русскому слову и регистронезависимость.
        let prefix = run_search(&conn, "конфл").unwrap();
        assert_eq!(prefix.len(), 1);
        assert_eq!(prefix[0]["nodeId"], "n1");

        // FTS-оператор не вызывает синтаксической ошибки.
        let op = run_search(&conn, "OR").unwrap();
        assert_eq!(op.len(), 1);
        assert_eq!(op[0]["nodeId"], "n1");

        // Спецсимволы: ищем по токенам «C» и «foo».
        let special = run_search(&conn, "C++").unwrap();
        assert_eq!(special.len(), 1);
        assert_eq!(special[0]["nodeId"], "n2");

        // Поиск по pageTitle через FTS5.
        let title = run_search(&conn, "заголовок").unwrap();
        assert_eq!(title.len(), 1);
        assert_eq!(title[0]["nodeId"], "n2");

        // Эмодзи без буквенных токенов — LIKE-fallback.
        let emoji = run_search(&conn, "😀").unwrap();
        assert_eq!(emoji.len(), 1);
        assert_eq!(emoji[0]["nodeId"], "n2");

        // Точный номер.
        let exact = run_search(&conn, "#2").unwrap();
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0]["nodeId"], "n2");
    }

    #[test]
    fn bare_numeric_query_matches_text_substring_like_browser() {
        let mut conn = mem_conn();
        let lib = json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1", "name": "Тест", "status": "progress", "nextNum": 2,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "n1": { "id": "n1", "num": 1, "text": "Ответ равен 142 в тексте",
                                    "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0 }
                        },
                        "edges": []
                    }
                }
            },
            "archive": [], "currentPath": [], "recentBlocks": [], "lastEdited": null
        });
        write_library(&mut conn, &lib).unwrap();
        let rows = run_search(&conn, "42").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["nodeId"], "n1");
    }

    #[test]
    fn write_library_sanitizes_invalid_status_and_dash() {
        let mut lib = sample_library();
        lib["books"]["b1"]["status"] = json!("weird");
        lib["books"]["b1"]["root"]["edges"] = json!([
            { "from": "n1", "to": "n1", "style": { "thickness": 2, "dash": "zigzag" } }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        let status: String = conn
            .query_row("SELECT status FROM books WHERE id = 'b1'", [], |r| r.get(0))
            .unwrap();
        let dash: String = conn
            .query_row("SELECT dash FROM edges", [], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "progress");
        assert_eq!(dash, "solid");
    }

    #[test]
    fn write_library_generates_unique_archive_ids() {
        let mut lib = sample_library();
        lib["archive"] = json!([
            { "id": "", "title": "A", "preview": "", "origin": "", "fragment": {} },
            { "id": "dup", "title": "B", "preview": "", "origin": "", "fragment": {} },
            { "id": "dup", "title": "C", "preview": "", "origin": "", "fragment": {} }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        assert_eq!(count(&conn, "archive_items"), 3);
    }

    #[test]
    fn bare_numeric_query_matches_num_and_text() {
        let mut conn = mem_conn();
        // Узел с num=2 и текстом, содержащим «42»; узла с num=42 нет.
        let lib = json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1",
                    "name": "Тест",
                    "status": "progress",
                    "nextNum": 3,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "n1": { "id": "n1", "num": 2, "text": "Ответ равен 42 в тексте",
                                    "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0 }
                        },
                        "edges": []
                    }
                }
            },
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null
        });
        write_library(&mut conn, &lib).unwrap();

        // «42» — по номеру ИЛИ тексту: находит узел по вхождению в текст.
        let rows = run_search(&conn, "42").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["nodeId"], "n1");

        // «#42» — строго точный номер; узла с num=42 нет → пусто.
        let exact = run_search(&conn, "#42").unwrap();
        assert!(exact.is_empty());
    }

    #[test]
    fn search_falls_back_to_unicode_scan_when_fts_unavailable() {
        let mut conn = mem_conn();
        write_library(&mut conn, &sample_library()).unwrap();
        conn.execute_batch("DROP TABLE nodes_fts;").unwrap();
        // Кириллица в верхнем регистре должна находиться через Rust-фолбэк.
        let rows = run_search(&conn, "КОНФЛИКТ").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["nodeId"], "n1");
    }

    #[test]
    fn search_handles_quotes_parentheses_stars_and_operators() {
        let mut conn = mem_conn();
        let lib = json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1", "name": "Тест", "status": "progress", "nextNum": 3,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "n1": {
                                "id": "n1", "num": 1,
                                "text": "AND OR NOT (скобки) \"кавычки\" звёздочка* C++ foo-bar",
                                "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0
                            }
                        },
                        "edges": []
                    }
                }
            },
            "archive": [], "currentPath": [], "recentBlocks": [], "lastEdited": null
        });
        write_library(&mut conn, &lib).unwrap();
        for q in [
            "AND",
            "OR",
            "NOT",
            "C++",
            "foo-bar",
            "(",
            ")",
            "\"",
            "*",
            "звёздочка*",
            "(скобки)",
        ] {
            let rows = run_search(&conn, q).unwrap();
            assert!(!rows.is_empty(), "запрос {q:?} должен найти узел");
        }
    }

    #[test]
    fn scene_versions_survive_json_and_do_not_pollute_projection() {
        let mut lib = sample_library();
        let versions = json!([
            {
                "id": "v1",
                "name": "Вариант",
                "createdAt": 1,
                "scope": "branch",
                "words": 1,
                "nodes": 1,
                "preview": "уникальныйвариант",
                "snapshot": {
                    "id": "n1",
                    "num": 1,
                    "text": "конфликт в сюжете",
                    "x": 0.0,
                    "y": 0.0,
                    "w": 240.0,
                    "h": 56.0,
                    "child": {
                        "nodes": {
                            "nested": {
                                "id": "nested",
                                "num": 1,
                                "text": "уникальныйвариант",
                                "x": 0.0,
                                "y": 0.0,
                                "w": 240.0,
                                "h": 56.0
                            }
                        },
                        "edges": []
                    }
                }
            }
        ]);
        lib["books"]["b1"]["root"]["nodes"]["n1"]["sceneVersions"] = versions.clone();
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        let stored: String = conn
            .query_row(
                "SELECT value FROM app_state WHERE key = 'library_json'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let parsed: Value = serde_json::from_str(&stored).unwrap();
        assert_eq!(
            parsed["books"]["b1"]["root"]["nodes"]["n1"]["sceneVersions"],
            versions
        );
        assert_eq!(count(&conn, "nodes"), 1);
        assert!(run_search(&conn, "уникальныйвариант").unwrap().is_empty());
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    /// Библиотека с меткой, чья цель (`nz`) в алфавитном порядке идёт ПОСЛЕ
    /// источника (`na`): без упорядоченных проходов метка вставлялась раньше цели.
    fn story_like_library() -> Value {
        json!({
            "version": 194,
            "currentBookId": "b1",
            "books": {
                "b1": {
                    "id": "b1",
                    "name": "Сюжет",
                    "status": "progress",
                    "nextNum": 5,
                    "pinnedEmojis": [],
                    "root": {
                        "nodes": {
                            "na": {
                                "id": "na", "num": 1, "text": "заметка", "x": 0.0, "y": 0.0,
                                "w": 252.0, "h": 84.0, "type": "page", "pageTitle": "Заметки",
                                "termMarks": [
                                    { "term": "Цель", "targetBookId": "b1", "targetPath": [], "targetNodeId": "nz" },
                                    { "term": "Середина", "targetBookId": "b1", "targetPath": [], "targetNodeId": "nm" }
                                ]
                            },
                            "nm": {
                                "id": "nm", "num": 2, "text": "середина", "x": 0.0, "y": 100.0,
                                "w": 240.0, "h": 56.0,
                                "child": {
                                    "nodes": {
                                        "nc": { "id": "nc", "num": 1, "text": "вложенный", "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0 }
                                    },
                                    "edges": []
                                }
                            },
                            "nz": {
                                "id": "nz", "num": 3, "text": "цель", "x": 0.0, "y": 200.0,
                                "w": 240.0, "h": 56.0
                            }
                        },
                        "edges": [
                            { "from": "na", "to": "nz" },
                            { "from": "nm", "to": "nz" }
                        ]
                    }
                }
            },
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null
        })
    }

    #[test]
    fn write_library_inserts_nodes_before_term_marks_and_edges() {
        let mut conn = mem_conn();
        write_library(&mut conn, &story_like_library()).unwrap();
        assert_eq!(count(&conn, "nodes"), 4);
        assert_eq!(count(&conn, "term_marks"), 2);
        assert_eq!(count(&conn, "edges"), 2);
    }

    #[test]
    fn write_library_allows_dangling_term_mark_target_node() {
        let mut lib = sample_library();
        lib["books"]["b1"]["root"]["nodes"]["n1"]["termMarks"] = json!([
            { "term": "Цель", "targetBookId": "b1", "targetPath": [], "targetNodeId": "nmissing" }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        assert_eq!(count(&conn, "nodes"), 1);
        assert_eq!(count(&conn, "term_marks"), 1);
    }

    #[test]
    fn write_library_allows_dangling_term_mark_target_book() {
        let mut lib = sample_library();
        lib["books"]["b1"]["root"]["nodes"]["n1"]["termMarks"] = json!([
            { "term": "Цель", "targetBookId": "bmissing", "targetPath": [], "targetNodeId": "n1" }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        assert_eq!(count(&conn, "term_marks"), 1);
    }

    #[test]
    fn write_library_allows_dangling_edge() {
        let mut lib = sample_library();
        lib["books"]["b1"]["root"]["edges"] = json!([
            { "from": "n1", "to": "nmissing" }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        assert_eq!(count(&conn, "edges"), 1);
    }

    #[test]
    fn write_library_persists_edge_color() {
        let mut lib = sample_library();
        lib["books"]["b1"]["root"]["edges"] = json!([
            { "from": "n1", "to": "n1", "style": { "thickness": 2, "dash": "solid", "color": "purple" } }
        ]);
        let mut conn = mem_conn();
        write_library(&mut conn, &lib).unwrap();
        let color: Option<String> = conn
            .query_row("SELECT color FROM edges", [], |r| r.get(0))
            .unwrap();
        assert_eq!(color.as_deref(), Some("purple"));
    }

    #[test]
    fn migrate_twice_is_idempotent_and_adds_missing_edge_color() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_conn(&conn).unwrap();
        migrate_conn(&conn).unwrap();
        assert!(table_columns(&conn, "edges")
            .unwrap()
            .iter()
            .any(|c| c == "color"));

        // Старая база: таблица edges без колонки color.
        conn.execute_batch(
            "DROP TABLE edges; \
             CREATE TABLE edges ( \
               id TEXT PRIMARY KEY NOT NULL, \
               book_id TEXT NOT NULL, \
               parent_id TEXT DEFAULT NULL, \
               from_node_id TEXT NOT NULL, \
               to_node_id TEXT NOT NULL, \
               thickness REAL NOT NULL DEFAULT 1.5, \
               dash TEXT NOT NULL DEFAULT 'solid' \
             );",
        )
        .unwrap();
        migrate_conn(&conn).unwrap();
        migrate_conn(&conn).unwrap();
        assert!(table_columns(&conn, "edges")
            .unwrap()
            .iter()
            .any(|c| c == "color"));
    }

    #[test]
    fn migrate_soft_links_rebuilds_legacy_foreign_keys() {
        // Эмулируем базу из беты с жёсткими FK на мягкие ссылки.
        let conn = mem_conn();
        let has_hard_term_fk = foreign_key_columns(&conn, "term_marks")
            .unwrap()
            .iter()
            .any(|c| c == "target_node_id");
        // Свежая схема уже без мягких FK.
        assert!(!has_hard_term_fk);
        let has_hard_edge_fk = foreign_key_columns(&conn, "edges")
            .unwrap()
            .iter()
            .any(|c| c == "from_node_id");
        assert!(!has_hard_edge_fk);

        // Пересоздаём таблицы по старой схеме и прогоняем миграцию.
        conn.execute_batch(
            "DROP TABLE term_marks; \
             CREATE TABLE term_marks ( \
               id TEXT PRIMARY KEY NOT NULL, \
               source_node_id TEXT NOT NULL, \
               term TEXT NOT NULL, \
               target_book_id TEXT NOT NULL REFERENCES books(id), \
               target_node_id TEXT NOT NULL REFERENCES nodes(id), \
               target_path TEXT NOT NULL DEFAULT '[]', \
               order_idx INTEGER NOT NULL DEFAULT 0 \
             );",
        )
        .unwrap();
        migrate_soft_links(&conn).unwrap();
        let fixed = foreign_key_columns(&conn, "term_marks").unwrap();
        assert!(!fixed.iter().any(|c| c == "target_node_id"));
        assert!(!fixed.iter().any(|c| c == "target_book_id"));
    }
}
