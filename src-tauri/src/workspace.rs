//! The session workspace: the files a conversation's Python runs and its
//! file tools read and edit, with the path guards that keep every access
//! inside the session's own folder.

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::session_dir;

const WORKSPACE_DIR: &str = "workspace";
const WORKSPACE_SNAPSHOT_LIMIT: u64 = 16 * 1024 * 1024;
const WORKSPACE_FILE_LIMIT: u64 = 8 * 1024 * 1024;

#[derive(serde::Serialize)]
pub(crate) struct WorkspaceFile {
  path: String,
  data: String,
}

#[derive(serde::Serialize)]
pub(crate) struct WorkspaceSnapshot {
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
pub(crate) fn workspace_relative(value: &str) -> Result<PathBuf, String> {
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
pub(crate) struct WorkspaceStat {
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

pub(crate) fn ensure_workspace(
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
pub(crate) fn workspace_snapshot(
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
pub(crate) fn workspace_write(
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
pub(crate) fn workspace_remove(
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
pub(crate) fn workspace_read(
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
pub(crate) fn workspace_stat(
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
pub(crate) struct WorkspaceDirEntry {
  name: String,
  kind: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceDirListing {
  entries: Vec<WorkspaceDirEntry>,
  truncated: bool,
}

/// The direct children of one workspace folder, sorted, with symlinks and
/// app-managed folders left out. Used by the file tool's directory read.
#[tauri::command]
pub(crate) fn workspace_list_dir(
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
pub(crate) fn reveal_workspace_file(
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

#[cfg(test)]
mod tests {
  use super::*;
  use std::time::{SystemTime, UNIX_EPOCH};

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
}
