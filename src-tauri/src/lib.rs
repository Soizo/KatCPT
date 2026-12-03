//! Thin byte-moving for the web layer: the user's store lives in the app data
//! dir — `user-data.yaml` for the profiles, one folder per agent
//! (`agents/<id>/agent.yaml`, `system.txt`, `sessions/<id>/…`) — and secrets
//! live in the OS keychain. Parsing and validation stay in TypeScript
//! (src/app/user-data.ts); these commands only move bytes. The exceptions are
//! OS integration the webview cannot do: keychain items and the managed
//! OpenCode child process, whose lifecycle ends with the app.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

const DATA_FILE: &str = "user-data.yaml";
const AGENTS_DIR: &str = "agents";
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
/// components so a crafted id cannot escape the data directory.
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

fn read_optional(path: &Path) -> Result<Option<String>, String> {
  match fs::read_to_string(path) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

fn agents_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(data_dir(app)?.join(AGENTS_DIR))
}

fn agent_path(app: &tauri::AppHandle, agent: &str) -> Result<PathBuf, String> {
  safe_name(agent)?;
  Ok(agents_dir(app)?.join(agent))
}

fn session_dir(
  app: &tauri::AppHandle,
  agent: &str,
  session: &str,
) -> Result<PathBuf, String> {
  safe_name(session)?;
  Ok(agent_path(app, agent)?.join(SESSIONS_DIR).join(session))
}

fn session_path(
  app: &tauri::AppHandle,
  agent: &str,
  session: &str,
  name: &str,
) -> Result<PathBuf, String> {
  safe_name(name)?;
  Ok(session_dir(app, agent, session)?.join(name))
}

#[tauri::command]
fn load_user_data(app: tauri::AppHandle) -> Result<Option<String>, String> {
  read_optional(&data_path(&app)?)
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
  Ok(data_dir(&app)?.to_string_lossy().into_owned())
}

/// Reveal the store's folder: the YAML and the agent folders live side by
/// side, so the folder is what the user opens to hand-edit either.
#[tauri::command]
fn reveal_user_data(app: tauri::AppHandle) -> Result<(), String> {
  tauri_plugin_opener::reveal_item_in_dir(data_dir(&app)?).map_err(|e| e.to_string())
}

/// Open an external link in the system browser; the webview CSP blocks it.
#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
  // Only http(s): a custom command bypasses the plugin's own scope guard.
  if !(url.starts_with("https://") || url.starts_with("http://")) {
    return Err("unsupported url scheme".to_string());
  }
  app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Write an export copy to a path the user picked through the save dialog.
#[tauri::command]
fn write_export(path: String, contents: String) -> Result<(), String> {
  fs::write(path, contents).map_err(|e| e.to_string())
}

/// One agent folder's files: the small metadata document and the persona.
#[tauri::command]
fn load_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
) -> Result<Option<String>, String> {
  safe_name(&name)?;
  read_optional(&agent_path(&app, &agent)?.join(&name))
}

#[tauri::command]
fn save_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
  contents: String,
) -> Result<(), String> {
  safe_name(&name)?;
  atomic_write(&agent_path(&app, &agent)?.join(&name), &contents)
}

