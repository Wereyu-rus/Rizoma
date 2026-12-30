use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Emitter, Manager};

pub mod db;
pub mod trial;
pub mod vault;

/// Флаг «закрытие уже инициировано» — защита от повторной обработки CloseRequested.
static CLOSING: AtomicBool = AtomicBool::new(false);

/// Финализировать закрытие: сделать автобэкап по актуальному снимку и уничтожить окно.
/// Вызывается фронтендом после того, как `save_library` (flush) реально завершился.
/// `skip_backup` используется во время обучения (песочница), чтобы не трогать БД и бэкапы.
#[tauri::command]
async fn finish_close(app: tauri::AppHandle, skip_backup: Option<bool>) -> Result<(), String> {
    if !skip_backup.unwrap_or(false) {
        let backup_app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            match crate::vault::db_path(&backup_app) {
                Ok(path) => {
                    if let Err(e) = crate::db::checkpoint_db_file(&path) {
                        eprintln!("[rizoma] checkpoint before close failed: {e}");
                    }
                }
                Err(e) => eprintln!("[rizoma] db path before close failed: {e}"),
            }
            crate::vault::auto_backup(&backup_app);
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    if let Some(window) = app.get_webview_window("main") {
        window.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            db::migrate,
            db::load_library,
            db::save_library,
            db::search_nodes,
            db::get_app_state,
            db::set_app_state,
            vault::get_vault_path,
            vault::is_mobile_platform,
            vault::choose_vault_folder,
            vault::backup_vault,
            vault::flush_vault,
            vault::list_backups,
            vault::delete_backup,
            vault::prune_backups,
            vault::restore_backup,
            vault::export_full_library,
            vault::import_full_library,
            vault::save_text_file,
            vault::save_binary_file,
            trial::trial_read,
            trial::trial_claim,
            finish_close
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(600));
                crate::vault::auto_backup(&handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Не закрываем сразу: сначала даём фронтенду сбросить последние правки
                // (debounce 400 мс) в SQLite, и только потом делаем бэкап и закрываем.
                if CLOSING.swap(true, Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                let app = window.app_handle().clone();
                let _ = app.emit_to("main", "flush-and-close", ());
                // Фолбэк на случай, если фронтенд не ответит (например, ошибка JS).
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    crate::vault::auto_backup(&app);
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.destroy();
                    }
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
