use rizoma_lib::db;
use rizoma_lib::vault;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "Rizoma Аудит {} {} {}",
            tag,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(vault::to_fs_path(&dir)).expect("create temp dir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(vault::to_fs_path(&self.0));
    }
}

fn sample_library() -> Value {
    json!({
        "version": 194,
        "currentBookId": "bТест01",
        "books": {
            "bТест01": {
                "id": "bТест01",
                "name": "Роман с пробелами и эмодзи 🌱",
                "status": "progress",
                "nextNum": 4,
                "pinnedEmojis": ["👑", "🔥"],
                "root": {
                    "nodes": {
                        "n1": {
                            "id": "n1", "num": 1,
                            "text": "Конфликт в сюжете\nвторая строка 😀",
                            "x": 10.0, "y": 20.0, "w": 240.0, "h": 56.0,
                            "color": "red", "icon": "👑"
                        },
                        "nPage": {
                            "id": "nPage", "num": 2,
                            "text": "Герой встречает 🐉 в главе\n---\nПродолжение",
                            "x": 300.0, "y": 20.0, "w": 252.0, "h": 84.0,
                            "type": "page", "pageTitle": "Заметка героя 🌙",
                            "pageTheme": "sepia", "pageFontSize": 20, "pageAlign": "justify",
                            "termMarks": [
                                { "term": "герой", "targetBookId": "bТест01", "targetPath": [], "targetNodeId": "n1" },
                                { "term": "дракон", "targetBookId": "bТест01", "targetPath": ["nPage"], "targetNodeId": "n2" }
                            ]
                        }
                    },
                    "edges": [
                        { "from": "n1", "to": "nPage", "style": { "thickness": 2.0, "dash": "chain" } }
                    ],
                    "view": { "x": 50.0, "y": 60.0, "z": 1.25 }
                }
            }
        },
        "archive": [
            {
                "id": "a0000001",
                "title": "Старый блок",
                "preview": "просмотр",
                "origin": "Роман → §9",
                "fragment": { "nodes": {}, "edges": [] }
            }
        ],
        "currentPath": [],
        "recentBlocks": [],
        "lastEdited": null
    })
}

#[test]
fn vault_cyrillic_space_path_db_backup_and_text_export() {
    let tmp = TempDir::new("vault");
    let vault_dir = tmp.path().join("Моё хранилище Rizoma с пробелами");
    vault::ensure_vault_at(&vault_dir).expect("ensure vault");
    let db_path = vault_dir.join("rizoma.db");

    db::migrate_path(&db_path).expect("migrate");
    let lib = sample_library();
    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save");

    let loaded: Value =
        serde_json::from_str(&db::load_library_json_from_path(&db_path).expect("load"))
            .expect("parse");
    assert_eq!(
        loaded["books"]["bТест01"]["name"],
        lib["books"]["bТест01"]["name"]
    );
    assert_eq!(
        loaded["books"]["bТест01"]["root"]["nodes"]["nPage"]["pageTitle"],
        "Заметка героя 🌙"
    );
    assert_eq!(
        loaded["books"]["bТест01"]["root"]["nodes"]["nPage"]["termMarks"][1]["targetNodeId"],
        "n2"
    );

    // Бэкап в папке с кириллицей и пробелами.
    let info = vault::backup_to_vault(&vault_dir, &loaded.to_string()).expect("backup");
    assert!(info.name.starts_with("rizoma-"));
    assert!(info.name.ends_with(".riz.json"));
    let backups = vault::list_backups_in(&vault_dir).expect("list backups");
    assert_eq!(backups.len(), 1);
    assert_eq!(backups[0].name, info.name);

    let backup_content = vault::read_utf8_file(Path::new(&backups[0].path)).expect("read backup");
    let restored = vault::parse_restored_library(&backup_content).expect("parse backup");
    assert_eq!(
        restored["books"]["bТест01"]["root"]["nodes"]["n1"]["text"],
        "Конфликт в сюжете\nвторая строка 😀"
    );

    // Экспорт .md и .txt с многострочным текстом, эмодзи и вложенностью.
    let exports = vault_dir.join("exports");
    let md_path = exports.join("Раздел с пробелами 🌱.md");
    let md = "# Роман 🌱\n\n## §1 Конфликт\n\nСтрока 1\nСтрока 2 😀\n\n- вложенный ↳ блок\n- метка ° возврат ↩\n";
    vault::write_utf8_file(&md_path, md).expect("write md");
    assert_eq!(vault::read_utf8_file(&md_path).expect("read md"), md);

    let txt_path = exports.join("Заметка героя.txt");
    let txt = "Заметка героя 🌙\n\nГерой встречает 🐉\n---\nПродолжение\n";
    vault::write_utf8_file(&txt_path, txt).expect("write txt");
    assert_eq!(vault::read_utf8_file(&txt_path).expect("read txt"), txt);
}

