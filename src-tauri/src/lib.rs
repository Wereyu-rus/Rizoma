use tauri::Manager;

mod db;
mod vault;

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
            vault::choose_vault_folder,
            vault::backup_vault,
            vault::list_backups,
            vault::restore_backup,
            vault::export_full_library,
            vault::import_full_library,
            vault::save_text_file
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
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                crate::vault::auto_backup(window.app_handle());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
