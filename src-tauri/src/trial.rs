//! Нативная отметка об использованном 24-часовом пробном периоде Pro.
//!
//! Windows/macOS/iOS используют системный keyring, Linux — файл в
//! `$XDG_STATE_HOME/rizoma/`, Android пока возвращает `unavailable`: гипотеза
//! с `/sdcard/Download/rizoma-trial.txt` ещё не проверена на устройстве.

use serde::Serialize;
use tauri::AppHandle;

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "ios"))]
const KEYRING_SERVICE: &str = "com.wereyu.rizoma.trial";
#[cfg(any(target_os = "windows", target_os = "macos", target_os = "ios"))]
const KEYRING_USER: &str = "v1";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialMarker {
    pub status: String,
    pub started_at: Option<i64>,
}

impl TrialMarker {
    fn none() -> Self {
        Self {
            status: "none".to_string(),
            started_at: None,
        }
    }

    fn used(started_at: Option<i64>) -> Self {
        Self {
            status: "used".to_string(),
            started_at,
        }
    }

    fn unavailable() -> Self {
        Self {
            status: "unavailable".to_string(),
            started_at: None,
        }
    }
}

fn parse_started_at(value: &str) -> Option<i64> {
    value.trim().parse::<i64>().ok().filter(|v| *v > 0)
}

#[allow(dead_code)]
mod file_marker {
    use super::{parse_started_at, TrialMarker};
    use std::fs::{self, OpenOptions};
    use std::io::Write;
    use std::path::{Path, PathBuf};

    const MARKER_DIR: &str = "rizoma";
    const MARKER_FILE: &str = "trial-v1";
    const MARKER_HEADER: &str = "Rizoma Pro trial marker\n\
This file records that the 24-hour Pro trial was used on this device.\n\
Delete this file to reset the trial counter.\n";
    const STARTED_AT_PREFIX: &str = "startedAt=";

    pub(super) fn path_in(state_dir: &Path) -> PathBuf {
        state_dir.join(MARKER_DIR).join(MARKER_FILE)
    }

    pub(super) fn read_in(state_dir: &Path) -> TrialMarker {
        let path = path_in(state_dir);
        let content = match fs::read_to_string(&path) {
            Ok(content) => content,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return TrialMarker::none(),
            Err(_) => return TrialMarker::unavailable(),
        };
        let started_at = content.lines().find_map(|line| {
            line.strip_prefix(STARTED_AT_PREFIX)
                .and_then(parse_started_at)
        });
        TrialMarker::used(started_at)
    }

    pub(super) fn claim_in(state_dir: &Path, started_at: i64) -> &'static str {
        if started_at <= 0 {
            return "unavailable";
        }
        let path = path_in(state_dir);
        if let Some(parent) = path.parent() {
            if fs::create_dir_all(parent).is_err() {
                return "unavailable";
            }
        }
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let body = format!("{MARKER_HEADER}{STARTED_AT_PREFIX}{started_at}\n");
                if file.write_all(body.as_bytes()).is_err() || file.sync_all().is_err() {
                    let _ = fs::remove_file(&path);
                    return "unavailable";
                }
                "claimed"
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => "used",
            Err(_) => "unavailable",
        }
    }
}

#[cfg(target_os = "android")]
fn read_marker() -> TrialMarker {
    // Гипотеза с /sdcard/Download/rizoma-trial.txt не проверена на устройстве:
    // ничего не создаём и полагаемся только на app_state.
    TrialMarker::unavailable()
}

#[cfg(target_os = "android")]
fn claim_marker(_started_at: i64) -> &'static str {
    "unavailable"
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "ios"))]
fn keyring_entry() -> Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "ios"))]
fn read_marker() -> TrialMarker {
    let entry = match keyring_entry() {
        Ok(entry) => entry,
        Err(_) => return TrialMarker::unavailable(),
    };
    match entry.get_password() {
        Ok(value) => TrialMarker::used(parse_started_at(&value)),
        Err(keyring::Error::NoEntry) => TrialMarker::none(),
        Err(_) => TrialMarker::unavailable(),
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "ios"))]
fn claim_marker(started_at: i64) -> &'static str {
    if started_at <= 0 {
        return "unavailable";
    }
    let entry = match keyring_entry() {
        Ok(entry) => entry,
        Err(_) => return "unavailable",
    };
    match entry.get_password() {
        Ok(_) => return "used",
        Err(keyring::Error::NoEntry) => {}
        Err(_) => return "unavailable",
    }
    match entry.set_password(&started_at.to_string()) {
        Ok(()) => "claimed",
        Err(_) => "unavailable",
    }
}

