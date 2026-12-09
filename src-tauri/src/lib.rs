//! Thin byte-moving for the web layer: the user's store lives in the app data
//! dir — `user-data.yaml` for the profiles, one folder per agent
//! (`agents/<id>/agent.yaml`, `system.txt`, `sessions/<id>/…`) — and secrets
//! live in the OS keychain. Parsing and validation stay in TypeScript
//! (src/app/user-data.ts); these commands only move bytes. The exceptions are
//! OS integration the webview cannot do: keychain items, the GitHub CLI
//! connector, and the session workspace with its git sandbox.

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use wait_timeout::ChildExt;

const DATA_FILE: &str = "user-data.yaml";
const AGENTS_DIR: &str = "agents";
const SESSIONS_DIR: &str = "sessions";
const PENDING_FILE: &str = "pending-deletions.json";
const CATALOG_FILE: &str = "model-catalog.json";
/// The model's GitHub connector: a fixed ceiling so a slow request cannot hang
/// a run, and a cap so a huge issue list cannot flood the transcript.
const GH_TOOL_TIMEOUT_MS: u64 = 60_000;
const GH_OUTPUT_LIMIT: usize = 32_000;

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

/// Remove one file from an agent folder; a missing one is already gone.
#[tauri::command]
fn remove_agent_file(
  app: tauri::AppHandle,
  agent: String,
  name: String,
) -> Result<(), String> {
  safe_name(&name)?;
  match fs::remove_file(agent_path(&app, &agent)?.join(&name)) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(e.to_string()),
  }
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
/// it, so the confirmation can state the loss. Workspaces nest under a session
/// folder, so the count is recursive.
#[tauri::command]
fn sessions_size(
  app: tauri::AppHandle,
  agent: String,
  sessions: Vec<String>,
) -> Result<u64, String> {
  let mut total = 0u64;
  for session in sessions {
    let dir = match session_dir(&app, &agent, &session) {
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

const WORKSPACE_DIR: &str = "workspace";
const WORKSPACE_SNAPSHOT_LIMIT: u64 = 16 * 1024 * 1024;
const WORKSPACE_FILE_LIMIT: u64 = 8 * 1024 * 1024;
const GIT_OUTPUT_LIMIT: usize = 60_000;

#[derive(serde::Serialize)]
struct WorkspaceFile {
  path: String,
  data: String,
}

#[derive(serde::Serialize)]
struct WorkspaceSnapshot {
  files: Vec<WorkspaceFile>,
  skipped: Vec<String>,
  total: u64,
}

fn workspace_dir(
  app: &tauri::AppHandle,
  agent: &str,
  session: &str,
) -> Result<PathBuf, String> {
  Ok(session_dir(app, agent, session)?.join(WORKSPACE_DIR))
}

/// A workspace path is relative, contains no `.`/`..`, and never reaches into
/// the app-managed repository metadata.
fn workspace_relative(value: &str) -> Result<PathBuf, String> {
  if value.is_empty() || value.len() > 1024 {
    return Err("invalid workspace path".into());
  }
  let path = Path::new(value);
  if path.is_absolute() {
    return Err("workspace paths are relative".into());
  }
  for component in path.components() {
    match component {
      Component::Normal(name) => {
        if name == ".git" {
          return Err("the workspace repository is managed by the app".into());
        }
      }
      _ => return Err("workspace paths cannot leave the workspace".into()),
    }
  }
  Ok(path.to_path_buf())
}

/// Canonicalize the existing parent so a symlink cannot redirect a write or a
/// read outside the session's workspace.
fn ensure_inside(dir: &Path, target: &Path) -> Result<(), String> {
  let root = fs::canonicalize(dir).map_err(|e| e.to_string())?;
  let parent = target.parent().unwrap_or(dir);
  let resolved = fs::canonicalize(parent).map_err(|e| e.to_string())?;
  if !resolved.starts_with(&root) {
    return Err("path escapes the workspace".into());
  }
  if let Ok(meta) = fs::symlink_metadata(target) {
    if meta.file_type().is_symlink() {
      return Err("workspace symlinks are not writable".into());
    }
  }
  Ok(())
}

fn ignored_workspace_path(path: &str) -> bool {
  let root = path.split('/').next().unwrap_or("");
  root == ".git"
    || root == "__pycache__"
    || root == ".mplconfig"
    || path.starts_with(".katcpt/mpl/")
}

/// One workspace path as the file-tool backend sees it. `kind` is "file",
/// "directory", "symlink" or "other"; it is empty when the path is missing.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceStat {
  exists: bool,
  kind: String,
  size: u64,
  mtime_ms: u64,
  version: String,
  missing_directories: Vec<String>,
}

fn workspace_kind(meta: &fs::Metadata) -> &'static str {
  if meta.file_type().is_symlink() {
    "symlink"
  } else if meta.is_file() {
    "file"
  } else if meta.is_dir() {
    "directory"
  } else {
    "other"
  }
}

fn workspace_mtime_ms(meta: &fs::Metadata) -> u64 {
  meta
    .modified()
    .ok()
    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
    .map(|duration| duration.as_millis() as u64)
    .unwrap_or(0)
}

fn workspace_version(meta: &fs::Metadata) -> String {
  format!("{}:{}", meta.len(), workspace_mtime_ms(meta))
}

/// The missing parent folders of a path, outermost first. The nearest existing
/// ancestor is canonicalized, so a parent symlink cannot leave the workspace.
fn workspace_missing_parents(dir: &Path, target: &Path) -> Result<Vec<String>, String> {
  let root = fs::canonicalize(dir).map_err(|e| e.to_string())?;
  let mut current = target.parent();
  let mut missing = Vec::new();
  while let Some(parent) = current {
    if parent == dir {
      break;
    }
    match fs::symlink_metadata(parent) {
      Ok(meta) => {
        if meta.file_type().is_symlink() {
          return Err("workspace symlinks are not writable".into());
        }
        if !meta.is_dir() {
          return Err("a parent is not a directory".into());
        }
        let resolved = fs::canonicalize(parent).map_err(|e| e.to_string())?;
        if !resolved.starts_with(&root) {
          return Err("path escapes the workspace".into());
        }
        break;
      }
      Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
        let relative = parent
          .strip_prefix(dir)
          .unwrap_or(parent)
          .to_string_lossy()
          .replace('\\', "/");
        missing.push(relative);
        current = parent.parent();
      }
      Err(error) => return Err(error.to_string()),
    }
  }
  missing.reverse();
  Ok(missing)
}

