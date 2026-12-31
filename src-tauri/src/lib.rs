//! Thin byte-moving for the web layer: the user's store lives in the app data
//! dir — `user-data.yaml` for the profiles, one folder per agent
//! (`agents/<id>/agent.yaml`, `system.txt`, `sessions/<id>/…`) — and secrets
//! live in an encrypted file unlocked by a keychain master key. Parsing and
//! validation stay in TypeScript (src/app/user-data.ts); these commands only
//! move bytes. The exceptions are OS integration the webview cannot do:
//! keychain items, the connector CLI runners, and the session workspace with
//! its git sandbox.

mod atomic;
mod cli_runner;
mod gh;
mod git;
mod gmail_cli;
mod mail_cli;
mod model_fetch;
mod secrets;
mod session_runs;
mod workspace;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

use crate::session_runs::{SessionRuns, release_session_runs_for_label};

const DATA_FILE: &str = "user-data.yaml";
const AGENTS_DIR: &str = "agents";
const TRASH_DIR: &str = "profile-trash";
const SESSIONS_DIR: &str = "sessions";
const PENDING_FILE: &str = "pending-deletions.json";
const CATALOG_FILE: &str = "model-catalog.json";

pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  app.path().app_data_dir().map_err(|e| e.to_string())
}

fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(data_dir(app)?.join(DATA_FILE))
}

/// The release identifier dropped its ".app" suffix (Finder treated the data
/// folder as an app bundle) and dev now carries its own identifier; release
/// moves the old shared folder once, dev starts fresh.
const LEGACY_DATA_DIR: &str = "com.katcpt.app";

fn migrate_legacy_data_dir(app: &tauri::AppHandle) {
  // A release-mode dev run still carries the dev identifier; only the real
  // release identifier adopts the old shared folder.
  if cfg!(debug_assertions) || app.config().identifier.ends_with(".dev") {
    return;
  }
  let Ok(new_dir) = data_dir(app) else { return };
  let Some(parent) = new_dir.parent() else {
    return;
  };
  if let Err(e) = move_legacy_data_dir(&parent.join(LEGACY_DATA_DIR), &new_dir) {
    // The old folder stays untouched on failure; a fresh start beats data loss.
    log::warn!("could not move the legacy data dir: {e}");
  }
}

/// Rename only when the old folder exists and the new one does not, so the
/// move is idempotent and a failure never deletes anything.
fn move_legacy_data_dir(old: &Path, new: &Path) -> Result<(), String> {
  if new.exists() || !old.is_dir() {
    return Ok(());
  }
  fs::rename(old, new).map_err(|e| e.to_string())
}

pub(crate) use atomic::{atomic_write, sync_parent_dir};

