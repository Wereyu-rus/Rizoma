//! Система хранилища `RizomaVault/`: папка с `rizoma.db`, `backups/` и `exports/`,
//! автобэкапы с ротацией, полный экспорт/импорт `.riz` и нативные диалоги выбора файлов.
//!
//! Путь к папке хранилища хранится в `tauri-plugin-store` (файл `settings.json`),
//! по умолчанию — `Documents/RizomaVault`.

use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_store::StoreExt;

const STORE_FILE: &str = "settings.json";
const VAULT_PATH_KEY: &str = "vault_path";
const DEFAULT_VAULT_NAME: &str = "RizomaVault";
const BACKUPS_DIR: &str = "backups";
const EXPORTS_DIR: &str = "exports";
const MAX_BACKUPS: usize = 25;
const DB_FILE: &str = "rizoma.db";

/// Счётчик для генерации уникальных id книг при импорте.
static IMPORT_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub created_ms: i64,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Локальная временная метка `YYYY-MM-DD-HHmmss` для имён файлов.
fn timestamp_local() -> String {
    use time::OffsetDateTime;
    let now = OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc());
    format!(
        "{:04}-{:02}-{:02}-{:02}{:02}{:02}",
        now.year(),
        now.month() as u8,
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    )
}

fn default_vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(docs) = app.path().document_dir() {
        return Ok(docs.join(DEFAULT_VAULT_NAME));
    }
    // Fallback: без настроенных XDG user-dirs `document_dir()` возвращает ошибку.
    // Пробуем `~/Documents`, затем `~/RizomaVault`, затем каталог данных приложения.
    if let Ok(home) = app.path().home_dir() {
        let docs = home.join("Documents");
        if docs.exists() {
            return Ok(docs.join(DEFAULT_VAULT_NAME));
        }
        return Ok(home.join(DEFAULT_VAULT_NAME));
    }
    app.path()
        .app_data_dir()
        .map(|d| d.join(DEFAULT_VAULT_NAME))
        .map_err(|e| e.to_string())
}

fn stored_vault_dir(app: &AppHandle) -> Option<PathBuf> {
    let store = app.store(STORE_FILE).ok()?;
    let value = store.get(VAULT_PATH_KEY)?;
    let s = value.as_str()?;
    if s.is_empty() {
        None
    } else {
        Some(PathBuf::from(s))
    }
}

/// Актуальная папка хранилища (сохранённая в store, иначе — `Documents/RizomaVault`).
pub fn vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(stored_vault_dir(app).unwrap_or(default_vault_dir(app)?))
}

/// Создать папку хранилища и подпапки `backups/`/`exports/`; вернуть её путь.
pub fn ensure_vault(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = vault_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join(BACKUPS_DIR)).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join(EXPORTS_DIR)).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Путь к `rizoma.db` внутри хранилища. При первом запуске новой версии
/// переносит базу из прежнего расположения (`app_data_dir/rizoma.db`).
pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = ensure_vault(app)?;
    let target = dir.join(DB_FILE);
    if !target.exists() {
        if let Ok(legacy_dir) = app.path().app_data_dir() {
            let legacy = legacy_dir.join(DB_FILE);
            if legacy.exists() {
                copy_db_files(&legacy, &target);
            }
        }
    }
    Ok(target)
}

fn copy_db_files(src: &Path, dst: &Path) {
    let _ = fs::copy(src, dst);
    for suffix in ["-wal", "-shm"] {
        let mut s = src.as_os_str().to_owned();
        s.push(suffix);
        let s = PathBuf::from(s);
        if s.exists() {
            let mut d = dst.as_os_str().to_owned();
            d.push(suffix);
            let _ = fs::copy(&s, PathBuf::from(d));
        }
    }
}

fn set_vault_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    store.set(VAULT_PATH_KEY, path.to_string_lossy().to_string());
    store.save().map_err(|e| e.to_string())
}

// ===== Путь хранилища =====