fn ensure_workspace(
  app: &tauri::AppHandle,
  agent: &str,
  session: &str,
) -> Result<PathBuf, String> {
  let dir = workspace_dir(app, agent, session)?;
  fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let ignore = dir.join(".gitignore");
  if !ignore.exists() {
    fs::write(
      &ignore,
      "__pycache__/\n*.pyc\n.katcpt/\n.mplconfig/\n",
    )
    .map_err(|e| e.to_string())?;
  }
  if !dir.join(".git").exists() {
    // Best effort: Python must still work if libgit2 cannot initialize, and
    // the git tool reports the failure on its own.
    if let Ok(repo) = git2::Repository::init(&dir) {
      if let Ok(mut config) = repo.config() {
        let _ = config.set_str("user.name", "KatCPT");
        let _ = config.set_str("user.email", "katcpt@localhost");
      }
    }
  }
  Ok(dir)
}

/// Read the workspace into memory for the sandbox. Files over the per-file
/// cap and whatever would cross the total cap are reported as skipped rather
/// than silently dropped.
#[tauri::command]
fn workspace_snapshot(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  limit: u64,
) -> Result<WorkspaceSnapshot, String> {
  let dir = ensure_workspace(&app, &agent, &session)?;
  let cap = if limit == 0 {
    WORKSPACE_SNAPSHOT_LIMIT
  } else {
    limit.min(WORKSPACE_SNAPSHOT_LIMIT)
  };
  let mut snapshot = WorkspaceSnapshot {
    files: Vec::new(),
    skipped: Vec::new(),
    total: 0,
  };
  collect_workspace(&dir, &dir, &mut snapshot, cap)?;
  snapshot.files.sort_by(|a, b| a.path.cmp(&b.path));
  snapshot.skipped.sort();
  Ok(snapshot)
}

fn collect_workspace(
  dir: &Path,
  base: &Path,
  snapshot: &mut WorkspaceSnapshot,
  limit: u64,
) -> Result<(), String> {
  use base64::Engine as _;
  let entries = match fs::read_dir(dir) {
    Ok(entries) => entries,
    Err(_) => return Ok(()),
  };
  for entry in entries.flatten() {
    let file_type = match entry.file_type() {
      Ok(file_type) => file_type,
      Err(_) => continue,
    };
    if file_type.is_symlink() {
      continue;
    }
    let path = entry.path();
    let relative = path
      .strip_prefix(base)
      .unwrap_or(&path)
      .to_string_lossy()
      .replace('\\', "/");
    if ignored_workspace_path(&relative) {
      continue;
    }
    if file_type.is_dir() {
      collect_workspace(&path, base, snapshot, limit)?;
    } else if file_type.is_file() {
      let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
      if size > WORKSPACE_FILE_LIMIT || snapshot.total + size > limit {
        snapshot.skipped.push(relative);
        continue;
      }
      let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(_) => continue,
      };
      snapshot.total += bytes.len() as u64;
      snapshot.files.push(WorkspaceFile {
        path: relative,
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
      });
    }
  }
  Ok(())
}

#[tauri::command]
fn workspace_write(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
  data: String,
) -> Result<(), String> {
  use base64::Engine as _;
  let dir = ensure_workspace(&app, &agent, &session)?;
  let relative = workspace_relative(&path)?;
  let target = dir.join(&relative);
  if let Some(parent) = target.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  ensure_inside(&dir, &target)?;
  let bytes = base64::engine::general_purpose::STANDARD
    .decode(data)
    .map_err(|e| e.to_string())?;
  if bytes.len() as u64 > WORKSPACE_FILE_LIMIT {
    return Err(format!("file is larger than {} MB", WORKSPACE_FILE_LIMIT / 1024 / 1024));
  }
  let name = target
    .file_name()
    .and_then(|name| name.to_str())
    .ok_or("invalid workspace file name")?;
  let temp = target.with_file_name(format!("{name}.tmp"));
  fs::write(&temp, &bytes).map_err(|e| e.to_string())?;
  fs::rename(&temp, &target).map_err(|e| e.to_string())
}

#[tauri::command]
fn workspace_remove(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
) -> Result<(), String> {
  let dir = ensure_workspace(&app, &agent, &session)?;
  let relative = workspace_relative(&path)?;
  let target = dir.join(&relative);
  let meta = match fs::symlink_metadata(&target) {
    Ok(meta) => meta,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
    Err(e) => return Err(e.to_string()),
  };
  ensure_inside(&dir, &target)?;
  if meta.is_dir() {
    fs::remove_dir_all(&target).map_err(|e| e.to_string())
  } else {
    fs::remove_file(&target).map_err(|e| e.to_string())
  }
}