/// Folder and file names arrive from the web layer; keep them single path
/// components so a crafted id cannot escape the data directory.
pub(crate) fn safe_name(value: &str) -> Result<(), String> {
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

/// A Profile's agents root; `None` keeps the legacy `agents/` root for
/// unmigrated callers and unit tests.
fn profile_agents_root_at(
  agents_root: &Path,
  profile: &Option<String>,
) -> Result<PathBuf, String> {
  match profile.as_deref().filter(|p| !p.is_empty()) {
    Some(pid) => {
      safe_name(pid)?;
      Ok(agents_root.join(pid))
    }
    None => Ok(agents_root.to_path_buf()),
  }
}

fn agent_dir_at(
  agents_root: &Path,
  profile: &Option<String>,
  agent: &str,
) -> Result<PathBuf, String> {
  safe_name(agent)?;
  Ok(profile_agents_root_at(agents_root, profile)?.join(agent))
}

fn agent_path(
  app: &tauri::AppHandle,
  profile: &Option<String>,
  agent: &str,
) -> Result<PathBuf, String> {
  agent_dir_at(&agents_dir(app)?, profile, agent)
}

pub(crate) fn session_dir(
  app: &tauri::AppHandle,
  profile: &Option<String>,
  agent: &str,
  session: &str,
) -> Result<PathBuf, String> {
  safe_name(session)?;
  Ok(agent_path(app, profile, agent)?.join(SESSIONS_DIR).join(session))
}

fn session_path(
  app: &tauri::AppHandle,
  profile: &Option<String>,
  agent: &str,
  session: &str,
  name: &str,
) -> Result<PathBuf, String> {
  safe_name(name)?;
  Ok(session_dir(app, profile, agent, session)?.join(name))
}

/// Process-local tombstones for deleted session folders: an in-flight run in
/// another window cannot recreate a folder once its session is deleted. A
/// fresh process starts empty because old runs died with the process.
struct SessionTombstones(Mutex<HashSet<String>>);

static SESSION_IO_LOCK: Mutex<()> = Mutex::new(());
/// Serializes multi-file store write sets, folder moves and agent renames
/// across every webview in this app process. Lock order: STORE -> SESSION.
static STORE_IO_LOCK: Mutex<()> = Mutex::new(());

fn tombstone_key(profile: &Option<String>, agent: &str, session: &str) -> String {
  format!("{}\0{agent}\0{session}", profile.as_deref().unwrap_or(""))
}

fn ensure_not_tombstoned(
  tombstones: &HashSet<String>,
  profile: &Option<String>,
  agent: &str,
  session: &str,
) -> Result<(), String> {
  if tombstones.contains(&tombstone_key(profile, agent, session)) {
    Err(format!("session was deleted: {agent}/{session}"))
  } else {
    Ok(())
  }
}

fn matches_expected(current: Option<&str>, expected: &str) -> bool {
  current == Some(expected)
}

#[tauri::command]
fn load_user_data(app: tauri::AppHandle) -> Result<Option<String>, String> {
  let _guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  read_optional(&data_path(&app)?)
}

fn write_yaml_with_bak(path: &Path, contents: &str) -> Result<(), String> {
  if let Some(previous) = read_optional(path)? {
    atomic_write(
      &path.with_file_name(format!("{DATA_FILE}.bak")),
      previous.as_bytes(),
    )?;
  }
  atomic_write(path, contents.as_bytes())
}

#[tauri::command]
fn save_user_data(app: tauri::AppHandle, contents: String) -> Result<(), String> {
  let _guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  write_yaml_with_bak(&data_path(&app)?, &contents)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreFileWrite {
  profile: Option<String>,
  agent: String,
  name: String,
  /// `None` removes the file from the agent folder.
  contents: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreAgentRef {
  profile: Option<String>,
  agent: String,
}

/// Apply a store write set under caller-held STORE and SESSION locks. Checks
/// `user-data.yaml` CAS before touching any file so a stale webview write set
/// mutates nothing at all and returns `Ok(false)`.
fn apply_store_write_at(
  data_root: &Path,
  expected_yaml: Option<&str>,
  contents: &str,
  files: &[StoreFileWrite],
  remove_agents: &[StoreAgentRef],
  removed_session_keys: &mut Vec<String>,
) -> Result<bool, String> {
  let path = data_root.join(DATA_FILE);
  let agents_root = data_root.join(AGENTS_DIR);
  let current = read_optional(&path)?;
  if current.as_deref() != expected_yaml {
    return Ok(false);
  }
  // Validate every target before any write or removal happens.
  for entry in files {
    safe_name(&entry.name)?;
    agent_dir_at(&agents_root, &entry.profile, &entry.agent)?;
  }
  for entry in remove_agents {
    agent_dir_at(&agents_root, &entry.profile, &entry.agent)?;
  }

  for entry in files {
    let dir = agent_dir_at(&agents_root, &entry.profile, &entry.agent)?;
    let target = dir.join(&entry.name);
    match &entry.contents {
      Some(value) => atomic_write(&target, value.as_bytes())?,
      None => match fs::remove_file(&target) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
      },
    }
  }
  for entry in remove_agents {
    let dir = agent_dir_at(&agents_root, &entry.profile, &entry.agent)?;
    let sessions_dir = dir.join(SESSIONS_DIR);
    if let Ok(entries) = fs::read_dir(&sessions_dir) {
      for item in entries.flatten() {
        if item.path().is_dir() {
          let sid = item.file_name().to_string_lossy().into_owned();
          removed_session_keys
            .push(tombstone_key(&entry.profile, &entry.agent, &sid));
        }
      }
    }
    match fs::remove_dir_all(&dir) {
      Ok(()) => {}
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
      Err(e) => return Err(e.to_string()),
    }
    sync_parent_dir(&dir);
  }
  write_yaml_with_bak(&path, contents)?;
  Ok(true)
}

/// Cross-webview atomic store write: expected `user-data.yaml` string CAS plus
/// every changed agent file and removed agent folder in one locked write set.
#[tauri::command]
fn save_user_store(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  expected_yaml: Option<String>,
  contents: String,
  files: Vec<StoreFileWrite>,
  remove_agents: Vec<StoreAgentRef>,
) -> Result<bool, String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  let mut removed_keys = Vec::new();
  let committed = apply_store_write_at(
    &data_dir(&app)?,
    expected_yaml.as_deref(),
    &contents,
    &files,
    &remove_agents,
    &mut removed_keys,
  )?;
  if committed && !removed_keys.is_empty() {
    let mut tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    tombstones.extend(removed_keys);
  }
  Ok(committed)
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

/// Select a session's own folder (sidecar + transcript + workspace) in Finder
/// or the platform's file manager.
#[tauri::command]
fn reveal_session_folder(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  profile: Option<String>,
) -> Result<(), String> {
  let dir = session_dir(&app, &profile, &agent, &session)?;
  if !dir.is_dir() {
    return Err("session folder does not exist".into());
  }
  tauri_plugin_opener::reveal_item_in_dir(&dir).map_err(|e| e.to_string())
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

/// Toggle the webview inspector for the calling window. The `devtools` Cargo
/// feature makes this available in release builds too; the frontend gates the
/// shortcut behind Dev mode so it stays a deliberate diagnostic tool.
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) {
  if window.is_devtools_open() {
    window.close_devtools();
  } else {
    window.open_devtools();
  }
}

/// The webview shows only the app's own pages. It can reach the user's files
/// over IPC, so a remote document must never load in it. The page handler
/// opens links in the system browser; this guard cancels any navigation that
/// still reaches the webview, such as a middle click. It only cancels so a
/// link the page handler already opened is never opened twice.
fn link_guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
  tauri::plugin::Builder::new("katcpt-links")
    .on_navigation(|_webview, url| is_app_url(url))
    .build()
}

/// The app's own document: the `tauri` asset scheme, the app's local `blob:`
/// and `about:` documents, the packaged `tauri.localhost` origin, and the Vite
/// dev server while developing.
fn is_app_url(url: &tauri::Url) -> bool {
  match url.scheme() {
    "tauri" | "blob" | "about" => true,
    "http" | "https" => {
      url.host_str() == Some("tauri.localhost")
        || (cfg!(dev)
          && matches!(url.host_str(), Some("localhost") | Some("127.0.0.1")))
    }
    _ => false,
  }
}

/// Write an export copy to a path the user picked through the save dialog.
#[tauri::command]
fn write_export(path: String, contents: String) -> Result<(), String> {
  fs::write(path, contents).map_err(|e| e.to_string())
}

/// Scratch folder for external editing: the web layer writes a field's text
/// here, opens it in the OS default editor, and waits for the editor to exit
/// so closing it applies the result. Close is guarded to this folder.
const EXTERNAL_EDIT_DIR: &str = "katcpt-external-edit";

fn external_edit_dir() -> PathBuf {
  std::env::temp_dir().join(EXTERNAL_EDIT_DIR)
}

/// Canonicalize a web-supplied path and refuse anything outside the scratch
/// folder. Both sides go through `canonicalize`, so the macOS temp dir's
/// `/var` symlink never makes our own file look like an escape, and a
/// planted symlink resolves to its (rejected) target.
fn external_edit_path(path: &str) -> Result<PathBuf, String> {
  let dir = external_edit_dir();
  fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let dir = dir.canonicalize().map_err(|e| e.to_string())?;
  let file = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
  if !file.starts_with(&dir) {
    return Err(format!("path outside the external edit dir: {path}"));
  }
  Ok(file)
}

/// Write the current text to a scratch file, open it with `open -W`, and
/// block off the main thread until the editor exits. The scratch file's final
/// contents come back on close; if it was removed, the original text returns.
#[tauri::command]
async fn external_edit_open(name: String, contents: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    safe_name(&name)?;
    let file = external_edit_dir().join(&name);
    atomic_write(&file, contents.as_bytes())?;
    let path = file.canonicalize().map_err(|e| e.to_string())?;
    let status = std::process::Command::new("open")
      .arg("-W")
      .arg("-n")
      .arg(&path)
      .status()
      .map_err(|e| e.to_string())?;
    if !status.success() {
      return Err(format!("external editor failed: {status}"));
    }
    match fs::read_to_string(&path) {
      Ok(updated) => Ok(updated),
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(contents),
      Err(e) => Err(e.to_string()),
    }
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Remove the scratch file when the session ends; a missing one is gone.
#[tauri::command]
fn external_edit_close(name: String) -> Result<(), String> {
  safe_name(&name)?;
  let file = external_edit_dir().join(&name);
  if !file.exists() {
    return Ok(());
  }
  let file = external_edit_path(&file.to_string_lossy())?;
  match fs::remove_file(&file) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// One agent folder's files: the small metadata document and the persona.
#[tauri::command]
fn load_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
  profile: Option<String>,
) -> Result<Option<String>, String> {
  safe_name(&name)?;
  read_optional(&agent_path(&app, &profile, &agent)?.join(&name))
}

#[tauri::command]
fn save_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
  contents: String,
  profile: Option<String>,
) -> Result<(), String> {
  safe_name(&name)?;
  atomic_write(
    &agent_path(&app, &profile, &agent)?.join(&name),
    contents.as_bytes(),
  )
}

/// Remove one file from an agent folder; a missing one is already gone.
#[tauri::command]
fn remove_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
  profile: Option<String>,
) -> Result<(), String> {
  safe_name(&name)?;
  match fs::remove_file(agent_path(&app, &profile, &agent)?.join(&name)) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Delete a whole agent folder, sessions included; a missing one is gone.
#[tauri::command]
fn remove_agent(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  agent: String,
  profile: Option<String>,
) -> Result<(), String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  let dir = agent_path(&app, &profile, &agent)?;
  let mut keys = Vec::new();
  if let Ok(entries) = fs::read_dir(dir.join(SESSIONS_DIR)) {
    for item in entries.flatten() {
      if item.path().is_dir() {
        keys.push(tombstone_key(
          &profile,
          &agent,
          &item.file_name().to_string_lossy(),
        ));
      }
    }
  }
  match fs::remove_dir_all(&dir) {
    Ok(()) => {}
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
    Err(e) => return Err(e.to_string()),
  }
  sync_parent_dir(&dir);
  if !keys.is_empty() {
    state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?
      .extend(keys);
  }
  Ok(())
}

