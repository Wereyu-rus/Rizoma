use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const MIGRATIONS: &str = include_str!("../migrations/001_schema.sql");
const LIBRARY_KEY: &str = "library_json";

/// Монотонно возрастающий счётчик для служебных id проекции (рёбра, метки).
static PROJ_SEQ: AtomicU64 = AtomicU64::new(0);

/// Флаг «есть несохранённые в бэкап изменения»: взводится при каждом `save_library`
/// и сбрасывается `vault::auto_backup` после успешной ротации.
pub static DIRTY: AtomicBool = AtomicBool::new(false);

/// Открыть соединение, выставив PRAGMA на каждое соединение (см. docs/DATA_SCHEMA.md).
fn open(app: &AppHandle) -> Result<Connection, String> {
    let path = crate::vault::db_path(app)?;
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Создать схему (DDL + FTS5 + триггеры), если её ещё нет. Идемпотентно.
#[tauri::command]
pub fn migrate(app: AppHandle) -> Result<(), String> {
    let conn = open(&app)?;
    conn.execute_batch(MIGRATIONS).map_err(|e| e.to_string())
}

/// Прочитать авторитетный снимок библиотеки (`app_state.library_json`).
/// Возвращает пустую строку, если библиотека ещё не сохранялась.
pub fn load_library_json(app: &AppHandle) -> Result<String, String> {
    let conn = open(app)?;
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

/// Разобрать JSON библиотеки, записать авторитетный снимок + проекцию + FTS5
/// и взвести флаг «есть изменения» для автобэкапа.
pub fn apply_library_json(app: &AppHandle, json: &str) -> Result<(), String> {
    let value: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let mut conn = open(app)?;
    write_library(&mut conn, &value).map_err(|e| e.to_string())?;
    DIRTY.store(true, Ordering::SeqCst);
    Ok(())
}

/// Вернуть полную библиотеку как JSON (авторитетный снимок в app_state).
#[tauri::command]
pub fn load_library(app: AppHandle) -> Result<String, String> {
    load_library_json(&app)
}

/// Сохранить библиотеку: полный JSON + нормализованная реляционная проекция + FTS5.
#[tauri::command]
pub fn save_library(app: AppHandle, json: String) -> Result<(), String> {
    apply_library_json(&app, &json)
}

/// Полнотекстовый поиск по nodes_fts (или точный поиск по номеру блока #42).
#[tauri::command]
pub fn search_nodes(app: AppHandle, text: String) -> Result<String, String> {
    let conn = open(&app)?;
    let rows = run_search(&conn, text.trim()).map_err(|e| e.to_string())?;
    serde_json::to_string(&rows).map_err(|e| e.to_string())
}

/// Прочитать UI-флаг из `app_state` (онбординг, выбор шаблона и т.п.).
#[tauri::command]
pub fn get_app_state(app: AppHandle, key: String) -> Result<String, String> {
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
}

/// Записать UI-флаг в `app_state` (не трогает авторитетный снимок библиотеки).
#[tauri::command]
pub fn set_app_state(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let conn = open(&app)?;
    conn.execute(
        "INSERT INTO app_state(key, value) VALUES(?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn run_search(conn: &Connection, text: &str) -> rusqlite::Result<Vec<Value>> {
    let mut rows: Vec<Value> = Vec::new();
    if text.is_empty() {
        return Ok(rows);
    }

    if let Some(num) = parse_num_query(text) {
        let mut stmt =
            conn.prepare("SELECT id, book_id FROM nodes WHERE num = ?1 ORDER BY book_id, num")?;
        let iter = stmt.query_map([num], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for r in iter {
            let (node_id, book_id) = r?;
            rows.push(json!({ "nodeId": node_id, "bookId": book_id }));
        }
        return Ok(rows);
    }

    let fts = to_fts_query(text);
    if fts.is_empty() {
        return Ok(rows);
    }

    let mut stmt = conn.prepare(
        "SELECT n.id, n.book_id FROM nodes_fts \
         JOIN nodes n ON n.rowid = nodes_fts.rowid \
         WHERE nodes_fts MATCH ?1 \
         ORDER BY bm25(nodes_fts)",
    )?;
    let iter = stmt.query_map([&fts], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for r in iter {
        let (node_id, book_id) = r?;
        rows.push(json!({ "nodeId": node_id, "bookId": book_id }));
    }
    Ok(rows)
}

/// Распознать запрос вида `#42` или `42` как точный номер блока.
fn parse_num_query(text: &str) -> Option<i64> {
    let digits = text.strip_prefix('#').unwrap_or(text);
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse::<i64>().ok()
}

/// Преобразовать пользовательский текст в безопасный префиксный FTS5-запрос.
fn to_fts_query(text: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for token in text.split_whitespace() {
        let cleaned: String = token
            .chars()
            .filter(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        if !cleaned.is_empty() {
            parts.push(format!("{cleaned}*"));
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

    if let Some(books) = lib.get("books").and_then(Value::as_object) {
        for (book_id, book) in books {
            let name = book.get("name").and_then(Value::as_str).unwrap_or("");
            let status = book
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("progress");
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
            if let Some(root) = book.get("root") {
                insert_graph(&tx, book_id, None, root, now)?;
            }
        }
    }

    if let Some(archive) = lib.get("archive").and_then(Value::as_array) {
        for item in archive {
            let id = item.get("id").and_then(Value::as_str).unwrap_or("");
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

fn upsert_state(tx: &Transaction, key: &str, value: &str) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO app_state(key, value) VALUES(?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

fn insert_graph(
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
                insert_graph(tx, book_id, Some(node_id.as_str()), child, now)?;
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
            let dash = style
                .and_then(|s| s.get("dash"))
                .and_then(Value::as_str)
                .unwrap_or("solid");
            let edge_id = next_proj_id("e");
            tx.execute(
                "INSERT INTO edges(id, book_id, parent_id, from_node_id, to_node_id, thickness, dash) \
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![edge_id, book_id, parent_id, from, to, thickness, dash],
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
        assert_eq!(parse_num_query("42"), Some(42));
        assert_eq!(parse_num_query("слово"), None);
        assert_eq!(to_fts_query("красная шапочка"), "красная* шапочка*");
    }
}