/// Read one workspace file for the transcript's file cards. Missing files are
/// not an error: the workspace is the source of truth and may have moved on.
#[tauri::command]
fn workspace_read(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
) -> Result<Option<String>, String> {
  use base64::Engine as _;
  let dir = workspace_dir(&app, &agent, &session)?;
  let relative = workspace_relative(&path)?;
  let target = dir.join(&relative);
  let meta = match fs::symlink_metadata(&target) {
    Ok(meta) => meta,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(e) => return Err(e.to_string()),
  };
  if !meta.is_file() || meta.len() > WORKSPACE_FILE_LIMIT {
    return Ok(None);
  }
  ensure_inside(&dir, &target)?;
  let bytes = fs::read(&target).map_err(|e| e.to_string())?;
  Ok(Some(base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// One workspace path for the file-tool backend. Missing paths are not an
/// error: the caller gets the missing folders so a later write can create them.
#[tauri::command]
fn workspace_stat(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
) -> Result<WorkspaceStat, String> {
  let dir = ensure_workspace(&app, &agent, &session)?;
  let target = if path.is_empty() {
    dir.clone()
  } else {
    let relative = workspace_relative(&path)?;
    dir.join(relative)
  };
  match fs::symlink_metadata(&target) {
    Ok(meta) => {
      if target != dir {
        let parent = target.parent().unwrap_or(&dir);
        let root = fs::canonicalize(&dir).map_err(|e| e.to_string())?;
        let resolved = fs::canonicalize(parent).map_err(|e| e.to_string())?;
        if !resolved.starts_with(&root) {
          return Err("path escapes the workspace".into());
        }
      }
      let kind = workspace_kind(&meta);
      let is_file = meta.is_file();
      Ok(WorkspaceStat {
        exists: true,
        kind: kind.into(),
        size: if is_file { meta.len() } else { 0 },
        mtime_ms: workspace_mtime_ms(&meta),
        version: if kind == "symlink" {
          String::new()
        } else {
          workspace_version(&meta)
        },
        missing_directories: Vec::new(),
      })
    }
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(WorkspaceStat {
      exists: false,
      kind: String::new(),
      size: 0,
      mtime_ms: 0,
      version: String::new(),
      missing_directories: workspace_missing_parents(&dir, &target)?,
    }),
    Err(error) => Err(error.to_string()),
  }
}

#[derive(serde::Serialize)]
struct WorkspaceDirEntry {
  name: String,
  kind: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceDirListing {
  entries: Vec<WorkspaceDirEntry>,
  truncated: bool,
}

/// The direct children of one workspace folder, sorted, with symlinks and
/// app-managed folders left out. Used by the file tool's directory read.
#[tauri::command]
fn workspace_list_dir(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
  limit: u64,
) -> Result<WorkspaceDirListing, String> {
  let dir = ensure_workspace(&app, &agent, &session)?;
  let target = if path.is_empty() {
    dir.clone()
  } else {
    let relative = workspace_relative(&path)?;
    dir.join(relative)
  };
  let meta = match fs::symlink_metadata(&target) {
    Ok(meta) => meta,
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
      return Ok(WorkspaceDirListing {
        entries: Vec::new(),
        truncated: false,
      });
    }
    Err(error) => return Err(error.to_string()),
  };
  if meta.file_type().is_symlink() {
    return Err("workspace symlinks are not readable".into());
  }
  if !meta.is_dir() {
    return Err("workspace path is not a directory".into());
  }
  if target != dir {
    ensure_inside(&dir, &target)?;
  }
  let cap = if limit == 0 {
    200
  } else {
    limit.min(2000) as usize
  };
  let mut entries = Vec::new();
  let reader = fs::read_dir(&target).map_err(|e| e.to_string())?;
  for entry in reader.flatten() {
    let name = entry.file_name().to_string_lossy().to_string();
    if ignored_workspace_path(&name) || name == ".katcpt" {
      continue;
    }
    let file_type = match entry.file_type() {
      Ok(file_type) => file_type,
      Err(_) => continue,
    };
    if file_type.is_symlink() {
      continue;
    }
    let kind = if file_type.is_file() {
      "file"
    } else if file_type.is_dir() {
      "directory"
    } else {
      "other"
    };
    entries.push(WorkspaceDirEntry {
      name,
      kind: kind.into(),
    });
  }
  entries.sort_by(|a, b| a.name.cmp(&b.name));
  let truncated = entries.len() > cap;
  entries.truncate(cap);
  Ok(WorkspaceDirListing { entries, truncated })
}

/// Select a workspace file in Finder (or the platform's file manager). The
/// path is checked exactly like a write, so a card can never reveal anything
/// outside its session's workspace.
#[tauri::command]
fn reveal_workspace_file(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  path: String,
) -> Result<(), String> {
  let dir = workspace_dir(&app, &agent, &session)?;
  let relative = workspace_relative(&path)?;
  let target = dir.join(&relative);
  let meta = fs::symlink_metadata(&target).map_err(|e| e.to_string())?;
  if !meta.is_file() {
    return Err("workspace path is not a file".into());
  }
  ensure_inside(&dir, &target)?;
  tauri_plugin_opener::reveal_item_in_dir(&target).map_err(|e| e.to_string())
}

fn git_open(dir: &Path) -> Result<git2::Repository, String> {
  if !dir.join(".git").exists() {
    let repo = git2::Repository::init(dir).map_err(|e| e.to_string())?;
    if let Ok(mut config) = repo.config() {
      let _ = config.set_str("user.name", "KatCPT");
      let _ = config.set_str("user.email", "katcpt@localhost");
    }
  }
  git2::Repository::open(dir).map_err(|e| e.to_string())
}

fn status_code(status: git2::Status) -> &'static str {
  if status.contains(git2::Status::CONFLICTED) {
    "UU"
  } else if status.contains(git2::Status::WT_NEW) && !status.contains(git2::Status::INDEX_NEW) {
    "??"
  } else {
    let index = if status.contains(git2::Status::INDEX_NEW) {
      'A'
    } else if status.contains(git2::Status::INDEX_MODIFIED) {
      'M'
    } else if status.contains(git2::Status::INDEX_DELETED) {
      'D'
    } else if status.contains(git2::Status::INDEX_RENAMED) {
      'R'
    } else if status.contains(git2::Status::INDEX_TYPECHANGE) {
      'T'
    } else {
      ' '
    };
    let worktree = if status.contains(git2::Status::WT_MODIFIED) {
      'M'
    } else if status.contains(git2::Status::WT_DELETED) {
      'D'
    } else if status.contains(git2::Status::WT_RENAMED) {
      'R'
    } else if status.contains(git2::Status::WT_TYPECHANGE) {
      'T'
    } else {
      ' '
    };
    // The caller formats the two columns; a static str cannot express both.
    match (index, worktree) {
      ('A', ' ') => "A ",
      ('M', ' ') => "M ",
      ('D', ' ') => "D ",
      ('R', ' ') => "R ",
      ('T', ' ') => "T ",
      (' ', 'M') => " M",
      (' ', 'D') => " D",
      (' ', 'R') => " R",
      (' ', 'T') => " T",
      _ => "  ",
    }
  }
}

fn git_status(repo: &git2::Repository) -> Result<String, String> {
  let mut options = git2::StatusOptions::new();
  options
    .include_untracked(true)
    .recurse_untracked_dirs(true)
    .include_ignored(false);
  let statuses = repo
    .statuses(Some(&mut options))
    .map_err(|e| e.to_string())?;
  let branch = repo
    .head()
    .ok()
    .and_then(|head| head.shorthand().ok().map(str::to_string))
    .unwrap_or_else(|| "main".into());
  let mut out = format!("## {branch}\n");
  let mut any = false;
  for entry in statuses.iter() {
    if let Ok(path) = entry.path() {
      any = true;
      out.push_str(&format!("{} {}\n", status_code(entry.status()), path));
    }
  }
  if !any {
    out.push_str("Working tree clean\n");
  }
  Ok(out)
}

fn git_diff(
  repo: &git2::Repository,
  paths: &[String],
  staged: bool,
) -> Result<String, String> {
  let mut options = git2::DiffOptions::new();
  for path in paths {
    options.pathspec(path);
  }
  let index = repo.index().map_err(|e| e.to_string())?;
  let diff = if staged {
    let head_tree = match repo.head() {
      Ok(head) => Some(head.peel_to_tree().map_err(|e| e.to_string())?),
      Err(_) => None,
    };
    repo.diff_tree_to_index(head_tree.as_ref(), Some(&index), Some(&mut options))
  } else {
    repo.diff_index_to_workdir(Some(&index), Some(&mut options))
  }
  .map_err(|e| e.to_string())?;

  let mut out = String::new();
  diff
    .print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
      if matches!(line.origin(), '+' | '-' | ' ') {
        out.push(line.origin());
      }
      if let Ok(text) = std::str::from_utf8(line.content()) {
        out.push_str(text);
      }
      true
    })
    .map_err(|e| e.to_string())?;
  if out.is_empty() {
    return Ok("No changes.\n".into());
  }
  Ok(out)
}

