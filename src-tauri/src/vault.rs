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
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tauri_plugin_store::StoreExt;

#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_fs::FsExt;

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

/// Нормализовать путь для файловых API Windows: длинные абсолютные пути
/// (включая UNC) получают префикс `\\?\`, чтобы обойти ограничение MAX_PATH.
/// Для коротких и не-Windows путей возвращает исходный путь.
pub fn to_fs_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if !path.is_absolute() || s.starts_with(r"\\?\") || s.chars().count() < 240 {
            return path.to_path_buf();
        }
        let normalized = s.replace('/', "\\");
        if let Some(rest) = normalized.strip_prefix(r"\\") {
            return PathBuf::from(format!(r"\\?\UNC\{rest}"));
        }
        PathBuf::from(format!(r"\\?\{normalized}"))
    }
    #[cfg(not(windows))]
    {
        path.to_path_buf()
    }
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

/// Цель сборки — мобильная платформа (Android/iOS).
pub fn is_mobile_target() -> bool {
    cfg!(any(target_os = "android", target_os = "ios"))
}

/// Чистый выбор папки хранилища по умолчанию.
///
/// На мобильных платформах доступен только sandbox приложения
/// (`app_data_dir/RizomaVault`) — `Documents`/`home` недоступны для записи.
/// На десктопе сохраняется прежняя последовательность: `Documents` →
/// `~/Documents` → `~/RizomaVault` → `app_data_dir`.
pub fn resolve_default_vault_dir(
    is_mobile: bool,
    app_data_dir: Option<&Path>,
    document_dir: Option<&Path>,
    home_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    if is_mobile {
        return app_data_dir
            .map(|d| d.join(DEFAULT_VAULT_NAME))
            .ok_or_else(|| "Каталог данных приложения недоступен".to_string());
    }
    if let Some(docs) = document_dir {
        return Ok(docs.join(DEFAULT_VAULT_NAME));
    }
    // Fallback: без настроенных XDG user-dirs `document_dir()` возвращает ошибку.
    // Пробуем `~/Documents`, затем `~/RizomaVault`, затем каталог данных приложения.
    if let Some(home) = home_dir {
        let docs = home.join("Documents");
        if docs.exists() {
            return Ok(docs.join(DEFAULT_VAULT_NAME));
        }
        return Ok(home.join(DEFAULT_VAULT_NAME));
    }
    app_data_dir
        .map(|d| d.join(DEFAULT_VAULT_NAME))
        .ok_or_else(|| "Каталог данных приложения недоступен".to_string())
}

fn default_vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data = app.path().app_data_dir().ok();
    let docs = app.path().document_dir().ok();
    let home = app.path().home_dir().ok();
    resolve_default_vault_dir(
        is_mobile_target(),
        app_data.as_deref(),
        docs.as_deref(),
        home.as_deref(),
    )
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
/// На мобильных платформах сохранённый путь игнорируется: доступен только sandbox.
pub fn vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if is_mobile_target() {
        return default_vault_dir(app);
    }
    Ok(stored_vault_dir(app).unwrap_or(default_vault_dir(app)?))
}

/// Создать папку хранилища и подпапки `backups/`/`exports/` по указанному пути.
pub fn ensure_vault_at(dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(to_fs_path(dir)).map_err(|e| e.to_string())?;
    fs::create_dir_all(to_fs_path(&dir.join(BACKUPS_DIR))).map_err(|e| e.to_string())?;
    fs::create_dir_all(to_fs_path(&dir.join(EXPORTS_DIR))).map_err(|e| e.to_string())?;
    Ok(dir.to_path_buf())
}

/// Создать папку хранилища и подпапки `backups/`/`exports/`; вернуть её путь.
pub fn ensure_vault(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = vault_dir(app)?;
    ensure_vault_at(&dir)
}

/// Внутри `rizoma.db` хранилища. При первом запуске новой версии переносит базу
/// из прежнего расположения (`app_data_dir/rizoma.db`).
pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = ensure_vault(app)?;
    let target = dir.join(DB_FILE);
    // На мобильных платформах Vault сам лежит в `app_data_dir` — переносить нечего.
    if !is_mobile_target() && !to_fs_path(&target).exists() {
        if let Ok(legacy_dir) = app.path().app_data_dir() {
            let legacy = legacy_dir.join(DB_FILE);
            if to_fs_path(&legacy).exists() {
                let _ = crate::db::checkpoint_db_file(&legacy);
                copy_db_files(&legacy, &target)?;
            }
        }
    }
    Ok(target)
}