#[test]
fn backup_rotation_keeps_latest_25_in_cyrillic_vault() {
    let tmp = TempDir::new("rotate");
    let vault_dir = tmp.path().join("Хранилище с пробелами");
    vault::ensure_vault_at(&vault_dir).expect("ensure vault");
    let backups = vault_dir.join("backups");
    for i in 1..=30 {
        let name = format!("rizoma-2026-12-{:02}-120000.riz.json", i);
        vault::write_utf8_file(&backups.join(name), "{}").expect("write backup");
    }
    // Посторонний файл не должен учитываться ротацией.
    vault::write_utf8_file(&backups.join("notes.txt"), "keep").expect("write extra");

    vault::rotate_backups_at(&vault_dir).expect("rotate");
    let infos = vault::list_backups_in(&vault_dir).expect("list");
    assert_eq!(infos.len(), 25);
    assert!(infos
        .iter()
        .any(|b| b.name == "rizoma-2026-12-30-120000.riz.json"));
    assert!(!infos
        .iter()
        .any(|b| b.name == "rizoma-2026-12-05-120000.riz.json"));
    assert!(backups.join("notes.txt").exists());
}

#[test]
fn auto_backup_skips_when_latest_backup_matches_library() {
    let tmp = TempDir::new("autobackup-same");
    let vault_dir = tmp.path().join("Хранилище без изменений");
    vault::ensure_vault_at(&vault_dir).expect("ensure vault");
    let backups = vault_dir.join("backups");
    let lib = sample_library();
    let lib_json = lib.to_string();
    for i in 1..=25 {
        let name = format!("rizoma-2026-11-{:02}-120000.riz.json", i);
        let content = if i == 25 {
            lib_json.clone()
        } else {
            "{}".to_string()
        };
        vault::write_utf8_file(&backups.join(name), &content).expect("write backup");
    }
    let before: Vec<String> = vault::list_backups_in(&vault_dir)
        .expect("list")
        .into_iter()
        .map(|b| b.name)
        .collect();
    for _ in 0..30 {
        let result = vault::auto_backup_to_vault(&vault_dir, &lib_json).expect("auto backup call");
        assert!(result.is_none());
    }
    let after: Vec<String> = vault::list_backups_in(&vault_dir)
        .expect("list")
        .into_iter()
        .map(|b| b.name)
        .collect();
    assert_eq!(after, before);
    assert_eq!(after.len(), 25);
}