fn git_log(repo: &git2::Repository, limit: u32) -> Result<String, String> {
  let mut walk = repo.revwalk().map_err(|e| e.to_string())?;
  if walk.push_head().is_err() {
    return Ok("No commits yet.\n".into());
  }
  let _ = walk.set_sorting(git2::Sort::TIME | git2::Sort::TOPOLOGICAL);
  let mut out = String::new();
  for oid in walk.take(limit as usize) {
    let oid = oid.map_err(|e| e.to_string())?;
    let commit = repo.find_commit(oid).map_err(|e| e.to_string())?;
    let text = oid.to_string();
    let short = &text[..7.min(text.len())];
    let summary = commit.summary().ok().flatten().unwrap_or("");
    out.push_str(&format!("{short} {summary}\n"));
  }
  if out.is_empty() {
    out.push_str("No commits yet.\n");
  }
  Ok(out)
}

fn git_commit(
  repo: &git2::Repository,
  dir: &Path,
  paths: &[String],
  message: &str,
) -> Result<String, String> {
  let mut index = repo.index().map_err(|e| e.to_string())?;
  if paths.is_empty() {
    index
      .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
      .map_err(|e| e.to_string())?;
    index
      .update_all(["*"], None)
      .map_err(|e| e.to_string())?;
  } else {
    for path in paths {
      let target = dir.join(path);
      if target.exists() {
        index
          .add_path(Path::new(path))
          .map_err(|e| e.to_string())?;
      } else {
        index
          .remove_path(Path::new(path))
          .map_err(|e| e.to_string())?;
      }
    }
  }
  index.write().map_err(|e| e.to_string())?;
  let tree_id = index.write_tree().map_err(|e| e.to_string())?;
  let tree = repo.find_tree(tree_id).map_err(|e| e.to_string())?;
  if tree.len() == 0 {
    return Ok("Nothing to commit.\n".into());
  }
  let parent = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
  if let Some(parent) = &parent {
    if parent.tree_id() == tree_id {
      return Ok("Nothing to commit.\n".into());
    }
  }
  let signature =
    git2::Signature::now("KatCPT", "katcpt@localhost").map_err(|e| e.to_string())?;
  let parents: Vec<&git2::Commit> = parent.iter().collect();
  let message = if message.trim().is_empty() {
    "Update workspace"
  } else {
    message.trim()
  };
  let oid = repo
    .commit(
      Some("HEAD"),
      &signature,
      &signature,
      message,
      &tree,
      &parents,
    )
    .map_err(|e| e.to_string())?;
  let text = oid.to_string();
  let short = &text[..7.min(text.len())];
  Ok(format!("{short} {message}\n"))
}

