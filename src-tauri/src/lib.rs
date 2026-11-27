//! Thin file I/O for the web layer: the user's document lives in one YAML
//! file under the app data dir. Parsing and validation stay in TypeScript
//! (src/app/user-data.ts); these commands only move bytes.

use std::fs;
use std::path::PathBuf;
use tauri::Manager;

const DATA_FILE: &str = "user-data.yaml";

fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  Ok(dir.join(DATA_FILE))
}

#[tauri::command]
fn load_user_data(app: tauri::AppHandle) -> Result<Option<String>, String> {
  let path = data_path(&app)?;
  match fs::read_to_string(&path) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn save_user_data(app: tauri::AppHandle, contents: String) -> Result<(), String> {
  let path = data_path(&app)?;
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  fs::write(&path, contents).map_err(|e| e.to_string())
}

#[tauri::command]
fn user_data_path(app: tauri::AppHandle) -> Result<String, String> {
  Ok(data_path(&app)?.to_string_lossy().into_owned())
}

/// Show the data file in the platform file manager so the user can edit it.
#[tauri::command]
fn reveal_user_data(app: tauri::AppHandle) -> Result<(), String> {
  tauri_plugin_opener::reveal_item_in_dir(data_path(&app)?).map_err(|e| e.to_string())
}

/// Write an export copy to a path the user picked through the save dialog.
#[tauri::command]
fn write_export(path: String, contents: String) -> Result<(), String> {
  fs::write(path, contents).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      load_user_data,
      save_user_data,
      user_data_path,
      reveal_user_data,
      write_export
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