/// Move an agent folder when its id changes; its sessions travel with it.
#[tauri::command]
fn rename_agent(
  app: tauri::AppHandle,
  from: String,
  to: String,
  profile: Option<String>,
) -> Result<(), String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  let target = agent_path(&app, &profile, &to)?;
  if target.exists() {
    return Err(format!("agent folder already exists: {to}"));
  }
  if let Some(parent) = target.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  let source = agent_path(&app, &profile, &from)?;
  match fs::rename(&source, &target) {
    Ok(()) => Ok(()),
    // No folder yet (a seeded agent the user renamed before its first save).
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }?;
  sync_parent_dir(&target);
  Ok(())
}

/// Move one agent folder from `from_profile` to `to_profile` and commit the
/// matching `user-data.yaml` under caller-held STORE and SESSION locks. CAS is
/// checked before any folder write; a YAML write failure rolls the folder
/// rename back. Source session keys are tombstoned and destination keys
/// cleared so stale source writers cannot recreate the old path and moved
/// sessions are writable in their new Profile.
fn move_agent_to_profile_at(
  data_root: &Path,
  from_profile: &str,
  to_profile: &str,
  agent: &str,
  expected_yaml: Option<&str>,
  contents: &str,
  runs: &SessionRuns,
  tombstones: &Mutex<HashSet<String>>,
) -> Result<bool, String> {
  safe_name(from_profile)?;
  safe_name(to_profile)?;
  safe_name(agent)?;
  if from_profile == to_profile {
    return Err("source and target profile must differ".to_string());
  }
  let path = data_root.join(DATA_FILE);
  let current = read_optional(&path)?;
  if current.as_deref() != expected_yaml {
    return Ok(false);
  }

  let agents_root = data_root.join(AGENTS_DIR);
  let from_pid = Some(from_profile.to_string());
  let to_pid = Some(to_profile.to_string());
  let src = agent_dir_at(&agents_root, &from_pid, agent)?;
  let dst = agent_dir_at(&agents_root, &to_pid, agent)?;
  if dst.exists() {
    return Err(format!("agent folder destination already exists: {agent}"));
  }

  let mut session_ids = Vec::new();
  if let Ok(entries) = fs::read_dir(src.join(SESSIONS_DIR)) {
    for item in entries.flatten() {
      if item.path().is_dir() {
        session_ids.push(item.file_name().to_string_lossy().into_owned());
      }
    }
  }
  let run_keys: Vec<String> = session_ids
    .iter()
    .map(|sid| format!("{agent}:{sid}"))
    .collect();
  if session_runs::has_active_claims(runs, &run_keys) {
    return Err("agent has running sessions".to_string());
  }

  let mut moved_existing = false;
  if src.is_dir() {
    if let Some(parent) = dst.parent() {
      fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&src, &dst)
      .map_err(|e| format!("could not move agent folder {agent}: {e}"))?;
    moved_existing = true;
    sync_parent_dir(&dst);
  } else {
    fs::create_dir_all(&dst).map_err(|e| e.to_string())?;
  }

  if let Err(e) = write_yaml_with_bak(&path, contents) {
    if moved_existing {
      if let Err(rollback_err) = fs::rename(&dst, &src) {
        return Err(format!(
          "could not write {DATA_FILE} ({e}); folder rollback failed ({rollback_err})"
        ));
      }
      sync_parent_dir(&src);
    } else {
      let _ = fs::remove_dir(&dst);
    }
    return Err(e);
  }

  {
    let mut set = tombstones
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    for sid in &session_ids {
      set.insert(tombstone_key(&from_pid, agent, sid));
      set.remove(&tombstone_key(&to_pid, agent, sid));
    }
  }
  Ok(true)
}