#[test]
fn auto_backup_detects_volatile_vs_content_changes_and_corruption() {
    let tmp = TempDir::new("autobackup-diff");
    let vault_dir = tmp.path().join("Хранилище с изменениями");
    vault::ensure_vault_at(&vault_dir).expect("ensure vault");
    let mut lib = sample_library();
    lib["books"]["bТест01"]["root"]["nodes"]["n1"]["child"] = json!({
        "nodes": {},
        "edges": [],
        "view": { "x": 0.0, "y": 0.0, "z": 1.0 }
    });
    lib["archive"][0]["fragment"]["view"] = json!({ "x": 0.0, "y": 0.0, "z": 1.0 });
    let first = vault::auto_backup_to_vault(&vault_dir, &lib.to_string()).expect("first");
    assert!(first.is_some());

    // Меняются только волатильные поля — новый файл не создаётся.
    lib["currentPath"] = json!(["nPage"]);
    lib["currentBookId"] = json!("other");
    lib["recentBlocks"] = json!([{ "nodeId": "n1" }]);
    lib["lastEdited"] = json!(123456);
    lib["books"]["bТест01"]["root"]["view"] = json!({ "x": 999.0, "y": 0.0, "z": 2.0 });
    lib["books"]["bТест01"]["root"]["nodes"]["n1"]["child"]["view"] =
        json!({ "x": 1.0, "y": 2.0, "z": 3.0 });
    lib["archive"][0]["fragment"]["view"] = json!({ "x": 4.0, "y": 5.0, "z": 6.0 });
    assert!(vault::auto_backup_to_vault(&vault_dir, &lib.to_string())
        .expect("volatile")
        .is_none());

    // Изменился текст — файл создаётся.
    lib["books"]["bТест01"]["root"]["nodes"]["n1"]["text"] = json!("Новый текст");
    assert!(vault::auto_backup_to_vault(&vault_dir, &lib.to_string())
        .expect("changed")
        .is_some());

    // Повреждён новейший бэкап — создаётся заново.
    let newest = vault::list_backups_in(&vault_dir).expect("list").remove(0);
    vault::write_utf8_file(Path::new(&newest.path), "{ broken").expect("corrupt");
    assert!(vault::auto_backup_to_vault(&vault_dir, &lib.to_string())
        .expect("corrupt")
        .is_some());
    let latest = vault::list_backups_in(&vault_dir).expect("list").remove(0);
    let parsed: Value =
        serde_json::from_str(&vault::read_utf8_file(Path::new(&latest.path)).expect("read"))
            .expect("parse");
    assert_eq!(
        parsed["books"]["bТест01"]["root"]["nodes"]["n1"]["text"],
        "Новый текст"
    );
}

#[test]
fn full_riz_export_payload_roundtrips_with_nested_marks_and_emoji() {
    let tmp = TempDir::new("riz");
    let lib = sample_library();
    let payload = vault::build_full_export_payload(&lib);
    assert_eq!(payload["format"], "rizoma-full-library");
    assert_eq!(
        payload["library"]["books"]["bТест01"]["name"],
        "Роман с пробелами и эмодзи 🌱"
    );

    let file = tmp.path().join("Библиотека ризома 🌱.riz");
    vault::write_utf8_file(
        &file,
        &serde_json::to_string_pretty(&payload).expect("serialize"),
    )
    .expect("write riz");
    let content = vault::read_utf8_file(&file).expect("read riz");
    let restored = vault::parse_restored_library(&content).expect("restore riz");
    assert!(restored.get("format").is_none());
    assert_eq!(
        restored["books"]["bТест01"]["root"]["nodes"]["nPage"]["termMarks"][0]["term"],
        "герой"
    );
    assert_eq!(
        restored["books"]["bТест01"]["root"]["edges"][0]["style"]["dash"],
        "chain"
    );

    // Полный импорт `.riz`: распознаёт обёртку, заменяет библиотеку и нормализует поля.
    let imported = vault::parse_full_library(payload).expect("import full riz");
    assert_eq!(imported["version"], 194);
    assert_eq!(imported["currentBookId"], "bТест01");
    assert_eq!(
        imported["books"]["bТест01"]["root"]["nodes"]["nPage"]["pageTitle"],
        "Заметка героя 🌙"
    );
    assert!(imported["archive"].is_array());
    assert!(vault::parse_full_library(json!({ "format": "rizoma-full-library" })).is_err());
}