#[tauri::command]
pub fn get_vault_path(app: AppHandle) -> Result<String, String> {
    Ok(ensure_vault(&app)?.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn choose_vault_folder(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Выберите папку хранилища RizomaVault")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let new_dir = picked.into_path().map_err(|e| e.to_string())?;
    fs::create_dir_all(new_dir.join(BACKUPS_DIR)).map_err(|e| e.to_string())?;
    fs::create_dir_all(new_dir.join(EXPORTS_DIR)).map_err(|e| e.to_string())?;

    // Переносим текущую базу в новую папку, чтобы не потерять данные.
    let new_db = new_dir.join(DB_FILE);
    if !new_db.exists() {
        if let Ok(old_db) = db_path(&app) {
            if old_db.exists() {
                copy_db_files(&old_db, &new_db);
            }
        }
    }
    set_vault_path(&app, &new_dir)?;
    Ok(Some(new_dir.to_string_lossy().to_string()))
}

// ===== Бэкапы =====

fn rotate_backups(vault: &Path) -> Result<(), String> {
    let backups = vault.join(BACKUPS_DIR);
    let mut files: Vec<PathBuf> = fs::read_dir(&backups)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_backup_file(p))
        .collect();
    if files.len() <= MAX_BACKUPS {
        return Ok(());
    }
    // Имена фиксированной ширины сортируются хронологически.
    files.sort_by_key(|p| p.file_name().map(|n| n.to_owned()));
    let excess = files.len() - MAX_BACKUPS;
    for old in files.iter().take(excess) {
        let _ = fs::remove_file(old);
    }
    Ok(())
}

fn is_backup_file(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.starts_with("rizoma-") && n.ends_with(".riz.json"))
        .unwrap_or(false)
}

fn backup_vault_inner(app: &AppHandle) -> Result<BackupInfo, String> {
    let vault = ensure_vault(app)?;
    let lib_json = crate::db::load_library_json(app)?;
    if lib_json.is_empty() {
        return Err("Нет данных для резервной копии".into());
    }
    let value: Value = serde_json::from_str(&lib_json).map_err(|e| e.to_string())?;
    let name = format!("rizoma-{}.riz.json", timestamp_local());
    let path = vault.join(BACKUPS_DIR).join(&name);
    let content = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
    rotate_backups(&vault)?;
    Ok(BackupInfo {
        name,
        path: path.to_string_lossy().to_string(),
        size: content.len() as u64,
        created_ms: now_ms(),
    })
}

#[tauri::command]
pub fn backup_vault(app: AppHandle) -> Result<BackupInfo, String> {
    backup_vault_inner(&app)
}

#[tauri::command]
pub fn list_backups(app: AppHandle) -> Result<Vec<BackupInfo>, String> {
    let vault = ensure_vault(&app)?;
    let backups = vault.join(BACKUPS_DIR);
    let mut infos: Vec<BackupInfo> = fs::read_dir(&backups)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_backup_file(p))
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?.to_string();
            let meta = fs::metadata(&p).ok()?;
            let created_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            Some(BackupInfo {
                name,
                path: p.to_string_lossy().to_string(),
                size: meta.len(),
                created_ms,
            })
        })
        .collect();
    infos.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(infos)
}

#[tauri::command]
pub fn restore_backup(app: AppHandle, path: String) -> Result<(), String> {
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let value: Value =
        serde_json::from_str(&content).map_err(|e| format!("Некорректный JSON: {e}"))?;
    let mut library = extract_library(value);
    if library.get("books").and_then(Value::as_object).is_none() {
        return Err("Файл не является сохранением Rizoma".into());
    }
    normalize_current_book(&mut library);
    crate::db::apply_library_json(&app, &library.to_string())?;
    Ok(())
}

/// Автобэкап при закрытии окна и по таймеру: выполняется только при наличии изменений.
pub fn auto_backup(app: &AppHandle) {
    if !crate::db::DIRTY.swap(false, Ordering::SeqCst) {
        return;
    }
    if let Err(e) = backup_vault_inner(app) {
        eprintln!("[rizoma] autobackup failed: {e}");
        crate::db::DIRTY.store(true, Ordering::SeqCst);
    }
}

// ===== Полный экспорт / импорт `.riz` =====

fn extract_library(value: Value) -> Value {
    if value.get("format").and_then(Value::as_str) == Some("rizoma-full-library") {
        if let Some(lib) = value.get("library").cloned() {
            return lib;
        }
    }
    value
}