#[tauri::command]
fn move_agent_to_profile(
  app: tauri::AppHandle,
  tombstone_state: tauri::State<SessionTombstones>,
  runs: tauri::State<SessionRuns>,
  from_profile: String,
  to_profile: String,
  agent: String,
  expected_yaml: Option<String>,
  contents: String,
) -> Result<bool, String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  move_agent_to_profile_at(
    &data_dir(&app)?,
    &from_profile,
    &to_profile,
    &agent,
    expected_yaml.as_deref(),
    &contents,
    &runs,
    &tombstone_state.0,
  )
}

/// Every session folder, as (agent id, session id); missing dirs mean none.
#[tauri::command]
fn list_sessions(
  app: tauri::AppHandle,
  profile: Option<String>,
) -> Result<Vec<(String, String)>, String> {
  let root = profile_agents_root_at(&agents_dir(&app)?, &profile)?;
  let agents = match fs::read_dir(root) {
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
  profile: Option<String>,
) -> Result<Option<String>, String> {
  read_optional(&session_path(&app, &profile, &agent, &session, &name)?)
}

#[tauri::command]
fn save_session_file(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  agent: String,
  session: String,
  name: String,
  profile: Option<String>,
  contents: String,
) -> Result<(), String> {
  let path = session_path(&app, &profile, &agent, &session, &name)?;
  let _guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  {
    let tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    ensure_not_tombstoned(&tombstones, &profile, &agent, &session)?;
  }
  atomic_write(&path, contents.as_bytes())
}

/// Compare-and-swap rewrite for transcript compaction: replaces the file only
/// when it still holds `expected` and the session is not deleted, so appends
/// that landed after the compactor read are never overwritten.
#[tauri::command]
fn replace_session_file_if_unchanged(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  agent: String,
  session: String,
  name: String,
  profile: Option<String>,
  expected: String,
  contents: String,
) -> Result<bool, String> {
  let path = session_path(&app, &profile, &agent, &session, &name)?;
  let _guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  {
    let tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    ensure_not_tombstoned(&tombstones, &profile, &agent, &session)?;
  }
  if !matches_expected(read_optional(&path)?.as_deref(), &expected) {
    return Ok(false);
  }
  atomic_write(&path, contents.as_bytes())?;
  Ok(true)
}

/// Append-only write for session transcripts; a torn tail line is skipped by
/// the reader, so a crash mid-write cannot corrupt earlier history.
#[tauri::command]
fn append_session_file(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  agent: String,
  session: String,
  name: String,
  profile: Option<String>,
  contents: String,
) -> Result<(), String> {
  use std::io::Write;
  let path = session_path(&app, &profile, &agent, &session, &name)?;
  let _guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  {
    let tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    ensure_not_tombstoned(&tombstones, &profile, &agent, &session)?;
  }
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
  profile: Option<String>,
) -> Result<(), String> {
  match fs::remove_file(session_path(&app, &profile, &agent, &session, &name)?) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

/// Delete a whole session folder; a missing one is already gone. Tombstones
/// the session first under the I/O lock and keeps the tombstone even when
/// removal fails, so leftover files cannot be written back to life.
#[tauri::command]
fn remove_session(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  agent: String,
  session: String,
  profile: Option<String>,
) -> Result<(), String> {
  let dir = session_dir(&app, &profile, &agent, &session)?;
  let _guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  state
    .0
    .lock()
    .map_err(|_| "session tombstones lock poisoned".to_string())?
    .insert(tombstone_key(&profile, &agent, &session));
  match fs::remove_dir_all(dir) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(format!("could not delete session {agent}/{session}: {e}")),
  }
}

/// Total bytes of the given session folders: what a delete would take with
/// it, so the confirmation can state the loss. Workspaces nest under a session
/// folder, so the count is recursive.
#[tauri::command]
fn sessions_size(
  app: tauri::AppHandle,
  agent: String,
  sessions: Vec<String>,
  profile: Option<String>,
) -> Result<u64, String> {
  let mut total = 0u64;
  for session in sessions {
    let dir = match session_dir(&app, &profile, &agent, &session) {
      Ok(dir) => dir,
      Err(_) => continue,
    };
    total += directory_size(&dir);
  }
  Ok(total)
}

fn directory_size(path: &Path) -> u64 {
  let mut total = 0;
  let entries = match fs::read_dir(path) {
    Ok(entries) => entries,
    Err(_) => return 0,
  };
  for entry in entries.flatten() {
    let file_type = match entry.file_type() {
      Ok(file_type) => file_type,
      Err(_) => continue,
    };
    if file_type.is_symlink() {
      continue;
    }
    let entry_path = entry.path();
    if file_type.is_dir() {
      total += directory_size(&entry_path);
    } else if file_type.is_file() {
      if let Ok(meta) = entry.metadata() {
        total += meta.len();
      }
    }
  }
  total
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
  profile: Option<String>,
) -> Result<(), String> {
  safe_name(&session)?;
  let from = legacy_sessions_dir(&app)?.join(&session);
  if !from.is_dir() {
    return Ok(());
  }
  let to = session_dir(&app, &profile, &agent, &session)?;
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
  atomic_write(&data_dir(&app)?.join(PENDING_FILE), contents.as_bytes())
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
  atomic_write(&data_dir(&app)?.join(CATALOG_FILE), contents.as_bytes())
}

/// Dev-only run diagnostics: one JSON line per event, beside the sessions so
/// a cancelled run can say why it stopped. Release builds ignore it.
#[tauri::command]
fn append_run_trace(app: tauri::AppHandle, line: String) -> Result<(), String> {
  if !cfg!(debug_assertions) {
    return Ok(());
  }
  use std::io::Write;
  let path = data_dir(&app)?.join("run-trace.log");
  let mut file = fs::OpenOptions::new()
    .create(true)
    .append(true)
    .open(&path)
    .map_err(|e| e.to_string())?;
  writeln!(file, "{line}").map_err(|e| e.to_string())
}

/// Native full screen is off for every window: the green traffic light keeps
/// its zoom role and the window stays a window, on any Space.
#[cfg(target_os = "macos")]
fn refuse_fullscreen(window: &tauri::Window) {
  use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
  let Ok(ns_window) = window.ns_window() else {
    return;
  };
  if ns_window.is_null() {
    return;
  }
  // SAFETY: the handle is the live NSWindow behind this window and the load
  // handler runs on the main thread, where AppKit reads and writes this bit.
  unsafe {
    let ns_window = &*ns_window.cast::<NSWindow>();
    let behavior = ns_window.collectionBehavior();
    ns_window.setCollectionBehavior(
      (behavior | NSWindowCollectionBehavior::FullScreenNone)
        & !NSWindowCollectionBehavior::FullScreenPrimary,
    );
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
        .webview_windows()
        .into_values()
        .find(|window| {
          let label = window.label();
          label == "main" || label.starts_with("chat-")
        })
        .or_else(|| app.get_webview_window("preferences"));
      if let Some(window) = window {
        let _ = window.unminimize();
        let _ = window.set_focus();
      }
    },
  ));
  builder
    .plugin(link_guard())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_http::init())
    .setup(|app| {
      // Before any store read: the identifier change moved the data dir.
      migrate_legacy_data_dir(app.handle());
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
      save_user_store,
      migrate_profile_folders,
      move_profile_folder,
      remove_profile_folder,
      user_data_path,
      reveal_user_data,
      reveal_session_folder,
      open_url,
      toggle_devtools,
      write_export,
      external_edit_open,
      external_edit_close,
      load_agent_file,
      save_agent_file,
      remove_agent_file,
      remove_agent,
      rename_agent,
      move_agent_to_profile,
      list_sessions,
      load_session_file,
      save_session_file,
      replace_session_file_if_unchanged,
      append_session_file,
      remove_session_file,
      remove_session,
      sessions_size,
      workspace::workspace_snapshot,
      workspace::workspace_write,
      workspace::workspace_remove,
      workspace::workspace_read,
      workspace::workspace_stat,
      workspace::workspace_list_dir,
      workspace::reveal_workspace_file,
      git::workspace_git,
      list_legacy_sessions,
      load_legacy_session_file,
      move_legacy_session,
      load_pending_deletions,
      save_pending_deletions,
      remove_pending_deletions,
      load_model_catalog,
      save_model_catalog,
      append_run_trace,
      session_runs::claim_session_run,
      session_runs::heartbeat_session_run,
      session_runs::release_session_run,
      secrets::set_secret,
      secrets::has_secret,
      secrets::secret_hint,
      secrets::get_secret,
      secrets::remove_secret,
      secrets::copy_secret,
      gh::github_cli_status,
      gh::github_cli_check,
      gmail_cli::gmail_cli_status,
      gmail_cli::gmail_oauth_login,
      gmail_cli::gmail_oauth_cancel,
      gmail_cli::gmail_disconnect,
      gmail_cli::gmail_cli,
      mail_cli::mail_cli_status,
      mail_cli::mail_cli_check,
      mail_cli::mail_cli,
      model_fetch::model_fetch_url,
      gh::github_cli
    ])
    .manage(SessionRuns(Mutex::new(HashMap::new())))
    .manage(SessionTombstones(Mutex::new(HashSet::new())))
    // Every webview loads through this hook, including the chat and
    // preferences windows the frontend opens, so none can go full screen.
    .on_page_load(|webview, _payload| {
      #[cfg(target_os = "macos")]
      refuse_fullscreen(&webview.window());
    })
    .on_window_event(|window, event| {
      if !matches!(event, tauri::WindowEvent::Destroyed) {
        return;
      }
      let app = window.app_handle();
      let label = window.label().to_string();
      // A destroyed window never leaves its sessions locked.
      release_session_runs_for_label(app.state::<SessionRuns>(), &label);
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_, _| {});
}