fn git_restore(
  repo: &git2::Repository,
  dir: &Path,
  paths: &[String],
  revision: &str,
) -> Result<String, String> {
  let revision = if revision.trim().is_empty() {
    "HEAD"
  } else {
    revision.trim()
  };
  let object = repo
    .revparse_single(revision)
    .map_err(|e| e.to_string())?;
  let commit = object.peel_to_commit().map_err(|e| e.to_string())?;
  let tree = commit.tree().map_err(|e| e.to_string())?;

  if paths.is_empty() {
    let mut builder = git2::build::CheckoutBuilder::new();
    builder.force();
    repo.checkout_tree(commit.as_object(), Some(&mut builder))
      .map_err(|e| e.to_string())?;
    repo.reset_default(Some(commit.as_object()), ["*"])
      .map_err(|e| e.to_string())?;
    return Ok(format!("Restored the workspace to {revision}.\n"));
  }

  let mut builder = git2::build::CheckoutBuilder::new();
  builder.force();
  let mut checkout = false;
  for path in paths {
    if tree.get_path(Path::new(path)).is_ok() {
      checkout = true;
      builder.path(path);
    } else {
      let target = dir.join(path);
      if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
      } else if target.is_file() {
        fs::remove_file(&target).map_err(|e| e.to_string())?;
      }
    }
  }
  if checkout {
    repo.checkout_tree(commit.as_object(), Some(&mut builder))
      .map_err(|e| e.to_string())?;
  }
  repo.reset_default(
    Some(commit.as_object()),
    paths.iter().map(String::as_str),
  )
  .map_err(|e| e.to_string())?;
  Ok(format!("Restored {} path(s) to {revision}.\n", paths.len()))
}

fn truncate_output(text: String, limit: usize) -> String {
  if text.len() <= limit {
    return text;
  }
  let mut end = limit;
  while end > 0 && !text.is_char_boundary(end) {
    end -= 1;
  }
  format!("{}\n… output truncated …\n", &text[..end])
}

/// Model-facing git support for one conversation's workspace. The model picks
/// an action; the argv never comes from the model, and every path is checked
/// against the workspace before libgit2 sees it.
#[tauri::command]
fn workspace_git(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  action: String,
  message: String,
  paths: Vec<String>,
  staged: bool,
  limit: u32,
  revision: String,
) -> Result<String, String> {
  let dir = ensure_workspace(&app, &agent, &session)?;
  for path in &paths {
    workspace_relative(path)?;
  }
  let repo = git_open(&dir)?;
  let text = match action.as_str() {
    "status" => git_status(&repo)?,
    "diff" => git_diff(&repo, &paths, staged)?,
    "log" => git_log(
      &repo,
      if limit == 0 { 20 } else { limit.clamp(1, 100) },
    )?,
    "commit" => git_commit(&repo, &dir, &paths, &message)?,
    "restore" => git_restore(&repo, &dir, &paths, &revision)?,
    other => return Err(format!("unknown git action: {other}")),
  };
  Ok(truncate_output(text, GIT_OUTPUT_LIMIT))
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

/// Per-window agent ownership. Each chat window picks its own agent; the
/// last focused window's agent is what Preferences → This Agent edits and
/// what a picker looks for before switching the current window.
#[derive(Default)]
struct ChatAgentState {
  agents: HashMap<String, String>,
  /// Focus order per window; the highest value is the most recent window.
  focus: HashMap<String, u64>,
  order: u64,
  last: Option<String>,
}
struct ChatAgents(Mutex<ChatAgentState>);

fn emit_active_chat_agent(app: &tauri::AppHandle, agent: &str) {
  let _ = app.emit("katcpt:active-chat-agent", agent);
}

fn most_recent(guard: &ChatAgentState) -> Option<String> {
  guard
    .agents
    .keys()
    .max_by_key(|label| guard.focus.get(*label).copied().unwrap_or(0))
    .cloned()
}

/// Mark a window as the most recently focused one.
fn touch_label(guard: &mut ChatAgentState, label: &str) {
  guard.order += 1;
  let order = guard.order;
  guard.focus.insert(label.to_string(), order);
}

#[tauri::command]
fn set_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  label: String,
  agent: String,
) {
  let emit = {
    let Ok(mut guard) = state.0.lock() else {
      return;
    };
    guard.agents.insert(label.clone(), agent.clone());
    // A newly created window registers before it is focused; only the launch
    // window claims the "last" slot on registration by default.
    if guard.last.as_deref() == Some(&label) || guard.last.is_none() {
      touch_label(&mut guard, &label);
      guard.last = Some(label);
      true
    } else {
      false
    }
  };
  if emit {
    emit_active_chat_agent(&app, &agent);
  }
}

#[tauri::command]
fn touch_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  label: String,
) {
  let agent = {
    let Ok(mut guard) = state.0.lock() else {
      return;
    };
    let Some(agent) = guard.agents.get(&label).cloned() else {
      return;
    };
    touch_label(&mut guard, &label);
    guard.last = Some(label);
    agent
  };
  emit_active_chat_agent(&app, &agent);
}

/// Focus an existing window for the agent. Returns false when no window owns
/// it, which tells the caller to switch the current window instead.
#[tauri::command]
fn focus_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  agent: String,
) -> bool {
  let label = {
    let Ok(mut guard) = state.0.lock() else {
      return false;
    };
    let mut labels: Vec<String> = guard
      .agents
      .iter()
      .filter(|(_, owned)| *owned == &agent)
      .map(|(label, _)| label.clone())
      .collect();
    labels.sort_by_key(|label| std::cmp::Reverse(guard.focus.get(label).copied().unwrap_or(0)));
    let mut found = None;
    for label in labels {
      if app.get_webview_window(&label).is_some() {
        found = Some(label);
        break;
      }
      guard.agents.remove(&label);
      guard.focus.remove(&label);
    }
    let Some(label) = found else {
      return false;
    };
    touch_label(&mut guard, &label);
    guard.last = Some(label.clone());
    label
  };
  if let Some(window) = app.get_webview_window(&label) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
  emit_active_chat_agent(&app, &agent);
  true
}

/// Preferences picked an agent with no window to focus. Move the last
/// focused chat window to it; the window applies the change locally.
#[tauri::command]
fn switch_last_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  agent: String,
) -> bool {
  let label = {
    let Ok(mut guard) = state.0.lock() else {
      return false;
    };
    if let Some(stale) = guard.last.clone() {
      if app.get_webview_window(&stale).is_none() {
        guard.agents.remove(&stale);
        guard.focus.remove(&stale);
        guard.last = most_recent(&guard);
      }
    }
    let Some(label) = guard.last.clone() else {
      return false;
    };
    guard.agents.insert(label.clone(), agent.clone());
    touch_label(&mut guard, &label);
    guard.last = Some(label.clone());
    label
  };
  let _ = app.emit_to(label, "katcpt:switch-agent", agent.clone());
  emit_active_chat_agent(&app, &agent);
  true
}