/// Скопировать файлы БД (`rizoma.db` + `-wal`/`-shm`), не проглатывая ошибки.
pub fn copy_db_files(src: &Path, dst: &Path) -> Result<(), String> {
    fs::copy(to_fs_path(src), to_fs_path(dst)).map_err(|e| e.to_string())?;
    for suffix in ["-wal", "-shm"] {
        let mut s = src.as_os_str().to_owned();
        s.push(suffix);
        let s = PathBuf::from(s);
        if to_fs_path(&s).exists() {
            let mut d = dst.as_os_str().to_owned();
            d.push(suffix);
            fs::copy(to_fs_path(&s), to_fs_path(&PathBuf::from(d))).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Нативный диалог файлов с родителем-окном на десктопе (чтобы окно
/// оставалось модальным и не терялось за полноэкранным окном).
fn file_dialog(app: &AppHandle) -> FileDialogBuilder<tauri::Wry> {
    let builder = app.dialog().file();
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window("main") {
        return builder.set_parent(&window);
    }
    builder
}

fn set_vault_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    store.set(VAULT_PATH_KEY, path.to_string_lossy().to_string());
    store.save().map_err(|e| e.to_string())
}

// ===== Путь хранилища =====

#[tauri::command]
pub async fn get_vault_path(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(ensure_vault(&app)?.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn is_mobile_platform() -> bool {
    is_mobile_target()
}

#[tauri::command]
pub async fn choose_vault_folder(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Err("Смена папки хранилища недоступна на мобильных устройствах".to_string())
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(picked) = file_dialog(&app)
            .set_title("Выберите папку хранилища RizomaVault")
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let new_dir = picked.into_path().map_err(|e| e.to_string())?;
        ensure_vault_at(&new_dir)?;

        // Переносим текущую базу в новую папку, чтобы не потерять данные.
        let new_db = new_dir.join(DB_FILE);
        if !to_fs_path(&new_db).exists() {
            if let Ok(old_db) = db_path(&app) {
                if to_fs_path(&old_db).exists() {
                    let _ = crate::db::checkpoint_db_file(&old_db);
                    copy_db_files(&old_db, &new_db)?;
                }
            }
        }
        set_vault_path(&app, &new_dir)?;
        Ok(Some(new_dir.to_string_lossy().to_string()))
    }
}

// ===== Бэкапы =====

pub fn rotate_backups_at(vault: &Path) -> Result<(), String> {
    prune_backups_in(vault, MAX_BACKUPS).map(|_| ())
}

/// Удалить старые резервные копии, оставив `keep` новейших. Возвращает число удалённых.
pub fn prune_backups_in(vault: &Path, keep: usize) -> Result<usize, String> {
    if keep == 0 {
        return Err("Нельзя удалить все резервные копии".to_string());
    }
    let backups = vault.join(BACKUPS_DIR);
    let backups_fs = to_fs_path(&backups);
    let mut files: Vec<PathBuf> = fs::read_dir(&backups_fs)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_backup_file(p))
        .collect();
    if files.len() <= keep {
        return Ok(0);
    }
    // Имена фиксированной ширины сортируются хронологически.
    files.sort_by_key(|p| p.file_name().map(|n| n.to_owned()));
    let excess = files.len() - keep;
    for old in files.iter().take(excess) {
        fs::remove_file(to_fs_path(old)).map_err(|e| e.to_string())?;
    }
    Ok(excess)
}

/// Удалить одну резервную копию по имени файла внутри `vault/backups`.
pub fn delete_backup_in(vault: &Path, name: &str) -> Result<(), String> {
    let candidate = Path::new(name);
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || candidate.file_name() != Some(std::ffi::OsStr::new(name))
        || !is_backup_file(candidate)
    {
        return Err("Недопустимое имя резервной копии".to_string());
    }
    let path = vault.join(BACKUPS_DIR).join(name);
    fs::remove_file(to_fs_path(&path)).map_err(|e| e.to_string())
}

fn is_backup_file(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.starts_with("rizoma-") && n.ends_with(".riz.json"))
        .unwrap_or(false)
}

/// Записать резервную копию библиотеки в `vault/backups` (с ротацией).
pub fn backup_to_vault(vault: &Path, lib_json: &str) -> Result<BackupInfo, String> {
    if lib_json.is_empty() {
        return Err("Нет данных для резервной копии".into());
    }
    let value: Value = serde_json::from_str(lib_json).map_err(|e| e.to_string())?;
    let backups = vault.join(BACKUPS_DIR);
    fs::create_dir_all(to_fs_path(&backups)).map_err(|e| e.to_string())?;
    let name = format!("rizoma-{}.riz.json", timestamp_local());
    let path = backups.join(&name);
    let content = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    fs::write(to_fs_path(&path), content.as_bytes()).map_err(|e| e.to_string())?;
    rotate_backups_at(vault)?;
    Ok(BackupInfo {
        name,
        path: path.to_string_lossy().to_string(),
        size: content.len() as u64,
        created_ms: now_ms(),
    })
}

fn strip_graph_view(graph: &mut Value) {
    let Some(obj) = graph.as_object_mut() else {
        return;
    };
    obj.remove("view");
    if let Some(nodes) = obj.get_mut("nodes").and_then(Value::as_object_mut) {
        for node in nodes.values_mut() {
            if let Some(child) = node.get_mut("child") {
                strip_graph_view(child);
            }
        }
    }
}

/// Отпечаток библиотеки без волатильных полей (позиция просмотра, навигация,
/// недавние блоки, время правки), чтобы автобэкап не срабатывал на пустые сохранения.
fn backup_fingerprint(value: &Value) -> Value {
    let mut fingerprint = value.clone();
    let Some(obj) = fingerprint.as_object_mut() else {
        return fingerprint;
    };
    for key in ["currentPath", "currentBookId", "recentBlocks", "lastEdited"] {
        obj.remove(key);
    }
    if let Some(books) = obj.get_mut("books").and_then(Value::as_object_mut) {
        for book in books.values_mut() {
            if let Some(root) = book.get_mut("root") {
                strip_graph_view(root);
            }
        }
    }
    if let Some(archive) = obj.get_mut("archive").and_then(Value::as_array_mut) {
        for item in archive.iter_mut() {
            if let Some(fragment) = item.get_mut("fragment") {
                strip_graph_view(fragment);
            }
        }
    }
    fingerprint
}

/// Автобэкап: создать файл, только если содержимое (без волатильных полей)
/// отличается от новейшей резервной копии или она отсутствует/повреждена.
pub fn auto_backup_to_vault(vault: &Path, lib_json: &str) -> Result<Option<BackupInfo>, String> {
    if lib_json.is_empty() {
        return Err("Нет данных для резервной копии".into());
    }
    let value: Value = serde_json::from_str(lib_json).map_err(|e| e.to_string())?;
    let fingerprint = backup_fingerprint(&value);
    if let Ok(backups) = list_backups_in(vault) {
        if let Some(latest) = backups.first() {
            let stored = fs::read_to_string(to_fs_path(Path::new(&latest.path)))
                .ok()
                .and_then(|content| serde_json::from_str::<Value>(&content).ok());
            if stored
                .map(|stored| backup_fingerprint(&stored) == fingerprint)
                .unwrap_or(false)
            {
                return Ok(None);
            }
        }
    }
    backup_to_vault(vault, lib_json).map(Some)
}

fn backup_vault_inner(app: &AppHandle) -> Result<BackupInfo, String> {
    let vault = ensure_vault(app)?;
    let lib_json = crate::db::load_library_json(app)?;
    backup_to_vault(&vault, &lib_json)
}

#[tauri::command]
pub async fn backup_vault(app: AppHandle) -> Result<BackupInfo, String> {
    tauri::async_runtime::spawn_blocking(move || backup_vault_inner(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Список резервных копий в `vault/backups` (новые первыми).
pub fn list_backups_in(vault: &Path) -> Result<Vec<BackupInfo>, String> {
    let backups = vault.join(BACKUPS_DIR);
    let mut infos: Vec<BackupInfo> = fs::read_dir(to_fs_path(&backups))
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
                name: name.clone(),
                path: backups.join(&name).to_string_lossy().to_string(),
                size: meta.len(),
                created_ms,
            })
        })
        .collect();
    infos.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(infos)
}

#[tauri::command]
pub async fn list_backups(app: AppHandle) -> Result<Vec<BackupInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let vault = ensure_vault(&app)?;
        list_backups_in(&vault)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_backup(app: AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let vault = ensure_vault(&app)?;
        delete_backup_in(&vault, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn prune_backups(app: AppHandle, keep: usize) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let vault = ensure_vault(&app)?;
        prune_backups_in(&vault, keep)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Разобрать содержимое резервной копии / `.riz` в нормализованную библиотеку.
pub fn parse_restored_library(content: &str) -> Result<Value, String> {
    let value: Value =
        serde_json::from_str(content).map_err(|e| format!("Некорректный JSON: {e}"))?;
    let mut library = extract_library(value);
    if library.get("books").and_then(Value::as_object).is_none() {
        return Err("Файл не является сохранением Rizoma".into());
    }
    normalize_library_defaults(&mut library);
    Ok(library)
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, path: String) -> Result<(), String> {
    let library = tauri::async_runtime::spawn_blocking(move || {
        let content = fs::read_to_string(to_fs_path(Path::new(&path)))
            .map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
        parse_restored_library(&content)
    })
    .await
    .map_err(|e| e.to_string())??;
    let json = library.to_string();
    tauri::async_runtime::spawn_blocking(move || crate::db::apply_library_json(&app, &json))
        .await
        .map_err(|e| e.to_string())?
}

/// Автобэкап при закрытии окна и по таймеру: выполняется только при наличии изменений.
pub fn auto_backup(app: &AppHandle) {
    if !crate::db::DIRTY.swap(false, Ordering::SeqCst) {
        return;
    }
    let result = (|| -> Result<(), String> {
        let vault = ensure_vault(app)?;
        let lib_json = crate::db::load_library_json(app)?;
        auto_backup_to_vault(&vault, &lib_json)?;
        Ok(())
    })();
    if let Err(e) = result {
        eprintln!("[rizoma] autobackup failed: {e}");
        crate::db::DIRTY.store(true, Ordering::SeqCst);
    }
}

/// Сбросить WAL в основной файл БД и сделать автобэкап (если были изменения).
/// Вызывается фронтендом при сворачивании/уходе приложения в фон; процесс не закрывается.
#[tauri::command]
pub async fn flush_vault(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = db_path(&app)?;
        crate::db::checkpoint_db_file(&path)?;
        auto_backup(&app);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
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

/// Собрать полезную нагрузку полного экспорта `.riz`.
pub fn build_full_export_payload(library: &Value) -> Value {
    json!({
        "format": "rizoma-full-library",
        "version": 1,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "exportedAt": now_ms(),
        "library": library,
    })
}

/// Прочитать UTF-8 текст из файла, выбранного нативным пикером.
/// На десктопе работает с `to_fs_path`; на мобильных — через `tauri-plugin-fs`
/// (поддерживает `content://` и `file://`, освобождает iOS security-scoped ресурс).
fn read_picked_text(app: &AppHandle, picked: FilePath) -> Result<String, String> {
    let _ = app;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let result = app
            .fs()
            .read_to_string(picked.clone())
            .map_err(|e| e.to_string());
        #[cfg(target_os = "ios")]
        let _ = app
            .fs()
            .stop_accessing_security_scoped_resource(picked.clone());
        result
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let path = picked.into_path().map_err(|e| e.to_string())?;
        read_utf8_file(&path)
    }
}

/// Записать байты в файл, выбранный нативным пикером (общий путь для текста и бинарных данных).
/// На десктопе работает с `to_fs_path`; на мобильных — через `tauri-plugin-fs`.
fn write_picked_bytes(app: &AppHandle, picked: FilePath, bytes: &[u8]) -> Result<(), String> {
    let _ = app;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        use std::io::Write;
        let mut opts = tauri_plugin_fs::OpenOptions::new();
        opts.write(true).truncate(true).create(true);
        let mut file = app
            .fs()
            .open(picked.clone(), opts)
            .map_err(|e| e.to_string())?;
        let write_result = file.write_all(bytes).map_err(|e| e.to_string());
        drop(file);
        #[cfg(target_os = "ios")]
        let _ = app
            .fs()
            .stop_accessing_security_scoped_resource(picked.clone());
        write_result
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let path = picked.into_path().map_err(|e| e.to_string())?;
        write_binary_file(&path, bytes)
    }
}

/// Записать UTF-8 текст в файл, выбранный нативным пикером.
fn write_picked_text(app: &AppHandle, picked: FilePath, content: &str) -> Result<(), String> {
    write_picked_bytes(app, picked, content.as_bytes())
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
    let Some(picked) = file_dialog(&app)
        .set_title("Экспорт всей библиотеки (.riz)")
        .add_filter("Rizoma библиотека", &["riz"])
        .set_directory(to_fs_path(&vault.join(EXPORTS_DIR)))
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let payload = build_full_export_payload(&library);
    let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    let display = picked.to_string();
    write_picked_text(&app, picked, &text)?;
    Ok(Some(display))
}

#[tauri::command]
pub async fn import_full_library(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = file_dialog(&app)
        .set_title("Импорт библиотеки")
        .add_filter("Rizoma библиотека", &["riz"])
        .add_filter("JSON", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let content =
        read_picked_text(&app, picked).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let value: Value =
        serde_json::from_str(&content).map_err(|e| format!("Некорректный JSON: {e}"))?;
    let summary = import_value(&app, value)?;
    Ok(Some(summary))
}

/// Разобрать полезную нагрузку полного импорта `.riz` и нормализовать библиотеку.
pub fn parse_full_library(value: Value) -> Result<Value, String> {
    if value.get("format").and_then(Value::as_str) != Some("rizoma-full-library") {
        return Err("Файл не является экспортом .riz".into());
    }
    let mut library = value
        .get("library")
        .cloned()
        .ok_or("Файл .riz не содержит библиотеку")?;
    if library.get("books").and_then(Value::as_object).is_none() {
        return Err("Файл .riz повреждён: отсутствует список разделов".into());
    }
    normalize_library_defaults(&mut library);
    Ok(library)
}

fn import_value(app: &AppHandle, value: Value) -> Result<String, String> {
    if value.get("format").and_then(Value::as_str) == Some("rizoma-full-library") {
        let library = parse_full_library(value)?;
        let count = count_books(&library);
        crate::db::apply_library_json(app, &library.to_string())?;
        return Ok(format!("Библиотека заменена: разделов — {count}"));
    }

    let mut lib = load_current_library(app)?;
    let summary = import_legacy_into(&mut lib, value)?;
    crate::db::apply_library_json(app, &lib.to_string())?;
    Ok(summary)
}

/// Импортировать legacy-формат раздела (`plot-blueprint-book`, `{books}`,
/// `{nodes, edges}`) в уже существующую библиотеку.
pub fn import_legacy_into(lib: &mut Value, value: Value) -> Result<String, String> {
    normalize_library_defaults(lib);

    if value.get("format").and_then(Value::as_str) == Some("plot-blueprint-book")
        && value.get("root").is_some()
    {
        let name = value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Импорт");
        let id = gen_unique_book_id(lib);
        let mut book = book_from_payload(&value, name);
        normalize_book_value(&mut book, &id);
        insert_book(lib, id, book);
        return Ok("Раздел импортирован".into());
    }

    if let Some(books) = value.get("books").and_then(Value::as_object) {
        let count = books.len();
        let mut first_id: Option<String> = None;
        for (_, mut book) in books.clone() {
            let id = gen_unique_book_id(lib);
            normalize_book_value(&mut book, &id);
            if first_id.is_none() {
                first_id = Some(id.clone());
            }
            insert_book(lib, id, book);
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
        return Ok(format!("Импортировано разделов: {count}"));
    }

    if value.get("nodes").and_then(Value::as_object).is_some()
        && value.get("edges").and_then(Value::as_array).is_some()
    {
        let id = gen_unique_book_id(lib);
        let mut book = json!({
            "name": "Импорт",
            "root": value,
            "nextNum": 1,
            "status": "progress",
            "pinnedEmojis": [],
        });
        normalize_book_value(&mut book, &id);
        insert_book(lib, id, book);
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

/// Достроить отсутствующие поля библиотеки и нормализовать книги
/// (статус, pinnedEmojis, nextNum, root.nodes/edges), чтобы UI не падал
/// на неполных legacy-импортах.
pub fn normalize_library_defaults(lib: &mut Value) {
    let Some(obj) = lib.as_object_mut() else {
        *lib = json!({
            "version": 194,
            "currentBookId": null,
            "books": {},
            "archive": [],
            "currentPath": [],
            "recentBlocks": [],
            "lastEdited": null,
        });
        return;
    };
    obj.insert("version".into(), json!(194));
    if !matches!(obj.get("books"), Some(Value::Object(_))) {
        obj.insert("books".into(), json!({}));
    }
    if !matches!(obj.get("archive"), Some(Value::Array(_))) {
        obj.insert("archive".into(), json!([]));
    }
    if !matches!(obj.get("currentPath"), Some(Value::Array(_))) {
        obj.insert("currentPath".into(), json!([]));
    }
    if !matches!(obj.get("recentBlocks"), Some(Value::Array(_))) {
        obj.insert("recentBlocks".into(), json!([]));
    }
    if !obj.contains_key("lastEdited") {
        obj.insert("lastEdited".into(), Value::Null);
    }

    let ids: Vec<String> = obj
        .get("books")
        .and_then(Value::as_object)
        .map(|books| books.keys().cloned().collect())
        .unwrap_or_default();
    for id in ids {
        let mut book = obj
            .get("books")
            .and_then(Value::as_object)
            .and_then(|books| books.get(&id))
            .cloned()
            .unwrap_or_else(|| json!({}));
        normalize_book_value(&mut book, &id);
        if let Some(books) = obj.get_mut("books").and_then(Value::as_object_mut) {
            books.insert(id, book);
        }
    }
    normalize_current_book(lib);
}

fn normalize_book_value(book: &mut Value, id: &str) {
    if !book.is_object() {
        *book = json!({});
    }
    let Some(obj) = book.as_object_mut() else {
        return;
    };
    obj.insert("id".into(), json!(id));
    let status = match obj.get("status").and_then(Value::as_str) {
        Some("done") => "done",
        Some("frozen") => "frozen",
        Some("abandoned") => "abandoned",
        _ => "progress",
    };
    obj.insert("status".into(), json!(status));
    if !matches!(obj.get("pinnedEmojis"), Some(Value::Array(_))) {
        obj.insert("pinnedEmojis".into(), json!([]));
    }
    let next_num = obj
        .get("nextNum")
        .and_then(Value::as_i64)
        .filter(|n| *n >= 1)
        .unwrap_or(1);
    obj.insert("nextNum".into(), json!(next_num));
    if !obj.get("name").and_then(Value::as_str).is_some() {
        obj.insert("name".into(), json!("Импорт"));
    }
    let root = obj.entry("root").or_insert_with(|| json!({}));
    if !root.is_object() {
        *root = json!({});
    }
    if let Some(root_obj) = root.as_object_mut() {
        if !matches!(root_obj.get("nodes"), Some(Value::Object(_))) {
            root_obj.insert("nodes".into(), json!({}));
        }
        if !matches!(root_obj.get("edges"), Some(Value::Array(_))) {
            root_obj.insert("edges".into(), json!([]));
        }
    }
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
        if !matches!(root.get("books"), Some(Value::Object(_))) {
            root.insert("books".into(), json!({}));
        }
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

fn gen_unique_book_id(lib: &Value) -> String {
    for _ in 0..100 {
        let id = gen_book_id();
        let exists = lib
            .get("books")
            .and_then(Value::as_object)
            .map(|books| books.contains_key(&id))
            .unwrap_or(false);
        if !exists {
            return id;
        }
    }
    let mut n = 0u64;
    loop {
        let id = format!("b{:08x}", n & 0xffff_ffff);
        let exists = lib
            .get("books")
            .and_then(Value::as_object)
            .map(|books| books.contains_key(&id))
            .unwrap_or(false);
        if !exists {
            return id;
        }
        n = n.wrapping_add(1);
    }
}

// ===== Экспорт раздела / заметки в .txt / .md =====

/// Записать произвольные байты (с поддержкой длинных/кириллических путей Windows).
pub fn write_binary_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::write(to_fs_path(path), bytes).map_err(|e| e.to_string())
}

/// Записать UTF-8 файл (с поддержкой длинных/кириллических путей Windows).
pub fn write_utf8_file(path: &Path, content: &str) -> Result<(), String> {
    write_binary_file(path, content.as_bytes())
}

/// Разрешённые форматы бинарного экспорта: имя фильтра и расширение.
fn binary_format_spec(format: &str) -> Result<(&'static str, &'static str), String> {
    match format.trim().to_ascii_lowercase().as_str() {
        "epub" => Ok(("EPUB", "epub")),
        _ => Err(format!("Неподдерживаемый формат файла: {format}")),
    }
}

/// Прочитать UTF-8 файл (с поддержкой длинных/кириллических путей Windows).
pub fn read_utf8_file(path: &Path) -> Result<String, String> {
    fs::read_to_string(to_fs_path(path)).map_err(|e| e.to_string())
}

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
    let Some(picked) = file_dialog(&app)
        .set_title("Сохранить файл")
        .add_filter(filter_name, &[ext])
        .set_directory(to_fs_path(&vault.join(EXPORTS_DIR)))
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let display = picked.to_string();
    write_picked_text(&app, picked, &content)?;
    Ok(Some(display))
}

#[tauri::command]
pub async fn save_binary_file(
    app: AppHandle,
    default_name: String,
    data: Vec<u8>,
    format: String,
) -> Result<Option<String>, String> {
    let (filter_name, ext) = binary_format_spec(&format)?;
    let vault = ensure_vault(&app)?;
    let Some(picked) = file_dialog(&app)
        .set_title("Сохранить файл")
        .add_filter(filter_name, &[ext])
        .set_directory(to_fs_path(&vault.join(EXPORTS_DIR)))
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let display = picked.to_string();
    write_picked_bytes(&app, picked, &data)?;
    Ok(Some(display))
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
    fn save_binary_file_accepts_only_epub_and_preserves_bytes() {
        assert!(binary_format_spec("epub").is_ok());
        assert!(binary_format_spec("EPUB").is_ok());
        assert!(binary_format_spec("pdf").is_err());
        assert!(binary_format_spec("").is_err());
        assert!(binary_format_spec("zip").is_err());

        let dir = std::env::temp_dir().join(format!("rizoma-binary-test-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("book.epub");
        let bytes: Vec<u8> = vec![0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe, 0xc3, 0xa9];
        write_binary_file(&path, &bytes).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_backup_file_matches_pattern() {
        assert!(is_backup_file(Path::new(
            "rizoma-2026-12-23-161301.riz.json"
        )));
        assert!(!is_backup_file(Path::new("notes.txt")));
        assert!(!is_backup_file(Path::new("rizoma-backup.json")));
    }

    #[test]
    fn delete_backup_in_removes_only_named_file_and_rejects_unsafe_names() {
        let base = std::env::temp_dir().join(format!("rizoma-delete-test-{}", now_ms()));
        let vault = base.join("vault");
        ensure_vault_at(&vault).unwrap();
        let backups = vault.join(BACKUPS_DIR);
        let target = "rizoma-2026-12-23-161301.riz.json";
        let other = "rizoma-2026-12-22-090000.riz.json";
        fs::write(backups.join(target), "{}").unwrap();
        fs::write(backups.join(other), "{}").unwrap();
        fs::write(backups.join("notes.txt"), "keep").unwrap();

        for bad in [
            "../x",
            "a/b",
            r"C:\x",
            r"..\x",
            "notes.txt",
            "rizoma-2026-12-23-161301.riz.json/x",
        ] {
            assert!(delete_backup_in(&vault, bad).is_err(), "accepted {bad}");
        }
        assert!(backups.join(target).exists());

        delete_backup_in(&vault, target).unwrap();
        assert!(!backups.join(target).exists());
        assert!(backups.join(other).exists());
        assert!(backups.join("notes.txt").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn prune_backups_in_keeps_newest_and_rejects_zero() {
        let base = std::env::temp_dir().join(format!("rizoma-prune-test-{}", now_ms()));
        let vault = base.join("vault");
        ensure_vault_at(&vault).unwrap();
        let backups = vault.join(BACKUPS_DIR);
        for i in 1..=7 {
            let name = format!("rizoma-2026-12-{i:02}-120000.riz.json");
            fs::write(backups.join(name), "{}").unwrap();
        }
        fs::write(backups.join("notes.txt"), "keep").unwrap();

        assert!(prune_backups_in(&vault, 0).is_err());
        assert_eq!(prune_backups_in(&vault, 3).unwrap(), 4);
        let names: Vec<String> = list_backups_in(&vault)
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert_eq!(
            names,
            vec![
                "rizoma-2026-12-07-120000.riz.json",
                "rizoma-2026-12-06-120000.riz.json",
                "rizoma-2026-12-05-120000.riz.json",
            ]
        );
        assert!(backups.join("notes.txt").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn parse_restored_library_rejects_corrupted_and_normalizes_defaults() {
        assert!(parse_restored_library("{bad").is_err());
        assert!(parse_restored_library(r#"{"version":194}"#).is_err());
        let restored =
            parse_restored_library(r#"{"books":{"b1":{"name":"Книга","status":"bad"}}}"#)
                .expect("parse legacy");
        assert_eq!(restored["version"], 194);
        assert_eq!(restored["currentBookId"], "b1");
        assert_eq!(restored["books"]["b1"]["status"], "progress");
        assert!(restored["books"]["b1"]["root"]["nodes"].is_object());
        assert!(restored["books"]["b1"]["root"]["edges"].is_array());
        assert!(restored["archive"].is_array());
        assert!(restored["recentBlocks"].is_array());
    }

    #[test]
    fn resolve_default_vault_dir_mobile_uses_app_data_only() {
        let app_data = Path::new("/sandbox/app");
        let docs = Path::new("/docs");
        let home = Path::new("/home/user");
        let got = resolve_default_vault_dir(true, Some(app_data), Some(docs), Some(home)).unwrap();
        assert_eq!(got, app_data.join(DEFAULT_VAULT_NAME));
        assert!(resolve_default_vault_dir(true, None, Some(docs), Some(home)).is_err());
    }

    #[test]
    fn resolve_default_vault_dir_desktop_fallbacks() {
        let app_data = Path::new("appdata");
        let docs = Path::new("docsdir");
        let got = resolve_default_vault_dir(false, Some(app_data), Some(docs), None).unwrap();
        assert_eq!(got, docs.join(DEFAULT_VAULT_NAME));

        let base = std::env::temp_dir().join(format!("rizoma-vault-test-{}", now_ms()));
        let home_with_docs = base.join("home1");
        std::fs::create_dir_all(home_with_docs.join("Documents")).unwrap();
        let got =
            resolve_default_vault_dir(false, Some(app_data), None, Some(&home_with_docs)).unwrap();
        assert_eq!(
            got,
            home_with_docs.join("Documents").join(DEFAULT_VAULT_NAME)
        );

        let home_no_docs = base.join("home2");
        std::fs::create_dir_all(&home_no_docs).unwrap();
        let got =
            resolve_default_vault_dir(false, Some(app_data), None, Some(&home_no_docs)).unwrap();
        assert_eq!(got, home_no_docs.join(DEFAULT_VAULT_NAME));

        let got = resolve_default_vault_dir(false, Some(app_data), None, None).unwrap();
        assert_eq!(got, app_data.join(DEFAULT_VAULT_NAME));
        assert!(resolve_default_vault_dir(false, None, None, None).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(windows)]
    #[test]
    fn to_fs_path_adds_extended_prefix_only_for_long_absolute_paths() {
        let short = Path::new(r"C:\Users\Иван\Documents\RizomaVault\rizoma.db");
        assert_eq!(to_fs_path(short), short);

        let long_drive = PathBuf::from(format!(r"C:\{}\file.txt", "я".repeat(240)));
        let prefixed = to_fs_path(&long_drive);
        assert!(prefixed.to_string_lossy().starts_with(r"\\?\C:\"));

        let long_unc = PathBuf::from(format!(r"\\server\share\{}", "a".repeat(240)));
        let prefixed_unc = to_fs_path(&long_unc);
        assert!(prefixed_unc
            .to_string_lossy()
            .starts_with(r"\\?\UNC\server\share\"));

        let already = PathBuf::from(r"\\?\C:\already\long");
        assert_eq!(to_fs_path(&already), already);
    }
}