#[test]
fn legacy_import_normalizes_invalid_books_and_keeps_marks_emoji() {
    let mut lib = json!({
        "version": 194,
        "currentBookId": "bExisting",
        "books": {
            "bExisting": {
                "id": "bExisting",
                "name": "Существующий",
                "root": { "nodes": {}, "edges": [] },
                "nextNum": 1,
                "status": "progress",
                "pinnedEmojis": []
            }
        },
        "archive": [],
        "currentPath": [],
        "recentBlocks": [],
        "lastEdited": null
    });

    // Legacy-раздел с русским названием, эмодзи, вложенностью и меткой.
    let legacy_book = json!({
        "format": "plot-blueprint-book",
        "version": 194,
        "name": "Импорт «Сюжет» 🌙",
        "status": "неизвестный",
        "root": {
            "nodes": {
                "nA": {
                    "id": "nA", "num": 1, "text": "Строка 1\nСтрока 2 😀",
                    "x": 0.0, "y": 0.0, "w": 252.0, "h": 84.0, "type": "page",
                    "termMarks": [
                        { "term": "цель", "targetBookId": "bExisting", "targetPath": [], "targetNodeId": "nB" }
                    ],
                    "child": {
                        "nodes": {
                            "nB": { "id": "nB", "num": 2, "text": "Вложенный ↳", "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0 }
                        },
                        "edges": []
                    }
                }
            },
            "edges": []
        }
    });
    let summary = vault::import_legacy_into(&mut lib, legacy_book).expect("import legacy book");
    assert_eq!(summary, "Раздел импортирован");
    let books = lib["books"].as_object().expect("books");
    assert_eq!(books.len(), 2);
    let imported = books
        .values()
        .find(|b| b.get("name").and_then(Value::as_str) == Some("Импорт «Сюжет» 🌙"))
        .expect("imported book");
    assert_eq!(imported["status"], "progress");
    assert_eq!(
        imported["root"]["nodes"]["nA"]["termMarks"][0]["term"],
        "цель"
    );
    assert_eq!(
        imported["root"]["nodes"]["nA"]["child"]["nodes"]["nB"]["text"],
        "Вложенный ↳"
    );

    // Набор книг с коллизией id и неполными полями нормализуется без падения.
    let books_payload = json!({
        "books": {
            "bExisting": {
                "name": "Коллизия",
                "status": "bad",
                "root": { "nodes": { "nx": { "id": "nx", "num": 1, "text": "x" } } }
            }
        },
        "archive": [
            { "id": "arch1", "title": "A", "preview": "", "origin": "", "fragment": { "nodes": {}, "edges": [] } }
        ]
    });
    vault::import_legacy_into(&mut lib, books_payload).expect("import books");
    assert_eq!(lib["books"].as_object().unwrap().len(), 3);
    assert_eq!(lib["archive"].as_array().unwrap().len(), 1);

    // Голый граф {nodes, edges}.
    vault::import_legacy_into(
        &mut lib,
        json!({
            "nodes": { "g1": { "id": "g1", "num": 1, "text": "граф" } },
            "edges": []
        }),
    )
    .expect("import graph");
    assert_eq!(lib["books"].as_object().unwrap().len(), 4);
}

#[test]
fn nested_child_nodes_roundtrip_and_resave_updates_fts() {
    let tmp = TempDir::new("nested");
    let db_path = tmp.path().join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate");

    let mut lib = json!({
        "version": 194,
        "currentBookId": "b1",
        "books": {
            "b1": {
                "id": "b1", "name": "Матрёшка", "status": "progress", "nextNum": 3,
                "pinnedEmojis": [],
                "root": {
                    "nodes": {
                        "parent": {
                            "id": "parent", "num": 1, "text": "Внешний уровень",
                            "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0,
                            "child": {
                                "nodes": {
                                    "child": {
                                        "id": "child", "num": 2, "text": "Глубокий ↳ термин",
                                        "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0
                                    }
                                },
                                "edges": []
                            }
                        }
                    },
                    "edges": []
                }
            }
        },
        "archive": [], "currentPath": [], "recentBlocks": [], "lastEdited": null
    });
    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save 1");
    let found = db::search_nodes_in_path(&db_path, "глубокий").expect("search child");
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["nodeId"], "child");

    // Повторное сохранение с изменённым текстом дочернего узла: старый токен
    // исчезает из FTS, новый находится (проверяет DELETE + триггеры FTS).
    lib["books"]["b1"]["root"]["nodes"]["parent"]["child"]["nodes"]["child"]["text"] =
        json!("Обновлённый дочерний текст");
    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save 2");
    assert!(db::search_nodes_in_path(&db_path, "глубокий")
        .unwrap()
        .is_empty());
    let updated = db::search_nodes_in_path(&db_path, "обновлённый").expect("search updated");
    assert_eq!(updated.len(), 1);
    assert_eq!(updated[0]["nodeId"], "child");
}

