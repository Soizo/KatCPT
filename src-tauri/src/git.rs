//! git2 operations on the session workspace: status, diff, log, commit and
//! restore behind the model-facing `workspace_git` command.

use std::fs;
use std::path::Path;

use crate::workspace::{ensure_workspace, workspace_relative};

const GIT_OUTPUT_LIMIT: usize = 60_000;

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

pub(crate) fn truncate_output(text: String, limit: usize) -> String {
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
pub(crate) fn workspace_git(
  app: tauri::AppHandle,
  agent: String,
  session: String,
  action: String,
  message: String,
  paths: Vec<String>,
  staged: bool,
  limit: u32,
  revision: String,
  profile: Option<String>,
) -> Result<String, String> {
  let dir = ensure_workspace(&app, &profile, &agent, &session)?;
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

#[cfg(test)]
mod tests {
  use super::*;
  use std::path::PathBuf;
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