/// Move legacy flat `agents/<agentId>` folders into `agents/<profileId>/<agentId>`
/// for the owning profile. Idempotent: an existing destination or missing
/// source is skipped, never merged or overwritten. Runs under caller locks.
fn migrate_profile_folders_at(
  data_root: &Path,
  pairs: &[(String, String)],
) -> Result<(), String> {
  let agents_root = data_root.join(AGENTS_DIR);
  for (profile, agent) in pairs {
    safe_name(profile)?;
    safe_name(agent)?;
    let src = agent_dir_at(&agents_root, &None, agent)?;
    let dst = agent_dir_at(&agents_root, &Some(profile.clone()), agent)?;
    if src == dst || !src.is_dir() || dst.exists() {
      continue;
    }
    if let Some(parent) = dst.parent() {
      fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&src, &dst).map_err(|e| {
      format!("could not move agent folder {agent} into profile {profile}: {e}")
    })?;
    sync_parent_dir(&dst);
  }
  Ok(())
}

#[tauri::command]
fn migrate_profile_folders(
  app: tauri::AppHandle,
  pairs: Vec<(String, String)>,
) -> Result<(), String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  migrate_profile_folders_at(&data_dir(&app)?, &pairs)
}

fn profile_folder_roots(
  data_root: &Path,
  profile: &str,
) -> Result<(PathBuf, PathBuf), String> {
  safe_name(profile)?;
  Ok((
    data_root.join(AGENTS_DIR).join(profile),
    data_root.join(TRASH_DIR).join(profile),
  ))
}