#[tauri::command]
fn last_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
) -> Option<String> {
  let Ok(mut guard) = state.0.lock() else {
    return None;
  };
  if let Some(stale) = guard.last.clone() {
    if app.get_webview_window(&stale).is_none() {
      guard.agents.remove(&stale);
      guard.focus.remove(&stale);
      guard.last = most_recent(&guard);
    }
  }
  let label = guard.last.clone()?;
  guard.agents.get(&label).cloned()
}

/// One run per session at a time. Two chat windows on the same session would
/// otherwise append two transcripts at the same head and fork the history.
/// The timestamp lets a crashed webview's claim expire instead of locking the
/// session until the app exits.
struct SessionRuns(Mutex<HashMap<String, std::time::Instant>>);
const SESSION_RUN_TTL: std::time::Duration = std::time::Duration::from_secs(30 * 60);

#[tauri::command]
fn claim_session_run(state: tauri::State<SessionRuns>, key: String) -> bool {
  let Ok(mut runs) = state.0.lock() else {
    return false;
  };
  if let Some(started) = runs.get(&key) {
    if started.elapsed() < SESSION_RUN_TTL {
      return false;
    }
  }
  runs.insert(key, std::time::Instant::now());
  true
}

#[tauri::command]
fn release_session_run(state: tauri::State<SessionRuns>, key: String) {
  if let Ok(mut runs) = state.0.lock() {
    runs.remove(&key);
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

/// A stored key never leaves Rust in full. The settings field gets a hint that
/// keeps a recognizable prefix and the last two characters; short secrets
/// expose nothing.
fn mask_secret(secret: &str) -> String {
  let chars: Vec<char> = secret.chars().collect();
  if chars.len() < 11 {
    return "••••".to_string();
  }
  let prefix_len = chars
    .iter()
    .take(8)
    .position(|c| *c == '-' || *c == '_')
    .map(|index| index + 1)
    .unwrap_or(4);
  let prefix: String = chars.iter().take(prefix_len).collect();
  let tail: String = chars.iter().skip(chars.len() - 2).collect();
  format!("{prefix}…{tail}")
}

/// The key field only needs to know whether a key is stored.
#[tauri::command(async)]
fn has_secret(reference: String) -> Result<bool, String> {
  safe_name(&reference)?;
  read_secret(&reference).map(|value| value.is_some())
}

/// A masked prefix + tail for the settings field. The full key stays in Rust.
#[tauri::command(async)]
fn secret_hint(reference: String) -> Result<Option<String>, String> {
  safe_name(&reference)?;
  Ok(read_secret(&reference)?.map(|value| mask_secret(&value)))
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

/// The GitHub connector is CLI-first: every call runs the user's own `gh`.
/// The read-only guarantee comes from the fine-grained token GitHub issued,
/// not from a command list here, so a write fails at the API. The runner also
/// gives gh a private config directory, so aliases and extensions cannot turn
/// a model call into local shell work.
struct GhRun {
  success: bool,
  stdout: String,
  stderr: String,
  timed_out: bool,
}

#[derive(serde::Serialize)]
struct GithubCliStatus {
  /// Whether `gh` was found.
  cli: bool,
  path: Option<String>,
  version: Option<String>,
  connected: bool,
  login: Option<String>,
  error: Option<String>,
}

/// GUI apps do not inherit the user's shell PATH; check the usual install
/// locations after PATH, and honour GH_PATH for custom setups.
fn gh_binary() -> Option<PathBuf> {
  if let Some(path) = std::env::var_os("GH_PATH") {
    let path = PathBuf::from(path);
    if path.is_file() {
      return Some(path);
    }
  }
  let name = if cfg!(windows) { "gh.exe" } else { "gh" };
  let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
    .map(|path| std::env::split_paths(&path).collect())
    .unwrap_or_default();
  for dir in [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/opt/local/bin",
  ] {
    dirs.push(PathBuf::from(dir));
  }
  if let Some(home) = std::env::var_os("HOME") {
    let home = PathBuf::from(home);
    dirs.push(home.join(".local/bin"));
    dirs.push(home.join("bin"));
  }
  dirs
    .into_iter()
    .map(|dir| dir.join(name))
    .find(|path| path.is_file())
}

fn gh_failure(run: &GhRun) -> String {
  let text = if !run.stderr.trim().is_empty() {
    run.stderr.trim()
  } else {
    run.stdout.trim()
  };
  if text.is_empty() {
    "gh failed.".to_string()
  } else {
    truncate_output(text.to_string(), GH_OUTPUT_LIMIT)
  }
}

fn gh_version(text: &str) -> Option<String> {
  let version = text.lines().next()?.split_whitespace().nth(2)?;
  version
    .starts_with(|c: char| c.is_ascii_digit())
    .then(|| version.to_string())
}

/// Run one gh command with output on disk rather than in pipes: a large
/// response cannot fill a pipe and deadlock the wait, and the timeout still
/// applies. The token rides only in the child's environment.
fn run_gh(
  app: &tauri::AppHandle,
  token: Option<&str>,
  args: &[String],
  timeout_ms: u64,
) -> Result<GhRun, String> {
  let gh = gh_binary()
    .ok_or("GitHub CLI (gh) was not found; install it from https://cli.github.com.")?;
  let base = data_dir(app)?.join("connect").join("gh");
  let config = base.join("config");
  let work = base.join("work");
  fs::create_dir_all(&config).map_err(|e| e.to_string())?;
  fs::create_dir_all(&work).map_err(|e| e.to_string())?;

  static RUN: AtomicU64 = AtomicU64::new(0);
  let seq = RUN.fetch_add(1, Ordering::Relaxed);
  let stamp = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|duration| duration.as_nanos())
    .unwrap_or(0);
  let out_path = base.join(format!("out-{}-{stamp}-{seq}.txt", std::process::id()));
  let err_path = base.join(format!("err-{}-{stamp}-{seq}.txt", std::process::id()));
  let out = fs::File::create(&out_path).map_err(|e| e.to_string())?;
  let err = fs::File::create(&err_path).map_err(|e| e.to_string())?;

  let mut command = std::process::Command::new(&gh);
  command
    .args(args)
    .current_dir(&work)
    .env("GH_CONFIG_DIR", &config)
    .env("GH_PAGER", "cat")
    .env("PAGER", "cat")
    .env("GH_PROMPT_DISABLED", "1")
    .env("GH_NO_UPDATE_NOTIFIER", "1")
    .env("GH_TELEMETRY", "false")
    .env("NO_COLOR", "1")
    .env("CLICOLOR", "0")
    .env("GIT_TERMINAL_PROMPT", "0")
    .env("GH_EDITOR", "true")
    .env("GIT_EDITOR", "true")
    .env("VISUAL", "true")
    .stdin(Stdio::null())
    .stdout(Stdio::from(out))
    .stderr(Stdio::from(err));
  if let Some(token) = token {
    command.env("GH_TOKEN", token);
  }

  let mut child = match command.spawn() {
    Ok(child) => child,
    Err(e) => {
      let _ = fs::remove_file(&out_path);
      let _ = fs::remove_file(&err_path);
      return Err(format!("Could not start gh: {e}"));
    }
  };
  let status = child
    .wait_timeout(std::time::Duration::from_millis(timeout_ms))
    .map_err(|e| e.to_string())?;
  let (success, timed_out) = match status {
    Some(status) => (status.success(), false),
    None => {
      let _ = child.kill();
      let _ = child.wait();
      (false, true)
    }
  };
  let stdout = fs::read(&out_path)
    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    .unwrap_or_default();
  let stderr = fs::read(&err_path)
    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    .unwrap_or_default();
  let _ = fs::remove_file(&out_path);
  let _ = fs::remove_file(&err_path);
  Ok(GhRun {
    success,
    stdout,
    stderr,
    timed_out,
  })
}

/// The Connect page: gh presence and version, plus the account behind the
/// stored token when there is one.
#[tauri::command(async)]
fn github_cli_status(
  app: tauri::AppHandle,
  reference: String,
) -> Result<GithubCliStatus, String> {
  safe_name(&reference)?;
  let mut status = GithubCliStatus {
    cli: false,
    path: None,
    version: None,
    connected: false,
    login: None,
    error: None,
  };
  let Some(gh) = gh_binary() else {
    return Ok(status);
  };
  status.cli = true;
  status.path = Some(gh.display().to_string());
  if let Ok(run) = run_gh(&app, None, &["--version".to_string()], 15_000) {
    if run.success {
      status.version = Some(
        gh_version(&run.stdout).unwrap_or_else(|| {
          run.stdout
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string()
        }),
      );
    }
  }

  let token = match read_secret(&reference) {
    Ok(token) => token,
    Err(e) => {
      status.error = Some(e);
      return Ok(status);
    }
  };
  let Some(token) = token else {
    return Ok(status);
  };
  let run = run_gh(
    &app,
    Some(&token),
    &[
      "api".to_string(),
      "user".to_string(),
      "--jq".to_string(),
      ".login".to_string(),
    ],
    20_000,
  )?;
  if run.timed_out {
    status.error = Some("gh timed out while checking the token.".to_string());
  } else if run.success {
    let login = run.stdout.trim();
    if login.is_empty() {
      status.error = Some("The token returned no account.".to_string());
    } else {
      status.connected = true;
      status.login = Some(login.lines().next().unwrap_or(login).to_string());
    }
  } else {
    status.error = Some(gh_failure(&run));
  }
  Ok(status)
}

/// Validate a token before storing it: the Connect form stays open with the
/// error instead of saving a token GitHub will reject.
#[tauri::command(async)]
fn github_cli_check(app: tauri::AppHandle, token: String) -> Result<String, String> {
  let token = token.trim();
  if token.is_empty() {
    return Err("Paste a fine-grained token first.".to_string());
  }
  let run = run_gh(
    &app,
    Some(token),
    &[
      "api".to_string(),
      "user".to_string(),
      "--jq".to_string(),
      ".login".to_string(),
    ],
    20_000,
  )?;
  if run.timed_out {
    return Err("GitHub did not answer in time.".to_string());
  }
  if !run.success {
    return Err(gh_failure(&run));
  }
  let login = run.stdout.trim();
  if login.is_empty() {
    return Err("The token returned no account.".to_string());
  }
  Ok(login.lines().next().unwrap_or(login).to_string())
}

/// The model-facing call. The arguments are gh's argv, never a shell string;
/// the token's own permissions are the read-only boundary.
#[tauri::command(async)]
fn github_cli(
  app: tauri::AppHandle,
  reference: String,
  args: Vec<String>,
) -> Result<String, String> {
  safe_name(&reference)?;
  if args.is_empty() {
    return Err(
      "Pass gh arguments, for example [\"repo\", \"view\", \"cli/cli\"].".to_string(),
    );
  }
  if args
    .iter()
    .any(|arg| arg.contains('\0') || arg.len() > 4096)
  {
    return Err("Invalid gh argument.".to_string());
  }
  let token = read_secret(&reference)?
    .ok_or("GitHub is not connected. Add a read-only token in Preferences → Connect.")?;
  let run = run_gh(&app, Some(&token), &args, GH_TOOL_TIMEOUT_MS)?;
  if run.timed_out {
    return Err(format!(
      "gh did not finish within {} seconds.",
      GH_TOOL_TIMEOUT_MS / 1000
    ));
  }
  let mut text = truncate_output(run.stdout.trim_end().to_string(), GH_OUTPUT_LIMIT);
  let stderr = run.stderr.trim();
  if !stderr.is_empty() {
    if !text.is_empty() {
      text.push('\n');
    }
    text.push_str(&truncate_output(stderr.to_string(), GH_OUTPUT_LIMIT));
  }
  if !run.success {
    return Err(if text.trim().is_empty() {
      "gh failed.".to_string()
    } else {
      text
    });
  }
  if text.trim().is_empty() {
    text = "(no output)".to_string();
  }
  Ok(text)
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
      remove_agent_file,
      remove_agent,
      rename_agent,
      list_sessions,
      load_session_file,
      save_session_file,
      append_session_file,
      remove_session_file,
      remove_session,
      sessions_size,
      workspace_snapshot,
      workspace_write,
      workspace_remove,
      workspace_read,
      workspace_stat,
      workspace_list_dir,
      reveal_workspace_file,
      workspace_git,
      list_legacy_sessions,
      load_legacy_session_file,
      move_legacy_session,
      load_pending_deletions,
      save_pending_deletions,
      remove_pending_deletions,
      load_model_catalog,
      save_model_catalog,
      append_run_trace,
      set_chat_agent,
      touch_chat_agent,
      focus_chat_agent,
      switch_last_chat_agent,
      last_chat_agent,
      claim_session_run,
      release_session_run,
      set_secret,
      has_secret,
      secret_hint,
      get_secret,
      remove_secret,
      github_cli_status,
      github_cli_check,
      github_cli
    ])
    .manage(SessionRuns(Mutex::new(HashMap::new())))
    .manage(ChatAgents(Mutex::new(ChatAgentState::default())))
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
      let state = app.state::<ChatAgents>();
      let label = window.label().to_string();
      let next = {
        let Ok(mut guard) = state.0.lock() else {
          return;
        };
        if guard.agents.remove(&label).is_none() {
          return;
        }
        guard.focus.remove(&label);
        if guard.last.as_deref() == Some(&label) {
          guard.last = most_recent(&guard);
        }
        guard
          .last
          .as_ref()
          .and_then(|last| guard.agents.get(last).cloned())
      };
      let _ = app.emit("katcpt:active-chat-agent", next);
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_, _| {});
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::time::{SystemTime, UNIX_EPOCH};

  fn temp_repo() -> (PathBuf, git2::Repository) {
    let stamp = SystemTime::now()
      .duration_since(UNIX_EPOCH)
      .map(|duration| duration.as_nanos())
      .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
      "katcpt-git-test-{}-{stamp}",
      std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    let repo = git_open(&dir).unwrap();
    (dir, repo)
  }

  #[test]
  fn key_hints_keep_a_prefix_and_last_two() {
    assert_eq!(mask_secret("sk-1234567890abcd"), "sk-…cd");
    assert_eq!(mask_secret("AIzaSy1234567890"), "AIza…90");
    assert_eq!(mask_secret("gsk_1234567890"), "gsk_…90");
    assert_eq!(mask_secret("short-key"), "••••");
  }

  #[test]
  fn most_recent_chat_moves_off_a_closed_window() {
    let mut state = ChatAgentState::default();
    state.agents.insert("main".into(), "alpha".into());
    touch_label(&mut state, "main");
    state.agents.insert("chat-1".into(), "beta".into());
    touch_label(&mut state, "chat-1");
    assert_eq!(most_recent(&state), Some("chat-1".to_string()));

    state.agents.remove("chat-1");
    state.focus.remove("chat-1");
    assert_eq!(most_recent(&state), Some("main".to_string()));
    assert_eq!(state.agents.get("main"), Some(&"alpha".to_string()));
  }

  #[test]
  fn workspace_paths_stay_inside() {
    assert!(workspace_relative("notes/a.txt").is_ok());
    assert!(workspace_relative("../escape").is_err());
    assert!(workspace_relative("/etc/passwd").is_err());
    assert!(workspace_relative(".git/config").is_err());
  }

  #[test]
  fn workspace_stats_report_missing_parents() {
    let stamp = SystemTime::now()
      .duration_since(UNIX_EPOCH)
      .map(|duration| duration.as_nanos())
      .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
      "katcpt-workspace-test-{}-{stamp}",
      std::process::id()
    ));
    fs::create_dir_all(dir.join("notes")).unwrap();

    assert!(workspace_missing_parents(&dir, &dir.join("notes/todo.md"))
      .unwrap()
      .is_empty());
    assert_eq!(
      workspace_missing_parents(&dir, &dir.join("new/deep/todo.md")).unwrap(),
      vec!["new".to_string(), "new/deep".to_string()]
    );

    fs::remove_dir_all(&dir).ok();
  }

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
  fn commits_diffs_logs_and_restores() {
    let (dir, repo) = temp_repo();
    fs::write(dir.join("a.txt"), "one").unwrap();
    assert!(git_commit(&repo, &dir, &[], "first").unwrap().contains("first"));
    assert!(git_status(&repo).unwrap().contains("Working tree clean"));

    fs::write(dir.join("a.txt"), "two").unwrap();
    assert!(git_status(&repo).unwrap().contains("a.txt"));
    let diff = git_diff(&repo, &[], false).unwrap();
    assert!(diff.contains("-one"));
    assert!(diff.contains("+two"));

    fs::write(dir.join("b.txt"), "new").unwrap();
    assert!(git_commit(&repo, &dir, &[], "second")
      .unwrap()
      .contains("second"));
    assert!(git_log(&repo, 10).unwrap().contains("second"));

    git_restore(&repo, &dir, &["b.txt".into()], "HEAD~1").unwrap();
    assert!(!dir.join("b.txt").exists());

    git_restore(&repo, &dir, &[], "HEAD~1").unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "one");

    fs::remove_dir_all(&dir).ok();
  }
}
