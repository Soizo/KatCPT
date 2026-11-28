//! Thin byte-moving for the web layer: the user's store lives in YAML under
//! the app data dir — one main file plus one folder per session — and secrets
//! live in the OS keychain. Parsing and validation stay in TypeScript
//! (src/app/user-data.ts); these commands only move bytes.

use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

const DATA_FILE: &str = "user-data.yaml";
const SESSIONS_DIR: &str = "sessions";
const PENDING_FILE: &str = "pending-deletions.json";
const CATALOG_FILE: &str = "model-catalog.json";

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  app.path().app_data_dir().map_err(|e| e.to_string())
}

fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(data_dir(app)?.join(DATA_FILE))
}

/// Replace a file atomically: write a sibling temp file, then rename over
/// the target, so a crash mid-write can never tear the stored document.
fn atomic_write(path: &Path, contents: &str) -> Result<(), String> {
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  let name = path
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or("invalid file name")?;
  let tmp = path.with_file_name(format!("{name}.tmp"));
  fs::write(&tmp, contents).map_err(|e| e.to_string())?;
  fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Folder and file names arrive from the web layer; keep them single path
/// components so a crafted id cannot escape the sessions directory.
fn safe_name(value: &str) -> Result<(), String> {
  if value.is_empty()
    || value.len() > 128
    || value == "."
    || value == ".."
    || !value
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
  {
    return Err(format!("invalid path component: {value}"));
  }
  Ok(())
}

fn session_path(
  app: &tauri::AppHandle,
  session: &str,
  name: &str,
) -> Result<PathBuf, String> {
  safe_name(session)?;
  safe_name(name)?;
  Ok(data_dir(app)?.join(SESSIONS_DIR).join(session).join(name))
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
  // Keep the previous version recoverable, even when the live file was
  // hand-broken and the app is about to write a valid document over it.
  if path.exists() {
    let _ = fs::copy(&path, path.with_file_name("user-data.yaml.bak"));
  }
  atomic_write(&path, &contents)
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

/// Session folder names; a missing sessions dir means no sessions yet.
#[tauri::command]
fn list_sessions(app: tauri::AppHandle) -> Result<Vec<String>, String> {
  let dir = data_dir(&app)?.join(SESSIONS_DIR);
  let entries = match fs::read_dir(&dir) {
    Ok(entries) => entries,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
    Err(e) => return Err(e.to_string()),
  };
  let mut names = Vec::new();
  for entry in entries {
    let entry = entry.map_err(|e| e.to_string())?;
    if entry.path().is_dir() {
      names.push(entry.file_name().to_string_lossy().into_owned());
    }
  }
  names.sort();
  Ok(names)
}

#[tauri::command]
fn load_session_file(
  app: tauri::AppHandle,
  session: String,
  name: String,
) -> Result<Option<String>, String> {
  let path = session_path(&app, &session, &name)?;
  match fs::read_to_string(&path) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn save_session_file(
  app: tauri::AppHandle,
  session: String,
  name: String,
  contents: String,
) -> Result<(), String> {
  let path = session_path(&app, &session, &name)?;
  atomic_write(&path, &contents)
}

/// Append-only write for session transcripts; a torn tail line is skipped by
/// the reader, so a crash mid-write cannot corrupt earlier history.
#[tauri::command]
fn append_session_file(
  app: tauri::AppHandle,
  session: String,
  name: String,
  contents: String,
) -> Result<(), String> {
  use std::io::Write;
  let path = session_path(&app, &session, &name)?;
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  let mut file = fs::OpenOptions::new()
    .create(true)
    .append(true)
    .open(&path)
    .map_err(|e| e.to_string())?;
  file.write_all(contents.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_session_file(
  app: tauri::AppHandle,
  session: String,
  name: String,
) -> Result<(), String> {
  let path = session_path(&app, &session, &name)?;
  match fs::remove_file(&path) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Delete a whole session folder; a missing one is already gone.
#[tauri::command]
fn remove_session(app: tauri::AppHandle, session: String) -> Result<(), String> {
  safe_name(&session)?;
  let dir = data_dir(&app)?.join(SESSIONS_DIR).join(session);
  match fs::remove_dir_all(&dir) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Total bytes of the given session folders: what a delete would take with
/// it, so the confirmation can state the loss. Folders hold flat files.
#[tauri::command]
fn sessions_size(app: tauri::AppHandle, sessions: Vec<String>) -> Result<u64, String> {
  let mut total = 0u64;
  for session in sessions {
    safe_name(&session)?;
    let dir = data_dir(&app)?.join(SESSIONS_DIR).join(session);
    let entries = match fs::read_dir(&dir) {
      Ok(entries) => entries,
      Err(_) => continue,
    };
    for entry in entries.flatten() {
      if let Ok(meta) = entry.metadata() {
        if meta.is_file() {
          total += meta.len();
        }
      }
    }
  }
  Ok(total)
}

/// Crash-recovery bookkeeping for interrupted deletes: app state, not user
/// document state, kept beside (not inside) the sessions directory so it
/// survives restarts without appearing in the session index.
#[tauri::command]
fn load_pending_deletions(app: tauri::AppHandle) -> Result<Option<String>, String> {
  match fs::read_to_string(data_dir(&app)?.join(PENDING_FILE)) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn save_pending_deletions(
  app: tauri::AppHandle,
  contents: String,
) -> Result<(), String> {
  atomic_write(&data_dir(&app)?.join(PENDING_FILE), &contents)
}

#[tauri::command]
fn remove_pending_deletions(app: tauri::AppHandle) -> Result<(), String> {
  match fs::remove_file(data_dir(&app)?.join(PENDING_FILE)) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// The models.dev catalog cache: app state beside the sessions directory,
/// fetched by the web layer, never part of the user document.
#[tauri::command]
fn load_model_catalog(app: tauri::AppHandle) -> Result<Option<String>, String> {
  match fs::read_to_string(data_dir(&app)?.join(CATALOG_FILE)) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn save_model_catalog(app: tauri::AppHandle, contents: String) -> Result<(), String> {
  atomic_write(&data_dir(&app)?.join(CATALOG_FILE), &contents)
}

/// macOS secrets: items carry an any-application access list, so reads never
/// prompt for the login password. The default per-creator ACL would ask on
/// every dev rebuild (new binary identity); keys stay encrypted at rest in
/// the login keychain either way.
#[cfg(target_os = "macos")]
mod macos_keys {
  use core_foundation::base::{CFRelease, CFTypeRef, TCFType};
  use core_foundation::boolean::kCFBooleanTrue;
  use core_foundation::data::CFData;
  use core_foundation::dictionary::CFMutableDictionary;
  use core_foundation::string::{CFString, CFStringRef};
  use core_foundation_sys::array::{
    CFArrayCreate, CFArrayRef, kCFTypeArrayCallBacks,
  };
  use core_foundation_sys::base::kCFAllocatorDefault;
  use core_foundation_sys::dictionary::CFDictionaryRef;
  use security_framework_sys::item::{
    kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword,
    kSecMatchLimit, kSecReturnData, kSecValueData,
  };
  use std::os::raw::{c_char, c_void};
  use std::ptr;

  const SERVICE: &str = "katcpt";
  const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;

  type SecAccessRef = *const c_void;
  type SecTrustedApplicationRef = *const c_void;

  // Plain Security framework C API; the sys crate wraps neither the access
  // list nor kSecAttrAccess, so declare them here.
  unsafe extern "C" {
    static kSecAttrAccess: CFStringRef;
    static kSecMatchLimitOne: CFStringRef;
    fn SecTrustedApplicationCreateFromPath(
      path: *const c_char,
      app: *mut SecTrustedApplicationRef,
    ) -> i32;
    fn SecAccessCreate(
      descriptor: CFStringRef,
      trustedlist: CFArrayRef,
      access: *mut SecAccessRef,
    ) -> i32;
    fn SecItemAdd(attributes: CFDictionaryRef, result: *mut CFTypeRef) -> i32;
    fn SecItemCopyMatching(
      query: CFDictionaryRef,
      result: *mut CFTypeRef,
    ) -> i32;
    fn SecItemDelete(query: CFDictionaryRef) -> i32;
  }

  fn base_query(service: &CFString, account: &CFString) -> CFMutableDictionary {
    unsafe {
      let mut dict = CFMutableDictionary::new();
      dict.set(
        kSecClass as *const c_void,
        kSecClassGenericPassword as *const c_void,
      );
      dict.set(
        kSecAttrService as *const c_void,
        service.as_concrete_TypeRef() as *const c_void,
      );
      dict.set(
        kSecAttrAccount as *const c_void,
        account.as_concrete_TypeRef() as *const c_void,
      );
      dict
    }
  }

  pub fn set(reference: &str, secret: &str) -> Result<(), String> {
    // Replace, so the item always carries the any-app access list; older
    // per-creator items migrate on the next save.
    let _ = delete(reference);
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    let value = CFData::from_buffer(secret.as_bytes());
    unsafe {
      // A NULL path trusts any application: no password prompts on read.
      let mut any_app: SecTrustedApplicationRef = ptr::null();
      let status = SecTrustedApplicationCreateFromPath(ptr::null(), &mut any_app);
      if status != 0 {
        return Err(format!("keychain trust: {status}"));
      }
      let values = [any_app];
      let apps =
        CFArrayCreate(kCFAllocatorDefault, values.as_ptr(), 1, &kCFTypeArrayCallBacks);
      let label = CFString::from("KatCPT");
      let mut access: SecAccessRef = ptr::null();
      let status = SecAccessCreate(label.as_concrete_TypeRef(), apps, &mut access);
      CFRelease(apps as CFTypeRef);
      if status != 0 {
        return Err(format!("keychain access: {status}"));
      }
      let mut dict = base_query(&service, &account);
      dict.set(
        kSecValueData as *const c_void,
        value.as_concrete_TypeRef() as *const c_void,
      );
      dict.set(kSecAttrAccess as *const c_void, access);
      let status = SecItemAdd(dict.as_concrete_TypeRef(), ptr::null_mut());
      CFRelease(access as CFTypeRef);
      if status != 0 {
        return Err(format!("keychain add: {status}"));
      }
    }
    Ok(())
  }

  pub fn get(reference: &str) -> Result<Option<String>, String> {
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    unsafe {
      let mut dict = base_query(&service, &account);
      dict.set(kSecReturnData as *const c_void, kCFBooleanTrue as CFTypeRef);
      dict.set(
        kSecMatchLimit as *const c_void,
        kSecMatchLimitOne as *const c_void,
      );
      let mut result: CFTypeRef = ptr::null();
      let status = SecItemCopyMatching(dict.as_concrete_TypeRef(), &mut result);
      if status == ERR_SEC_ITEM_NOT_FOUND {
        return Ok(None);
      }
      if status != 0 {
        return Err(format!("keychain read: {status}"));
      }
      let data =
        CFData::wrap_under_create_rule(result as *const core_foundation_sys::data::__CFData);
      String::from_utf8(data.bytes().to_vec())
        .map(Some)
        .map_err(|e| e.to_string())
    }
  }

  pub fn has(reference: &str) -> Result<bool, String> {
    get(reference).map(|value| value.is_some())
  }

  pub fn delete(reference: &str) -> Result<(), String> {
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    unsafe {
      let dict = base_query(&service, &account);
      let status = SecItemDelete(dict.as_concrete_TypeRef());
      if status != 0 && status != ERR_SEC_ITEM_NOT_FOUND {
        return Err(format!("keychain delete: {status}"));
      }
    }
    Ok(())
  }
}

/// Other platforms keep the keyring crate's native backend.
#[cfg(not(target_os = "macos"))]
mod keyring_keys {
  const SERVICE: &str = "katcpt";

  pub fn set(reference: &str, secret: &str) -> Result<(), String> {
    keyring::Entry::new(SERVICE, reference)
      .and_then(|entry| entry.set_password(secret))
      .map_err(|e| e.to_string())
  }

  pub fn get(reference: &str) -> Result<Option<String>, String> {
    let entry =
      keyring::Entry::new(SERVICE, reference).map_err(|e| e.to_string())?;
    match entry.get_password() {
      Ok(secret) => Ok(Some(secret)),
      Err(keyring::Error::NoEntry) => Ok(None),
      Err(e) => Err(e.to_string()),
    }
  }

  pub fn has(reference: &str) -> Result<bool, String> {
    get(reference).map(|value| value.is_some())
  }

  pub fn delete(reference: &str) -> Result<(), String> {
    let entry =
      keyring::Entry::new(SERVICE, reference).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
      Ok(()) => Ok(()),
      Err(keyring::Error::NoEntry) => Ok(()),
      Err(e) => Err(e.to_string()),
    }
  }
}

#[cfg(target_os = "macos")]
use macos_keys as secrets;
#[cfg(not(target_os = "macos"))]
use keyring_keys as secrets;

/// Secrets live in the OS keychain, never in the YAML or a transcript; the
/// document holds only the reference these commands resolve.
#[tauri::command]
fn set_secret(reference: String, secret: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::set(&reference, &secret)
}

/// The preferences key field is write-only: it asks whether a key is stored,
/// never what the key is.
#[tauri::command]
fn has_secret(reference: String) -> Result<bool, String> {
  safe_name(&reference)?;
  secrets::has(&reference)
}

/// The runtime resolves a reference to the key itself for one request.
#[tauri::command]
fn get_secret(reference: String) -> Result<Option<String>, String> {
  safe_name(&reference)?;
  secrets::get(&reference)
}

#[tauri::command]
fn remove_secret(reference: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::delete(&reference)
}

/// Keychain selftest, run manually in two phases across a rebuild so the
/// reading binary has a different identity than the writing one — the exact
/// case that used to prompt for the login password:
///   KATCPT_KEYCHAIN_SELFTEST=write cargo test --lib -- --ignored
///   touch src/lib.rs
///   KATCPT_KEYCHAIN_SELFTEST=read  cargo test --lib -- --ignored
#[cfg(all(test, target_os = "macos"))]
mod keychain_selftest {
  const REF: &str = "katcpt-selftest";

  #[test]
  #[ignore]
  fn any_app_acl_survives_a_new_binary_identity() {
    match std::env::var("KATCPT_KEYCHAIN_SELFTEST").as_deref() {
      Ok("write") => {
        super::secrets::set(REF, "selftest-secret").expect("set");
        assert_eq!(
          super::secrets::get(REF).expect("get"),
          Some("selftest-secret".to_string())
        );
      }
      Ok("read") => {
        assert_eq!(
          super::secrets::get(REF).expect("get across identities"),
          Some("selftest-secret".to_string())
        );
        super::secrets::delete(REF).expect("delete");
      }
      _ => panic!("set KATCPT_KEYCHAIN_SELFTEST=write or read"),
    }
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  // A second launch focuses the running window: two instances would be two
  // writers on the same store, which can lose or resurrect threads.
  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_single_instance::init(
    |app, _args, _cwd| {
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
      }
    },
  ));
  builder
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_http::init())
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
      write_export,
      list_sessions,
      load_session_file,
      save_session_file,
      append_session_file,
      remove_session_file,
      remove_session,
      sessions_size,
      load_pending_deletions,
      save_pending_deletions,
      remove_pending_deletions,
      load_model_catalog,
      save_model_catalog,
      set_secret,
      has_secret,
      get_secret,
      remove_secret
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