#[test]
fn fts5_search_russian_prefix_special_numbers_and_emoji() {
    let tmp = TempDir::new("fts");
    let db_path = tmp.path().join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate");
    let lib = json!({
        "version": 194,
        "currentBookId": "b1",
        "books": {
            "b1": {
                "id": "b1", "name": "Поиск", "status": "progress", "nextNum": 6,
                "pinnedEmojis": [],
                "root": {
                    "nodes": {
                        "n1": {
                            "id": "n1", "num": 1,
                            "text": "Конфликт в сюжете\nвторая строка",
                            "x": 0.0, "y": 0.0, "w": 240.0, "h": 56.0
                        },
                        "n2": {
                            "id": "n2", "num": 2,
                            "text": "OR AND NOT NEAR C++ foo-bar",
                            "pageTitle": "Заголовок 😀",
                            "x": 0.0, "y": 100.0, "w": 252.0, "h": 84.0, "type": "page"
                        },
                        "n3": {
                            "id": "n3", "num": 42,
                            "text": "Ответ равен 142 и содержит #42",
                            "x": 0.0, "y": 200.0, "w": 240.0, "h": 56.0
                        },
                        "n4": {
                            "id": "n4", "num": 4,
                            "text": "Эмодзи фильтр 😀 внутри",
                            "x": 0.0, "y": 300.0, "w": 240.0, "h": 56.0,
                            "icon": "😀"
                        }
                    },
                    "edges": []
                }
            }
        },
        "archive": [], "currentPath": [], "recentBlocks": [], "lastEdited": null
    });
    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save");

    let ids = |query: &str| -> Vec<String> {
        db::search_nodes_in_path(&db_path, query)
            .expect("search")
            .into_iter()
            .map(|v| v["nodeId"].as_str().unwrap_or("").to_string())
            .collect()
    };

    // Русский префикс и регистр.
    assert_eq!(ids("конфл"), vec!["n1"]);
    assert_eq!(ids("КОНФЛИКТ"), vec!["n1"]);
    // FTS-операторы и спецсимволы не ломают запрос.
    assert_eq!(ids("OR"), vec!["n2"]);
    assert_eq!(ids("C++"), vec!["n2"]);
    assert_eq!(ids("foo-bar"), vec!["n2"]);
    // Поиск по pageTitle.
    assert_eq!(ids("заголовок"), vec!["n2"]);
    // Точный номер: только num=42, а не текст с «#42».
    assert_eq!(ids("#42"), vec!["n3"]);
    // Голый номер: номер ИЛИ подстрока в тексте (142).
    assert_eq!(ids("42"), vec!["n3"]);
    // Эмодзи-запрос без буквенных токенов (LIKE-fallback).
    assert!(ids("😀").contains(&"n4".to_string()));
}