/// Delete a whole agent folder, sessions included; a missing one is gone.
#[tauri::command]
fn remove_agent(app: tauri::AppHandle, agent: String) -> Result<(), String> {
  match fs::remove_dir_all(agent_path(&app, &agent)?) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Move an agent folder when its id changes; its sessions travel with it.
#[tauri::command]
fn rename_agent(app: tauri::AppHandle, from: String, to: String) -> Result<(), String> {
  let target = agent_path(&app, &to)?;
  if target.exists() {
    return Err(format!("agent folder already exists: {to}"));
  }
  if let Some(parent) = target.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  let source = agent_path(&app, &from)?;
  match fs::rename(&source, &target) {
    Ok(()) => Ok(()),
    // No folder yet (a seeded agent the user renamed before its first save).
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Every session folder, as (agent id, session id); missing dirs mean none.
#[tauri::command]
fn list_sessions(app: tauri::AppHandle) -> Result<Vec<(String, String)>, String> {
  let agents = match fs::read_dir(agents_dir(&app)?) {
    Ok(entries) => entries,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
    Err(e) => return Err(e.to_string()),
  };
  let mut names = Vec::new();
  for entry in agents {
    let entry = entry.map_err(|e| e.to_string())?;
    if !entry.path().is_dir() {
      continue;
    }
    let agent = entry.file_name().to_string_lossy().into_owned();
    let sessions = match fs::read_dir(entry.path().join(SESSIONS_DIR)) {
      Ok(entries) => entries,
      Err(_) => continue,
    };
    for session in sessions.flatten() {
      if session.path().is_dir() {
        names.push((
          agent.clone(),
          session.file_name().to_string_lossy().into_owned(),
        ));
      }
    }
  }
  names.sort();
  Ok(names)
}

#[tauri::command]
fn load_session_file(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  name: String,
) -> Result<Option<String>, String> {
  read_optional(&session_path(&app, &agent, &session, &name)?)
}

#[tauri::command]
fn save_session_file(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  name: String,
  contents: String,
) -> Result<(), String> {
  atomic_write(&session_path(&app, &agent, &session, &name)?, &contents)
}

/// Append-only write for session transcripts; a torn tail line is skipped by
/// the reader, so a crash mid-write cannot corrupt earlier history.
#[tauri::command]
fn append_session_file(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  name: String,
  contents: String,
) -> Result<(), String> {
  use std::io::Write;
  let path = session_path(&app, &agent, &session, &name)?;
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
  agent: String,
  session: String,
  name: String,
) -> Result<(), String> {
  match fs::remove_file(session_path(&app, &agent, &session, &name)?) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Delete a whole session folder; a missing one is already gone.
#[tauri::command]
fn remove_session(app: tauri::AppHandle, agent: String, session: String) -> Result<(), String> {
  match fs::remove_dir_all(session_dir(&app, &agent, &session)?) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Total bytes of the given session folders: what a delete would take with
/// it, so the confirmation can state the loss. Folders hold flat files.
#[tauri::command]
fn sessions_size(
  app: tauri::AppHandle,
  agent: String,
  sessions: Vec<String>,
) -> Result<u64, String> {
  let mut total = 0u64;
  for session in sessions {
    let entries = match fs::read_dir(session_dir(&app, &agent, &session)?) {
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

/// The single-file era kept every session flat in one root folder; these
/// listing and read commands only serve the one-time migration into the
/// agent folders, then the root is gone.
fn legacy_sessions_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(data_dir(app)?.join(SESSIONS_DIR))
}

#[tauri::command]
fn list_legacy_sessions(app: tauri::AppHandle) -> Result<Vec<String>, String> {
  let entries = match fs::read_dir(legacy_sessions_dir(&app)?) {
    Ok(entries) => entries,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
    Err(e) => return Err(e.to_string()),
  };
  let mut names = Vec::new();
  for entry in entries.flatten() {
    if entry.path().is_dir() {
      names.push(entry.file_name().to_string_lossy().into_owned());
    }
  }
  names.sort();
  Ok(names)
}

#[tauri::command]
fn load_legacy_session_file(
  app: tauri::AppHandle,
  session: String,
  name: String,
) -> Result<Option<String>, String> {
  safe_name(&session)?;
  safe_name(&name)?;
  read_optional(&legacy_sessions_dir(&app)?.join(&session).join(&name))
}

/// Move one legacy session folder under its agent; the target wins if the
/// move already happened, and the legacy root disappears once it is empty.
#[tauri::command]
fn move_legacy_session(
  app: tauri::AppHandle,
  agent: String,
  session: String,
) -> Result<(), String> {
  safe_name(&session)?;
  let from = legacy_sessions_dir(&app)?.join(&session);
  if !from.is_dir() {
    return Ok(());
  }
  let to = session_dir(&app, &agent, &session)?;
  if to.exists() {
    return Ok(());
  }
  if let Some(parent) = to.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  fs::rename(&from, &to).map_err(|e| e.to_string())?;
  let _ = fs::remove_dir(legacy_sessions_dir(&app)?);
  Ok(())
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

/// Managed OpenCode instance: search today, work-mode tools later. The child
/// lives in app state so Exit stops it even if the webview never asks.
struct OpenCodeState(Mutex<Option<(std::process::Child, u16, String)>>);

const OPENCODE_CONFIG_FILE: &str = "opencode.jsonc";
const OPENCODE_STATE_FILE: &str = "opencode-instance.json";

/// A dev watcher can kill the app without running Exit, orphaning the child;
/// the next start reaps the recorded pid so instances never accumulate.
fn reap_orphan(dir: &Path) {
  let Ok(contents) = fs::read_to_string(dir.join(OPENCODE_STATE_FILE)) else {
    return;
  };
  let Some(pid) = contents
    .split("\"pid\":")
    .nth(1)
    .and_then(|rest| rest.split(|c: char| !c.is_ascii_digit()).next())
    .and_then(|digits| digits.parse::<u32>().ok())
  else {
    return;
  };
  let alive = std::process::Command::new("kill")
    .args(["-0", &pid.to_string()])
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null())
    .status()
    .map(|s| s.success())
    .unwrap_or(false);
  if !alive {
    return;
  }
  let cmdline = std::process::Command::new("ps")
    .args(["-p", &pid.to_string(), "-o", "command="])
    .output()
    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    .unwrap_or_default();
  if cmdline.contains("opencode serve") {
    let _ = std::process::Command::new("kill")
      .arg(pid.to_string())
      .status();
  }
}

#[tauri::command]
fn save_opencode_config(app: tauri::AppHandle, contents: String) -> Result<(), String> {
  atomic_write(&data_dir(&app)?.join(OPENCODE_CONFIG_FILE), &contents)
}

/// GUI launches inherit a minimal PATH; a login shell sees the user's real one.
#[tauri::command(async)]
fn opencode_available() -> bool {
  std::process::Command::new("/bin/zsh")
    .args(["-lc", "command -v opencode"])
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null())
    .status()
    .map(|s| s.success())
    .unwrap_or(false)
}

/// Spawn `opencode serve` on a free loopback port; the password and config
/// ride as environment, never as arguments or logs.
#[tauri::command(async)]
fn opencode_start(
  app: tauri::AppHandle,
  state: tauri::State<OpenCodeState>,
  password: String,
) -> Result<(u16, String), String> {
  let mut guard = state.0.lock().map_err(|e| e.to_string())?;
  if let Some((child, port, pw)) = guard.as_mut() {
    if child.try_wait().map_err(|e| e.to_string())?.is_none() {
      return Ok((*port, pw.clone()));
    }
  }
  let port = std::net::TcpListener::bind("127.0.0.1:0")
    .map_err(|e| e.to_string())?
    .local_addr()
    .map_err(|e| e.to_string())?
    .port();
  let dir = data_dir(&app)?;
  reap_orphan(&dir);
  let log = fs::OpenOptions::new()
    .create(true)
    .append(true)
    .open(dir.join("opencode.log"))
    .map_err(|e| e.to_string())?;
  let log_err = log.try_clone().map_err(|e| e.to_string())?;
  let child = std::process::Command::new("/bin/zsh")
    .args([
      "-lc",
      "exec opencode serve --hostname 127.0.0.1 --port \"$KATCPT_OC_PORT\"",
    ])
    .env("KATCPT_OC_PORT", port.to_string())
    .env("OPENCODE_CONFIG", dir.join(OPENCODE_CONFIG_FILE))
    .env("OPENCODE_SERVER_PASSWORD", &password)
    .current_dir(&dir)
    .stdout(std::process::Stdio::from(log))
    .stderr(std::process::Stdio::from(log_err))
    .spawn()
    .map_err(|e| e.to_string())?;
  let _ = atomic_write(
    &dir.join(OPENCODE_STATE_FILE),
    &format!(
      "{{\"pid\":{},\"port\":{}}}",
      child.id(),
      port
    ),
  );
  *guard = Some((child, port, password.clone()));
  Ok((port, password))
}

fn stop_opencode(guard: &mut Option<(std::process::Child, u16, String)>) {
  if let Some((child, _, _)) = guard.as_mut() {
    let _ = child.kill();
    let _ = child.wait();
  }
  *guard = None;
}

#[tauri::command]
fn opencode_stop(state: tauri::State<OpenCodeState>) -> Result<(), String> {
  let mut guard = state.0.lock().map_err(|e| e.to_string())?;
  stop_opencode(&mut guard);
  Ok(())
}

/// Loopback HTTP/1.1 over a plain socket: the app process can inherit proxy
/// environment from the dev terminal, which would route 127.0.0.1 through a
/// proxy and stall or 502 the instance traffic. A direct socket cannot.
fn loopback_request(
  port: u16,
  password: &str,
  method: &str,
  path: &str,
  body: Option<&str>,
) -> Result<(u16, String), String> {
  use base64::Engine;
  use std::io::{Read, Write};
  let mut stream =
    std::net::TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
  let timeout = Some(std::time::Duration::from_secs(90));
  stream.set_read_timeout(timeout).map_err(|e| e.to_string())?;
  stream.set_write_timeout(timeout).map_err(|e| e.to_string())?;
  let auth = base64::engine::general_purpose::STANDARD
    .encode(format!("opencode:{password}"));
  let body = body.unwrap_or("");
  let request = format!(
    "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Basic {auth}\r\nAccept: application/json\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
    body.len()
  );
  stream
    .write_all(request.as_bytes())
    .map_err(|e| e.to_string())?;
  let mut raw = Vec::new();
  stream.read_to_end(&mut raw).map_err(|e| e.to_string())?;
  let text = String::from_utf8_lossy(&raw).into_owned();
  let (head, body) = text
    .split_once("\r\n\r\n")
    .ok_or_else(|| "malformed HTTP response".to_string())?;
  let status = head
    .lines()
    .next()
    .and_then(|line| line.split_whitespace().nth(1))
    .and_then(|code| code.parse::<u16>().ok())
    .ok_or_else(|| "malformed HTTP status".to_string())?;
  let body = if head.to_lowercase().contains("transfer-encoding: chunked") {
    let mut out = String::new();
    let mut rest = body;
    while let Some((size_line, chunk_rest)) = rest.split_once("\r\n") {
      let size = usize::from_str_radix(size_line.trim(), 16).unwrap_or(0);
      if size == 0 {
        break;
      }
      out.push_str(&chunk_rest[..size.min(chunk_rest.len())]);
      rest = &chunk_rest[size.min(chunk_rest.len())..];
      rest = rest.strip_prefix("\r\n").unwrap_or(rest);
    }
    out
  } else {
    body.to_string()
  };
  Ok((status, body))
}

#[tauri::command(async)]
fn opencode_info(port: u16, password: String) -> Result<u16, String> {
  Ok(loopback_request(port, &password, "GET", "/api/info", None)?.0)
}

/// The provider list doubles as the search-readiness signal.
#[tauri::command(async)]
fn opencode_providers(port: u16, password: String) -> Result<(u16, String), String> {
  loopback_request(port, &password, "GET", "/api/websearch/provider", None)
}

#[tauri::command(async)]
fn opencode_search(
  port: u16,
  password: String,
  query: String,
  provider_id: String,
) -> Result<(u16, String), String> {
  let body = format!(
    "{{\"query\":{},\"providerID\":{}}}",
    serde_json_escape(&query),
    serde_json_escape(&provider_id)
  );
  // Non-200 bodies reach the web layer so it can show the provider's reason.
  loopback_request(port, &password, "POST", "/api/websearch", Some(&body))
}

/// Minimal JSON string escaping for the string fields we send.
fn serde_json_escape(value: &str) -> String {
  let mut out = String::from("\"");
  for c in value.chars() {
    match c {
      '"' => out.push_str("\\\""),
      '\\' => out.push_str("\\\\"),
      '\n' => out.push_str("\\n"),
      '\r' => out.push_str("\\r"),
      '\t' => out.push_str("\\t"),
      c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
      c => out.push(c),
    }
  }
  out.push('"');
  out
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

/// macOS secrets: items live in the login keychain with an access list that
/// trusts this app, so another application cannot read them silently. An
/// ad-hoc dev build gets a new signature every time it is compiled, which the
/// system treats as a new application, so a rebuild may prompt once; the
/// session cache in the command layer bounds that to one read per run.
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
    fn SecItemUpdate(query: CFDictionaryRef, changes: CFDictionaryRef) -> i32;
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
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    let value = CFData::from_buffer(secret.as_bytes());
    unsafe {
      // Update in place so the item keeps its access list: a grant the user
      // already gave must survive a key edit, and only a missing item is new.
      let query = base_query(&service, &account);
      let mut changes = CFMutableDictionary::new();
      changes.set(
        kSecValueData as *const c_void,
        value.as_concrete_TypeRef() as *const c_void,
      );
      let status = SecItemUpdate(query.as_concrete_TypeRef(), changes.as_concrete_TypeRef());
      if status == 0 {
        return Ok(());
      }
      if status != ERR_SEC_ITEM_NOT_FOUND {
        return Err(format!("keychain update: {status}"));
      }

      // A NULL path means "this process", not "any application": the access
      // list trusts KatCPT alone. A rebuild changes the ad-hoc signature, so
      // the system may ask once for the new binary; the session cache keeps
      // that to one prompt per run.
      let mut trusted_self: SecTrustedApplicationRef = ptr::null();
      let status = SecTrustedApplicationCreateFromPath(ptr::null(), &mut trusted_self);
      if status != 0 {
        return Err(format!("keychain trust: {status}"));
      }
      let values = [trusted_self];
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
///
/// The keychain is the source of truth, but every read can ask the user to
/// allow it, and a dev rebuild looks like a new application to the system.
/// One process therefore reads each reference once and keeps the value for
/// the rest of the run; writes and removals keep that copy in step.
static SECRET_CACHE: std::sync::OnceLock<
  std::sync::Mutex<std::collections::HashMap<String, String>>,
> = std::sync::OnceLock::new();

fn secret_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
  SECRET_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn read_secret(reference: &str) -> Result<Option<String>, String> {
  // One lock covers the cache and the read: two commands asking for the same
  // key cannot both miss and prompt the user.
  let mut cache = secret_cache().lock().map_err(|e| e.to_string())?;
  if let Some(cached) = cache.get(reference) {
    return Ok(Some(cached.clone()));
  }
  let value = secrets::get(reference)?;
  if let Some(secret) = &value {
    cache.insert(reference.to_string(), secret.clone());
  }
  Ok(value)
}

#[tauri::command(async)]
fn set_secret(reference: String, secret: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::set(&reference, &secret)?;
  secret_cache()
    .lock()
    .map_err(|e| e.to_string())?
    .insert(reference, secret);
  Ok(())
}

/// The preferences key field is write-only: it asks whether a key is stored,
/// never what the key is.
#[tauri::command(async)]
fn has_secret(reference: String) -> Result<bool, String> {
  safe_name(&reference)?;
  read_secret(&reference).map(|value| value.is_some())
}

/// The runtime resolves a reference to the key itself for one request.
#[tauri::command(async)]
fn get_secret(reference: String) -> Result<Option<String>, String> {
  safe_name(&reference)?;
  read_secret(&reference)
}

#[tauri::command(async)]
fn remove_secret(reference: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::delete(&reference)?;
  secret_cache()
    .lock()
    .map_err(|e| e.to_string())?
    .remove(&reference);
  Ok(())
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
      let window = app
        .get_webview_window("main")
        .or_else(|| app.get_webview_window("preferences"));
      if let Some(window) = window {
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
      // `main` starts hidden so its blank first web frame never shows. Keep
      // the native background on the OS theme, and reveal the window anyway
      // if the frontend never runs (it normally reveals after React commits).
      if let Some(window) = app.get_webview_window("main") {
        let background = if matches!(window.theme(), Ok(tauri::Theme::Dark)) {
          tauri::window::Color(10, 10, 10, 255)
        } else {
          tauri::window::Color(255, 255, 255, 255)
        };
        let _ = window.set_background_color(Some(background));

        let fallback = window.clone();
        std::thread::spawn(move || {
          std::thread::sleep(std::time::Duration::from_secs(3));
          if matches!(fallback.is_visible(), Ok(false)) {
            let _ = fallback.show();
          }
        });
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      load_user_data,
      save_user_data,
      user_data_path,
      reveal_user_data,
      open_url,
      write_export,
      load_agent_file,
      save_agent_file,
      remove_agent,
      rename_agent,
      list_sessions,
      load_session_file,
      save_session_file,
      append_session_file,
      remove_session_file,
      remove_session,
      sessions_size,
      list_legacy_sessions,
      load_legacy_session_file,
      move_legacy_session,
      load_pending_deletions,
      save_pending_deletions,
      remove_pending_deletions,
      load_model_catalog,
      save_model_catalog,
      save_opencode_config,
      opencode_available,
      opencode_start,
      opencode_stop,
      opencode_info,
      opencode_providers,
      opencode_search,
      set_secret,
      has_secret,
      get_secret,
      remove_secret
    ])
    .manage(OpenCodeState(Mutex::new(None)))
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        let state = app.state::<OpenCodeState>();
        if let Ok(mut guard) = state.0.lock() {
          stop_opencode(&mut guard);
        }
      }
    });
}