fn move_profile_folder_at(
  data_root: &Path,
  profile: &str,
  to_trash: bool,
) -> Result<(), String> {
  let (live, trashed) = profile_folder_roots(data_root, profile)?;
  let (src, dst) = if to_trash {
    (live, trashed)
  } else {
    (trashed, live)
  };
  if !src.is_dir() {
    if to_trash {
      // Live folder may never have been created; still create an empty trash
      // folder so Restore always has a directory to bring back.
      if dst.exists() {
        return Err(format!("profile folder destination already exists: {profile}"));
      }
      fs::create_dir_all(&dst).map_err(|e| e.to_string())?;
      return Ok(());
    }
    return Err(format!("profile folder is missing: {profile}"));
  }
  if dst.exists() {
    return Err(format!("profile folder destination already exists: {profile}"));
  }
  if let Some(parent) = dst.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  fs::rename(&src, &dst).map_err(|e| e.to_string())?;
  sync_parent_dir(&dst);
  Ok(())
}

fn remove_profile_folder_at(
  data_root: &Path,
  profile: &str,
  trash: bool,
) -> Result<(), String> {
  let (live, trashed) = profile_folder_roots(data_root, profile)?;
  let target = if trash { trashed } else { live };
  match fs::remove_dir_all(&target) {
    Ok(()) => {}
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
    Err(e) => return Err(e.to_string()),
  }
  sync_parent_dir(&target);
  Ok(())
}

/// Collect (agent id, session id) pairs under a profile root so permanent
/// deletion can tombstone them before removing directories.
fn sessions_under_profile(dir: &Path) -> Vec<(String, String)> {
  let mut found = Vec::new();
  if let Ok(agent_entries) = fs::read_dir(dir) {
    for agent_entry in agent_entries.flatten() {
      if !agent_entry.path().is_dir() {
        continue;
      }
      let agent_id = agent_entry.file_name().to_string_lossy().into_owned();
      if let Ok(sessions) = fs::read_dir(agent_entry.path().join(SESSIONS_DIR)) {
        for s in sessions.flatten() {
          if s.path().is_dir() {
            found.push((
              agent_id.clone(),
              s.file_name().to_string_lossy().into_owned(),
            ));
          }
        }
      }
    }
  }
  found
}

#[tauri::command]
fn move_profile_folder(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  profile: String,
  to_trash: bool,
) -> Result<(), String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  let data_root = data_dir(&app)?;
  let (live, trashed) = profile_folder_roots(&data_root, &profile)?;
  // Sessions sit in the pre-move location right now; read their keys before
  // moving so trash blocks in-flight appends and restore unblocks them.
  let source = if to_trash { &live } else { &trashed };
  let sessions = sessions_under_profile(source);
  move_profile_folder_at(&data_root, &profile, to_trash)?;
  {
    let mut tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    for (agent_id, session_id) in sessions {
      let key = tombstone_key(&Some(profile.clone()), &agent_id, &session_id);
      if to_trash {
        tombstones.insert(key);
      } else {
        tombstones.remove(&key);
      }
    }
  }
  Ok(())
}