#[test]
fn rapid_save_stress_preserves_last_snapshot() {
    let tmp = TempDir::new("stress");
    let db_path = tmp.path().join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate");

    let mut lib = sample_library();
    for i in 0..40 {
        lib["books"]["bТест01"]["root"]["nodes"]["n1"]["text"] =
            json!(format!("быстрое сохранение {i}"));
        db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save");
    }
    let loaded: Value =
        serde_json::from_str(&db::load_library_json_from_path(&db_path).expect("load"))
            .expect("parse");
    assert_eq!(
        loaded["books"]["bТест01"]["root"]["nodes"]["n1"]["text"],
        "быстрое сохранение 39"
    );
    assert_eq!(
        db::search_nodes_in_path(&db_path, "быстрое").unwrap().len(),
        1
    );
    assert_eq!(
        db::search_nodes_in_path(&db_path, "сохранение")
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn concurrent_saves_are_serialized_without_database_locked() {
    let tmp = TempDir::new("concurrent");
    let db_path = tmp.path().join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate");

    let mut handles = Vec::new();
    for i in 0..8 {
        let path = db_path.clone();
        handles.push(std::thread::spawn(move || {
            let mut lib = sample_library();
            lib["books"]["bТест01"]["root"]["nodes"]["n1"]["text"] = json!(format!("поток {i}"));
            for _ in 0..5 {
                db::apply_library_json_to_path(&path, &lib.to_string()).expect("concurrent save");
            }
        }));
    }
    for h in handles {
        h.join().expect("thread join");
    }
    let loaded: Value =
        serde_json::from_str(&db::load_library_json_from_path(&db_path).expect("load"))
            .expect("parse");
    assert!(loaded.get("books").is_some());
    // Индекс FTS консистентен после конкурентных записей.
    let found = db::search_nodes_in_path(&db_path, "поток").expect("search");
    assert_eq!(found.len(), 1);
}

struct StressSpec {
    id: String,
    num: i64,
    parent: Option<usize>,
    text: String,
    icon: &'static str,
}

fn build_stress_text(index: usize, level: usize) -> String {
    if index == 5 {
        return "Метка эмодзи 😀 для проверки LIKE-фолбэка".to_string();
    }
    if index == 9 {
        return "Архитектура системы и её модули".to_string();
    }
    if index == 20 {
        return "Описание архитектуры узла и его связей".to_string();
    }
    let ru = (index & 1) == 0;
    match index % 3 {
        0 => {
            if ru {
                format!("Краткая заметка {index} о сцене")
            } else {
                format!("Quick scene note {index}")
            }
        }
        1 => {
            if ru {
                format!(
                    "Герой пересекает границу знакомого мира и встречает сопротивление на уровне {level}. Автор фиксирует детали места действия, чтобы читатель ощущал напряжение."
                )
            } else {
                format!(
                    "The hero crosses a familiar border and meets resistance at level {level}. The author records details of the setting so the reader feels growing tension."
                )
            }
        }
        _ => {
            if ru {
                format!(
                    "В поздних главах ритм повествования замедляется, и каждое решение героя получает вес. Туман над рекой скрывает очертания мельницы, а звон колокола напоминает о давнем обещании. Длинные абзацы с пунктуацией — тире, запятые, скобки и многоточия — создают атмосферу ожидания. Узел {index} уровня {level}."
                )
            } else {
                format!(
                    "In the later chapters the pace slows down and every decision shapes the story. Fog over the river hides the old mill while a distant bell rings. Long paragraphs with punctuation — dashes, commas, brackets and ellipses... — create an atmosphere of waiting. Node {index} level {level}."
                )
            }
        }
    }
}

fn stress_path_of(specs: &[StressSpec], mut idx: usize) -> Vec<String> {
    let mut out = Vec::new();
    while let Some(parent) = specs[idx].parent {
        out.push(specs[parent].id.clone());
        idx = parent;
    }
    out.reverse();
    out
}

fn build_stress_graph(
    specs: &[StressSpec],
    children: &[Vec<usize>],
    marks: &[Vec<Value>],
    ids: &[usize],
) -> Value {
    let mut nodes = serde_json::Map::new();
    for &idx in ids {
        let s = &specs[idx];
        let mut node = json!({
            "id": s.id.clone(),
            "num": s.num,
            "text": s.text.clone(),
            "x": 60.0,
            "y": 60.0,
            "w": 240.0,
            "h": 56.0,
            "icon": s.icon,
        });
        if !marks[idx].is_empty() {
            node["termMarks"] = Value::Array(marks[idx].clone());
        }
        if !children[idx].is_empty() {
            node["child"] = build_stress_graph(specs, children, marks, &children[idx]);
        }
        nodes.insert(s.id.clone(), node);
    }
    json!({ "nodes": nodes, "edges": [] })
}

fn build_stress_library(total: usize) -> Value {
    let counts = [300usize, 500, 400, 200, 100];
    assert_eq!(counts.iter().sum::<usize>(), total);
    let emojis = ["👑", "🌿", "🎯", "💡", "📝", "🔍", "⚡", "🌙"];
    let mut specs: Vec<StressSpec> = Vec::with_capacity(total);
    let mut level_ranges: Vec<(usize, usize)> = Vec::new();
    let mut global = 0usize;

    for (level, &count) in counts.iter().enumerate() {
        let start = global;
        for i in 0..count {
            let idx = global;
            global += 1;
            let parent = if level == 0 {
                None
            } else {
                let (prev_start, prev_count) = level_ranges[level - 1];
                Some(prev_start + (i % prev_count.max(1)))
            };
            specs.push(StressSpec {
                id: format!("n{}", idx + 1),
                num: (idx + 1) as i64,
                parent,
                text: build_stress_text(idx, level),
                icon: emojis[idx % emojis.len()],
            });
        }
        level_ranges.push((start, count));
    }

    let mut marks: Vec<Vec<Value>> = vec![Vec::new(); total];
    for k in 1..=50usize {
        let source_idx = (((k as f64 - 0.5) * total as f64) / 50.0).floor() as usize;
        let source_idx = source_idx.min(total - 1);
        specs[source_idx].text.push_str(&format!(" °Термин_{k}"));

        let mut target_idx = (k * 29 + 7) % total;
        if target_idx == source_idx && total > 1 {
            target_idx = (target_idx + 1) % total;
        }
        let target_path = stress_path_of(&specs, target_idx);
        marks[source_idx].push(json!({
            "term": format!("Термин_{k}"),
            "targetBookId": "bstress01",
            "targetPath": target_path,
            "targetNodeId": specs[target_idx].id.clone(),
        }));
    }

    let mut children: Vec<Vec<usize>> = vec![Vec::new(); total];
    let mut root_ids: Vec<usize> = Vec::new();
    for (i, spec) in specs.iter().enumerate() {
        match spec.parent {
            Some(p) => children[p].push(i),
            None => root_ids.push(i),
        }
    }

    let book_root = build_stress_graph(&specs, &children, &marks, &root_ids);
    let mut books = serde_json::Map::new();
    books.insert(
        "bstress01".to_string(),
        json!({
            "id": "bstress01",
            "name": "Синтетика 1500",
            "status": "progress",
            "nextNum": (total + 1) as i64,
            "pinnedEmojis": [],
            "root": book_root,
        }),
    );

    json!({
        "version": 194,
        "currentBookId": "bstress01",
        "books": books,
        "archive": [],
        "currentPath": [],
        "recentBlocks": [],
        "lastEdited": null,
    })
}

fn stress_json_stats(
    graph: &Value,
    depth: usize,
    nodes: &mut usize,
    marks: &mut usize,
    max_depth: &mut usize,
) {
    if let Some(map) = graph.get("nodes").and_then(Value::as_object) {
        for node in map.values() {
            *nodes += 1;
            *max_depth = (*max_depth).max(depth);
            if let Some(arr) = node.get("termMarks").and_then(Value::as_array) {
                *marks += arr.len();
            }
            if let Some(child) = node.get("child") {
                stress_json_stats(child, depth + 1, nodes, marks, max_depth);
            }
        }
    }
}

#[test]
fn stress_search_1500_nodes() {
    let tmp = TempDir::new("stress1500");
    let db_path = tmp.path().join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate");

    let lib = build_stress_library(1500);
    let mut node_count = 0usize;
    let mut mark_count = 0usize;
    let mut max_depth = 0usize;
    stress_json_stats(
        &lib["books"]["bstress01"]["root"],
        0,
        &mut node_count,
        &mut mark_count,
        &mut max_depth,
    );
    assert_eq!(node_count, 1500);
    assert_eq!(mark_count, 50);
    assert_eq!(max_depth, 4);

    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save 1500");

    let search = |query: &str| -> (Vec<String>, u128) {
        let start = Instant::now();
        let rows = db::search_nodes_in_path(&db_path, query).expect("search");
        let elapsed = start.elapsed().as_millis();
        let ids = rows
            .into_iter()
            .filter_map(|v| v["nodeId"].as_str().map(str::to_string))
            .collect();
        (ids, elapsed)
    };

    let (exact, ms) = search("#750");
    assert!(ms < 50, "#750 занял {ms} мс");
    assert_eq!(exact, vec!["n750".to_string()]);

    let (bare, ms) = search("750");
    assert!(ms < 50, "750 занял {ms} мс");
    assert!(bare.contains(&"n750".to_string()));

    // FTS5 и регистронезависимость по кириллице.
    let (word, ms) = search("архитектура");
    assert!(ms < 50, "«архитектура» занял {ms} мс");
    assert!(word.contains(&"n10".to_string()));

    let (upper, ms) = search("АРХИТЕКТУРА");
    assert!(ms < 50, "«АРХИТЕКТУРА» занял {ms} мс");
    assert!(upper.contains(&"n10".to_string()));

    let (phrase, ms) = search("описание архитектуры узла");
    assert!(ms < 50, "фраза заняла {ms} мс");
    assert!(phrase.contains(&"n21".to_string()));

    let (term, ms) = search("Термин_25");
    assert!(ms < 50, "«Термин_25» занял {ms} мс");
    assert!(term.contains(&"n736".to_string()));

    // Эмодзи-запрос без буквенно-цифровых токенов идёт через LIKE-фолбэк.
    let (emoji, ms) = search("😀");
    assert!(ms < 50, "эмодзи-запрос занял {ms} мс");
    assert!(emoji.contains(&"n6".to_string()));
}

#[cfg(windows)]
#[test]
fn long_cyrillic_windows_path_supports_db_and_files() {
    let tmp = TempDir::new("longpath");
    let mut dir = tmp.path().join("Длинный путь с пробелами");
    for i in 0..12 {
        dir = dir.join(format!("сегмент {} с пробелами и кириллицей", i));
    }
    assert!(
        dir.to_string_lossy().chars().count() > 260,
        "path should exceed MAX_PATH"
    );
    vault::ensure_vault_at(&dir).expect("ensure long vault");
    let db_path = dir.join("rizoma.db");
    db::migrate_path(&db_path).expect("migrate long path");
    let lib = sample_library();
    db::apply_library_json_to_path(&db_path, &lib.to_string()).expect("save long path");
    let loaded = db::load_library_json_from_path(&db_path).expect("load long path");
    assert!(loaded.contains("Конфликт"));

    let file = dir.join("exports").join("Длинное имя заметки 🌱.md");
    vault::write_utf8_file(&file, "# Заголовок\n\nТекст 😀\n").expect("write long file");
    assert_eq!(
        vault::read_utf8_file(&file).expect("read long file"),
        "# Заголовок\n\nТекст 😀\n"
    );
    let info = vault::backup_to_vault(&dir, &loaded).expect("backup long path");
    assert!(info.name.ends_with(".riz.json"));
}
