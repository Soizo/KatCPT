//! The GitHub connector: every call runs the user's own `gh` CLI in a
//! private config directory, with the stored read-only token riding only in
//! the child's environment.

use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};

use wait_timeout::ChildExt;

use crate::git::truncate_output;
use crate::secrets::read_secret;
use crate::{data_dir, safe_name};

/// The model's GitHub connector: a fixed ceiling so a slow request cannot hang
/// a run, and a cap so a huge issue list cannot flood the transcript.
const GH_TOOL_TIMEOUT_MS: u64 = 60_000;
const GH_OUTPUT_LIMIT: usize = 32_000;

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
pub(crate) struct GithubCliStatus {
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
pub(crate) fn github_cli_status(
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

  let token = match read_secret(&app, &reference) {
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
pub(crate) fn github_cli_check(app: tauri::AppHandle, token: String) -> Result<String, String> {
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
pub(crate) fn github_cli(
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
  let token = read_secret(&app, &reference)?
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