#[tauri::command]
fn remove_profile_folder(
  app: tauri::AppHandle,
  state: tauri::State<SessionTombstones>,
  profile: String,
  trash: bool,
) -> Result<(), String> {
  let _store_guard = STORE_IO_LOCK
    .lock()
    .map_err(|_| "store I/O lock poisoned".to_string())?;
  let _session_guard = SESSION_IO_LOCK
    .lock()
    .map_err(|_| "session I/O lock poisoned".to_string())?;
  let data_root = data_dir(&app)?;
  let (live, trashed) = profile_folder_roots(&data_root, &profile)?;
  let target = if trash { trashed } else { live };
  let sessions = sessions_under_profile(&target);
  // Tombstone before removal while SESSION_IO_LOCK is held, so no append can
  // recreate any folder in this profile.
  {
    let mut tombstones = state
      .0
      .lock()
      .map_err(|_| "session tombstones lock poisoned".to_string())?;
    for (agent_id, session_id) in sessions {
      tombstones.insert(tombstone_key(
        &Some(profile.clone()),
        &agent_id,
        &session_id,
      ));
    }
  }
  remove_profile_folder_at(&data_root, &profile, trash)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_the_app_document_is_allowed() {
    let parse = |url: &str| tauri::Url::parse(url).unwrap();
    assert!(is_app_url(&parse("tauri://localhost/index.html")));
    assert!(is_app_url(&parse("blob:tauri://localhost/id")));
    assert!(is_app_url(&parse("about:blank")));
    assert!(is_app_url(&parse("https://tauri.localhost/preferences.html")));
    assert!(!is_app_url(&parse("https://example.com/")));
    assert!(!is_app_url(&parse("javascript:alert(1)")));
    assert!(!is_app_url(&parse("file:///etc/passwd")));
  }

  #[test]
  fn the_external_edit_guard_stays_in_the_scratch_dir() {
    let dir = external_edit_dir();
    // The commands create the scratch folder; so does the test.
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("guard-test.txt");
    fs::write(&file, "x").unwrap();
    assert_eq!(
      external_edit_path(&file.to_string_lossy()).unwrap(),
      file.canonicalize().unwrap()
    );
    // A sibling in the temp dir and the scratch dir's parent are refused.
    let outside = std::env::temp_dir().join("katcpt-guard-test-outside.txt");
    fs::write(&outside, "x").unwrap();
    assert!(external_edit_path(&outside.to_string_lossy()).is_err());
    assert!(external_edit_path(&dir.parent().unwrap().to_string_lossy()).is_err());
    fs::remove_file(&file).unwrap();
    fs::remove_file(&outside).unwrap();
  }

  #[test]
  fn the_legacy_data_dir_moves_once_and_never_overwrites() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join(LEGACY_DATA_DIR);
    let new = root.path().join("com.katcpt.desktop");
    // Nothing to move yet: both sides missing.
    move_legacy_data_dir(&old, &new).unwrap();
    assert!(!new.exists());
    fs::create_dir_all(&old).unwrap();
    fs::write(old.join(DATA_FILE), "profiles: []").unwrap();
    move_legacy_data_dir(&old, &new).unwrap();
    assert!(!old.exists());
    assert_eq!(
      fs::read_to_string(new.join(DATA_FILE)).unwrap(),
      "profiles: []"
    );
    // Idempotent: with the new dir present, a reappearing old dir is left be.
    fs::create_dir_all(&old).unwrap();
    fs::write(old.join(DATA_FILE), "stale").unwrap();
    move_legacy_data_dir(&old, &new).unwrap();
    assert!(old.exists());
    assert_eq!(
      fs::read_to_string(new.join(DATA_FILE)).unwrap(),
      "profiles: []"
    );
  }

  #[test]
  fn tombstones_refuse_only_the_deleted_session_until_restart() {
    let mut tombstones = HashSet::new();
    assert!(ensure_not_tombstoned(&tombstones, &None, "kat", "s1").is_ok());
    tombstones.insert(tombstone_key(&None, "kat", "s1"));
    let err =
      ensure_not_tombstoned(&tombstones, &None, "kat", "s1").unwrap_err();
    assert!(err.contains("session was deleted"), "{err}");
    assert!(ensure_not_tombstoned(&tombstones, &None, "kat", "s2").is_ok());
    assert!(ensure_not_tombstoned(&tombstones, &None, "other", "s1").is_ok());
    // Separators keep concatenation ambiguous-free for valid safe_names.
    assert_ne!(
      tombstone_key(&None, "ab", "c"),
      tombstone_key(&None, "a", "bc")
    );
    // A fresh process has an empty tombstone set and writes are allowed again.
    let restarted = HashSet::new();
    assert!(ensure_not_tombstoned(&restarted, &None, "kat", "s1").is_ok());
  }

  #[test]
  fn cas_matches_only_exact_existing_contents() {
    assert!(matches_expected(Some("raw lines"), "raw lines"));
    assert!(!matches_expected(Some("raw lines\nappended"), "raw lines"));
    assert!(!matches_expected(Some("other"), "raw lines"));
    // A missing file never matches, so CAS cannot recreate a deleted folder.
    assert!(!matches_expected(None, "raw lines"));
    assert!(!matches_expected(None, ""));
  }
  #[test]
  fn store_write_cas_refuses_stale_write_set_without_touching_agent_files() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path();
    fs::create_dir_all(base.join(AGENTS_DIR).join("p1").join("kat")).unwrap();
    fs::write(base.join(DATA_FILE), "v1").unwrap();
    fs::write(
      base.join(AGENTS_DIR).join("p1").join("kat").join("agent.yaml"),
      "disk agent",
    )
    .unwrap();

    let files = vec![StoreFileWrite {
      profile: Some("p1".into()),
      agent: "kat".into(),
      name: "agent.yaml".into(),
      contents: Some("stale agent".into()),
    }];
    let mut removed = Vec::new();
    assert!(!apply_store_write_at(
      base,
      Some("older"),
      "v2",
      &files,
      &[],
      &mut removed
    )
    .unwrap());
    assert_eq!(fs::read_to_string(base.join(DATA_FILE)).unwrap(), "v1");
    assert_eq!(
      fs::read_to_string(
        base.join(AGENTS_DIR).join("p1").join("kat").join("agent.yaml")
      )
      .unwrap(),
      "disk agent"
    );

    assert!(apply_store_write_at(
      base,
      Some("v1"),
      "v2",
      &files,
      &[],
      &mut removed
    )
    .unwrap());
    assert_eq!(fs::read_to_string(base.join(DATA_FILE)).unwrap(), "v2");
    assert_eq!(
      fs::read_to_string(base.join("user-data.yaml.bak")).unwrap(),
      "v1"
    );
    // Agent isolated under profile p1; legacy root agent folder never created.
    assert!(!base.join(AGENTS_DIR).join("kat").exists());
    assert!(!apply_store_write_at(
      base,
      Some("v1"),
      "v3",
      &[],
      &[],
      &mut removed
    )
    .unwrap());
  }

  #[test]
  fn profile_folder_migration_is_idempotent_and_never_overwrites() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path();
    let legacy = base.join(AGENTS_DIR).join("kat").join("sessions").join("s1");
    fs::create_dir_all(&legacy).unwrap();
    fs::write(legacy.join("session.json"), "{\"id\":\"s1\"}").unwrap();

    let pairs = vec![("default".to_string(), "kat".to_string())];
    migrate_profile_folders_at(base, &pairs).unwrap();
    assert!(!base.join(AGENTS_DIR).join("kat").exists());
    assert!(base
      .join(AGENTS_DIR)
      .join("default")
      .join("kat")
      .join("sessions")
      .join("s1")
      .join("session.json")
      .exists());

    // Re-running or pre-existing destination leaves both sides untouched.
    let pairs2 = vec![
      ("default".to_string(), "kat".to_string()),
      ("../bad".to_string(), "kat".to_string()),
    ];
    assert!(migrate_profile_folders_at(base, &pairs[0..1]).is_ok());
    assert!(migrate_profile_folders_at(base, &pairs2).is_err());
    assert!(base
      .join(AGENTS_DIR)
      .join("default")
      .join("kat")
      .join("sessions")
      .join("s1")
      .exists());
  }

  #[test]
  fn profile_trash_move_restore_and_permanent_remove_preserve_files() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path();
    let agent_dir = base.join(AGENTS_DIR).join("work");
    fs::create_dir_all(agent_dir.join("sessions").join("s1")).unwrap();
    fs::write(agent_dir.join("agent.yaml"), "name: Kat").unwrap();

    move_profile_folder_at(base, "work", true).unwrap();
    assert!(!base.join(AGENTS_DIR).join("work").exists());
    assert!(base.join(TRASH_DIR).join("work").join("agent.yaml").exists());
    // Second move to trash errors instead of overwriting the trash copy.
    assert!(move_profile_folder_at(base, "work", true).is_err());
    // Live folder recreated meanwhile blocks restore without losing trash.
    fs::create_dir_all(base.join(AGENTS_DIR).join("work")).unwrap();
    assert!(move_profile_folder_at(base, "work", false).is_err());
    fs::remove_dir_all(base.join(AGENTS_DIR).join("work")).unwrap();

    move_profile_folder_at(base, "work", false).unwrap();
    assert!(base.join(AGENTS_DIR).join("work").join("agent.yaml").exists());
    move_profile_folder_at(base, "work", true).unwrap();
    remove_profile_folder_at(base, "work", true).unwrap();
    assert!(!base.join(TRASH_DIR).join("work").exists());

    // Tombstone keys include profile so deleting one profile's session never
    // blocks another profile's session of the same id.
    assert_ne!(
      tombstone_key(&Some("a".into()), "kat", "s1"),
      tombstone_key(&Some("b".into()), "kat", "s1")
    );
  }

  #[test]
  fn agent_move_checks_cas_collisions_and_runs_and_rehomes_tombstones() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path();
    let src = base
      .join(AGENTS_DIR)
      .join("a")
      .join("kat")
      .join(SESSIONS_DIR)
      .join("s1");
    let workspace = src.join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    fs::write(workspace.join("out.txt"), "artifact").unwrap();
    fs::write(src.join("messages.jsonl"), "{\"op\":\"head\"}\n").unwrap();
    fs::write(
      base.join(AGENTS_DIR).join("a").join("kat").join("agent.yaml"),
      "name: Kat",
    )
    .unwrap();
    fs::write(base.join(DATA_FILE), "v1").unwrap();

    let runs = SessionRuns(Mutex::new(HashMap::new()));
    let tombstones = Mutex::new(HashSet::new());
    let dst_session = base
      .join(AGENTS_DIR)
      .join("b")
      .join("kat")
      .join(SESSIONS_DIR)
      .join("s1");
    let dst_key = tombstone_key(&Some("b".to_string()), "kat", "s1");
    let src_key = tombstone_key(&Some("a".to_string()), "kat", "s1");
    tombstones.lock().unwrap().insert(dst_key.clone());

    // Stale YAML CAS leaves folder, YAML and tombstones untouched.
    assert!(!move_agent_to_profile_at(
      base,
      "a",
      "b",
      "kat",
      Some("stale"),
      "v2",
      &runs,
      &tombstones
    )
    .unwrap());
    assert!(src.join("workspace").join("out.txt").exists());
    assert!(!dst_session.exists());
    assert!(tombstones.lock().unwrap().contains(&dst_key));

    // An active native run lease blocks the move without side effects.
    let busy = session_runs::session_runs_with_claim("kat:s1");
    assert!(move_agent_to_profile_at(
      base,
      "a",
      "b",
      "kat",
      Some("v1"),
      "v2",
      &busy,
      &tombstones
    )
    .is_err());
    assert!(src.exists());
    assert_eq!(fs::read_to_string(base.join(DATA_FILE)).unwrap(), "v1");

    assert!(move_agent_to_profile_at(
      base,
      "a",
      "b",
      "kat",
      Some("v1"),
      "v2",
      &runs,
      &tombstones
    )
    .unwrap());
    assert!(!src.exists());
    assert_eq!(
      fs::read_to_string(dst_session.join("workspace").join("out.txt")).unwrap(),
      "artifact"
    );
    assert_eq!(
      fs::read_to_string(dst_session.join("messages.jsonl")).unwrap(),
      "{\"op\":\"head\"}\n"
    );
    assert_eq!(fs::read_to_string(base.join(DATA_FILE)).unwrap(), "v2");
    {
      let set = tombstones.lock().unwrap();
      assert!(set.contains(&src_key));
      assert!(!set.contains(&dst_key));
    }
    // Moving back must fail cleanly when a folder now exists at the source path.
    fs::create_dir_all(base.join(AGENTS_DIR).join("a").join("kat")).unwrap();
    assert!(move_agent_to_profile_at(
      base,
      "b",
      "a",
      "kat",
      Some("v2"),
      "v3",
      &runs,
      &tombstones
    )
    .is_err());
    assert_eq!(fs::read_to_string(base.join(DATA_FILE)).unwrap(), "v2");
    assert!(move_agent_to_profile_at(
      base,
      "b",
      "../bad",
      "kat",
      Some("v2"),
      "v3",
      &runs,
      &tombstones
    )
    .is_err());
  }
}