#[cfg(not(any(
    target_os = "android",
    target_os = "windows",
    target_os = "macos",
    target_os = "ios"
)))]
fn state_dir() -> Option<std::path::PathBuf> {
    if let Ok(xdg) = std::env::var("XDG_STATE_HOME") {
        let trimmed = xdg.trim();
        if !trimmed.is_empty() {
            return Some(std::path::PathBuf::from(trimmed));
        }
    }
    let home = std::env::var("HOME").ok()?;
    if home.trim().is_empty() {
        return None;
    }
    Some(std::path::PathBuf::from(home).join(".local").join("state"))
}

#[cfg(not(any(
    target_os = "android",
    target_os = "windows",
    target_os = "macos",
    target_os = "ios"
)))]
fn read_marker() -> TrialMarker {
    match state_dir() {
        Some(dir) => file_marker::read_in(&dir),
        None => TrialMarker::unavailable(),
    }
}

#[cfg(not(any(
    target_os = "android",
    target_os = "windows",
    target_os = "macos",
    target_os = "ios"
)))]
fn claim_marker(started_at: i64) -> &'static str {
    match state_dir() {
        Some(dir) => file_marker::claim_in(&dir, started_at),
        None => "unavailable",
    }
}

/// Прочитать нативную отметку пробного периода.
#[tauri::command]
pub async fn trial_read(app: AppHandle) -> Result<TrialMarker, String> {
    let _ = app;
    tauri::async_runtime::spawn_blocking(read_marker)
        .await
        .map_err(|e| e.to_string())
}

/// Записать нативную отметку атомарно; повторный вызов возвращает `used`.
#[tauri::command]
pub async fn trial_claim(app: AppHandle, started_at: i64) -> Result<String, String> {
    let _ = app;
    tauri::async_runtime::spawn_blocking(move || claim_marker(started_at).to_string())
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_state_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "rizoma-trial-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp state dir");
        dir
    }

    #[test]
    fn file_marker_roundtrip_and_repeat_claim_returns_used() {
        let dir = temp_state_dir("claim");
        assert_eq!(file_marker::read_in(&dir), TrialMarker::none());

        assert_eq!(file_marker::claim_in(&dir, 1_700_000_000_000), "claimed");
        assert_eq!(
            file_marker::read_in(&dir),
            TrialMarker::used(Some(1_700_000_000_000))
        );
        assert_eq!(
            file_marker::claim_in(&dir, 1_700_000_999_000),
            "used",
            "second claim must be rejected"
        );
        assert_eq!(
            file_marker::read_in(&dir),
            TrialMarker::used(Some(1_700_000_000_000)),
            "original timestamp must survive"
        );

        let content = fs::read_to_string(file_marker::path_in(&dir)).expect("read marker");
        assert!(content.contains("startedAt=1700000000000"));
        assert!(content.contains("Delete this file"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_marker_without_date_is_treated_as_used() {
        let dir = temp_state_dir("nodate");
        let path = file_marker::path_in(&dir);
        fs::create_dir_all(path.parent().expect("parent")).expect("create parent");
        fs::write(&path, "broken marker without timestamp\n").expect("write marker");

        assert_eq!(file_marker::read_in(&dir), TrialMarker::used(None));
        assert_eq!(file_marker::claim_in(&dir, 42), "used");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_started_at_is_not_claimed() {
        let dir = temp_state_dir("invalid");
        assert_eq!(file_marker::claim_in(&dir, 0), "unavailable");
        assert_eq!(file_marker::claim_in(&dir, -5), "unavailable");
        assert_eq!(file_marker::read_in(&dir), TrialMarker::none());
        let _ = fs::remove_dir_all(&dir);
    }
}