#[tauri::command]
pub async fn export_full_library(app: AppHandle) -> Result<Option<String>, String> {
    let vault = ensure_vault(&app)?;
    let lib_json = crate::db::load_library_json(&app)?;
    if lib_json.is_empty() {
        return Err("Нет данных для экспорта".into());
    }
    let library: Value = serde_json::from_str(&lib_json).map_err(|e| e.to_string())?;
    let default_name = format!("rizoma-library-{}.riz", timestamp_local());
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Экспорт всей библиотеки (.riz)")
        .add_filter("Rizoma библиотека", &["riz"])
        .set_directory(vault.join(EXPORTS_DIR))
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let payload = json!({
        "format": "rizoma-full-library",
        "version": 1,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "exportedAt": now_ms(),
        "library": library,
    });
    fs::write(
        &path,
        serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn import_full_library(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Импорт библиотеки")
        .add_filter("Rizoma библиотека", &["riz"])
        .add_filter("JSON", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let value: Value =
        serde_json::from_str(&content).map_err(|e| format!("Некорректный JSON: {e}"))?;
    let summary = import_value(&app, value)?;
    Ok(Some(summary))
}

fn import_value(app: &AppHandle, value: Value) -> Result<String, String> {
    if value.get("format").and_then(Value::as_str) == Some("rizoma-full-library") {
        let mut library = value
            .get("library")
            .cloned()
            .ok_or("Файл .riz не содержит библиотеку")?;
        if library.get("books").and_then(Value::as_object).is_none() {
            return Err("Файл .riz повреждён: отсутствует список разделов".into());
        }
        normalize_current_book(&mut library);
        let count = count_books(&library);
        crate::db::apply_library_json(app, &library.to_string())?;
        return Ok(format!("Библиотека заменена: разделов — {count}"));
    }

    let mut lib = load_current_library(app)?;

    if value.get("format").and_then(Value::as_str) == Some("plot-blueprint-book")
        && value.get("root").is_some()
    {
        let name = value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Импорт");
        let book = book_from_payload(&value, name);
        insert_book(&mut lib, gen_book_id(), book);
        crate::db::apply_library_json(app, &lib.to_string())?;
        return Ok("Раздел импортирован".into());
    }

    if let Some(books) = value.get("books").and_then(Value::as_object) {
        let count = books.len();
        let mut first_id: Option<String> = None;
        for (_, mut book) in books.clone() {
            let id = gen_book_id();
            if let Some(obj) = book.as_object_mut() {
                obj.insert("id".into(), json!(id));
                if !obj.contains_key("status") {
                    obj.insert("status".into(), json!("progress"));
                }
                if !obj.contains_key("pinnedEmojis") {
                    obj.insert("pinnedEmojis".into(), json!([]));
                }
            }
            if first_id.is_none() {
                first_id = Some(id.clone());
            }
            insert_book(&mut lib, id, book);
        }
        if let Some(archive) = value.get("archive").and_then(Value::as_array) {
            if let Some(arr) = lib.get_mut("archive").and_then(Value::as_array_mut) {
                arr.extend(archive.clone());
            }
        }
        if let Some(id) = first_id {
            if let Some(obj) = lib.as_object_mut() {
                obj.insert("currentBookId".into(), json!(id));
            }
        }
        crate::db::apply_library_json(app, &lib.to_string())?;
        return Ok(format!("Импортировано разделов: {count}"));
    }

    if value.get("nodes").and_then(Value::as_object).is_some()
        && value.get("edges").and_then(Value::as_array).is_some()
    {
        let book = json!({
            "name": "Импорт",
            "root": value,
            "nextNum": 1,
            "status": "progress",
            "pinnedEmojis": [],
        });
        insert_book(&mut lib, gen_book_id(), book);
        crate::db::apply_library_json(app, &lib.to_string())?;
        return Ok("Импортировано".into());
    }

    Err("Неизвестный формат файла".into())
}

fn load_current_library(app: &AppHandle) -> Result<Value, String> {
    let raw = crate::db::load_library_json(app)?;
    if raw.is_empty() {
        return Ok(json!({
            "version": 194,
            "currentBookId": null,
            "books": {},
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null,
        }));
    }
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn count_books(lib: &Value) -> usize {
    lib.get("books")
        .and_then(Value::as_object)
        .map(|b| b.len())
        .unwrap_or(0)
}

/// Если `currentBookId` не указывает на существующий раздел — подставить первый.
fn normalize_current_book(lib: &mut Value) {
    let Some(obj) = lib.as_object_mut() else {
        return;
    };
    let current = obj
        .get("currentBookId")
        .and_then(Value::as_str)
        .map(|s| s.to_string());
    let valid = current
        .as_ref()
        .and_then(|c| {
            obj.get("books")
                .and_then(Value::as_object)
                .map(|b| b.contains_key(c))
        })
        .unwrap_or(false);
    if valid {
        return;
    }
    let first = obj
        .get("books")
        .and_then(Value::as_object)
        .and_then(|b| b.keys().next().cloned());
    obj.insert("currentBookId".into(), json!(first));
}

fn book_from_payload(value: &Value, name: &str) -> Value {
    json!({
        "name": value.get("name").and_then(Value::as_str).unwrap_or(name),
        "root": value.get("root").cloned().unwrap_or_else(|| json!({ "nodes": {}, "edges": [] })),
        "nextNum": value.get("nextNum").and_then(Value::as_i64).unwrap_or(1),
        "status": value.get("status").and_then(Value::as_str).unwrap_or("progress"),
        "pinnedEmojis": value.get("pinnedEmojis").cloned().unwrap_or_else(|| json!([])),
    })
}

fn insert_book(lib: &mut Value, id: String, mut book: Value) {
    if let Some(obj) = book.as_object_mut() {
        obj.insert("id".into(), json!(id.clone()));
    }
    if let Some(root) = lib.as_object_mut() {
        if let Some(books) = root.get_mut("books").and_then(Value::as_object_mut) {
            books.insert(id.clone(), book);
        }
        root.insert("currentBookId".into(), json!(id));
        root.insert("currentPath".into(), json!([]));
    }
}

fn gen_book_id() -> String {
    let seq = IMPORT_SEQ.fetch_add(1, Ordering::Relaxed);
    let v = (now_ms() as u64).wrapping_add(seq);
    format!("b{:08x}", v & 0xffff_ffff)
}

// ===== Экспорт раздела / заметки в .txt / .md =====

#[tauri::command]
pub async fn save_text_file(
    app: AppHandle,
    default_name: String,
    content: String,
    format: String,
) -> Result<Option<String>, String> {
    let (filter_name, ext) = if format == "md" {
        ("Markdown", "md")
    } else if format == "json" {
        ("JSON", "json")
    } else {
        ("Текстовый файл", "txt")
    };
    let vault = ensure_vault(&app)?;
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Сохранить файл")
        .add_filter(filter_name, &[ext])
        .set_directory(vault.join(EXPORTS_DIR))
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_names_sort_chronologically() {
        let names = vec![
            "rizoma-2026-12-23-161301.riz.json",
            "rizoma-2026-12-20-090000.riz.json",
            "rizoma-2026-12-23-090105.riz.json",
        ];
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(
            sorted,
            vec![
                "rizoma-2026-12-20-090000.riz.json",
                "rizoma-2026-12-23-090105.riz.json",
                "rizoma-2026-12-23-161301.riz.json",
            ]
        );
    }

    #[test]
    fn extract_library_unwraps_riz_and_passthrough_legacy() {
        let wrapped = json!({
            "format": "rizoma-full-library",
            "library": { "version": 194, "books": {} }
        });
        let lib = extract_library(wrapped);
        assert!(lib.get("books").is_some());
        assert!(lib.get("format").is_none());

        let legacy = json!({ "version": 194, "books": { "b1": {} } });
        let lib = extract_library(legacy);
        assert!(lib.get("books").is_some());
    }

    #[test]
    fn is_backup_file_matches_pattern() {
        assert!(is_backup_file(Path::new(
            "rizoma-2026-12-23-161301.riz.json"
        )));
        assert!(!is_backup_file(Path::new("notes.txt")));
        assert!(!is_backup_file(Path::new("rizoma-backup.json")));
    }
}
