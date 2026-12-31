//! Shared sandboxed runner for connector CLIs (`gh`, `himalaya`, `gwscli`).
//! Captures stdout/stderr on disk (never a pipe that can fill and deadlock),
//! enforces a wall-clock deadline and cancellation flag, redacts secrets from
//! captured output, and cleans its per-invocation directory before returning.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) struct CliRun {
  pub success: bool,
  pub code: Option<i32>,
  pub stdout: String,
  pub stderr: String,
  pub timed_out: bool,
  pub cancelled: bool,
}

pub(crate) struct CliRunRequest<'a> {
  pub binary: &'a Path,
  pub args: &'a [String],
  /// Persistent app-data root that holds per-invocation `run-*` directories.
  pub base_dir: PathBuf,
  pub envs: Vec<(String, String)>,
  /// If set, point this environment variable at `scratch_dir`.
  pub scratch_env: Option<&'static str>,
  /// Caller-owned scratch directory shared across sequential runs (e.g.
  /// OAuth setup + login). Caller is responsible for deleting it afterwards.
  pub scratch_dir: Option<PathBuf>,
  /// Extra files written inside `scratch_dir` (0600 on Unix) before spawn.
  /// `{SCRATCH}` in `args` is replaced with the scratch directory path.
  pub extra_files: Vec<(String, String)>,
  pub stdin_bytes: Option<Vec<u8>>,
  pub timeout_ms: u64,
  pub redact: Vec<String>,
  pub cancel: Option<Arc<AtomicBool>>,
  pub on_stdout: Option<Box<dyn FnMut(&str, &Path) -> Result<(), String> + Send>>,
}

static RUN_SEQ: AtomicU64 = AtomicU64::new(0);

pub(crate) fn unique_suffix() -> String {
  let seq = RUN_SEQ.fetch_add(1, Ordering::Relaxed);
  let stamp = SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|duration| duration.as_nanos())
    .unwrap_or(0);
  format!("{}-{stamp}-{seq}", std::process::id())
}

/// GUI apps do not inherit the user's shell PATH; check PATH, usual install
/// locations and common per-user bin directories.
pub(crate) fn find_binary(
  name: &str,
  env_override: Option<&str>,
  extra_dirs: &[&str],
) -> Option<PathBuf> {
  if let Some(var) = env_override
    && let Some(path) = std::env::var_os(var)
  {
    let path = PathBuf::from(path);
    if path.is_file() {
      return Some(path);
    }
  }
  let binary_name = if cfg!(windows) {
    format!("{name}.exe")
  } else {
    name.to_string()
  };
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
  for dir in extra_dirs {
    dirs.push(PathBuf::from(dir));
  }
  if let Some(home) = std::env::var_os("HOME") {
    let home = PathBuf::from(home);
    dirs.push(home.join(".local/bin"));
    dirs.push(home.join("bin"));
  }
  dirs
    .into_iter()
    .map(|dir| dir.join(&binary_name))
    .find(|path| path.is_file())
}

pub(crate) fn redact_token(text: &str, token: Option<&str>) -> String {
  match token.filter(|token| !token.is_empty()) {
    Some(token) => text.replace(token, "[redacted]"),
    None => text.to_string(),
  }
}

pub(crate) fn redact_secrets(text: &str, secrets: &[String]) -> String {
  secrets
    .iter()
    .filter(|secret| !secret.is_empty())
    .fold(text.to_string(), |acc, secret| acc.replace(secret, "[redacted]"))
}

fn write_private(path: &Path, content: &[u8]) -> Result<(), String> {
  let mut options = fs::OpenOptions::new();
  options.create_new(true).write(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  let mut file = options.open(path).map_err(|e| e.to_string())?;
  file.write_all(content).map_err(|e| e.to_string())?;
  file.flush().map_err(|e| e.to_string())
}

fn clean_child(child: &mut std::process::Child) {
  let _ = child.kill();
  let _ = child.wait();
}

pub(crate) fn run_cli(mut request: CliRunRequest<'_>) -> Result<CliRun, String> {
  fs::create_dir_all(&request.base_dir).map_err(|e| e.to_string())?;
  let run_dir = request
    .base_dir
    .join(format!("run-{}", unique_suffix()));
  let work_dir = run_dir.join("work");
  fs::create_dir_all(&work_dir).map_err(|e| e.to_string())?;

  let scratch_dir = request
    .scratch_dir
    .clone()
    .unwrap_or_else(|| run_dir.join("scratch"));
  if let Err(e) = fs::create_dir_all(&scratch_dir) {
    let _ = fs::remove_dir_all(&run_dir);
    return Err(e.to_string());
  }
  let scratch_text = scratch_dir.to_string_lossy().into_owned();

  for (name, content) in &request.extra_files {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == ".." {
      let _ = fs::remove_dir_all(&run_dir);
      return Err("Invalid temporary file name.".to_string());
    }
    if let Err(e) = write_private(&scratch_dir.join(name), content.as_bytes()) {
      let _ = fs::remove_dir_all(&run_dir);
      return Err(e);
    }
  }

  let out_path = run_dir.join("stdout.txt");
  let err_path = run_dir.join("stderr.txt");
  let cleanup = || {
    let _ = fs::remove_dir_all(&run_dir);
  };

  let out = match fs::File::create(&out_path) {
    Ok(out) => out,
    Err(e) => {
      cleanup();
      return Err(e.to_string());
    }
  };
  let err = match fs::File::create(&err_path) {
    Ok(err) => err,
    Err(e) => {
      cleanup();
      return Err(e.to_string());
    }
  };

  let resolved_args: Vec<String> = request
    .args
    .iter()
    .map(|arg| arg.replace("{SCRATCH}", &scratch_text))
    .collect();

  let mut command = std::process::Command::new(request.binary);
  command
    .args(&resolved_args)
    .current_dir(&work_dir)
    .env("NO_COLOR", "1")
    .env("CLICOLOR", "0")
    .stdout(Stdio::from(out))
    .stderr(Stdio::from(err));
  if request.stdin_bytes.is_some() {
    command.stdin(Stdio::piped());
  } else {
    command.stdin(Stdio::null());
  }
  for (key, value) in &request.envs {
    command.env(key, value.replace("{SCRATCH}", &scratch_text));
  }
  if let Some(key) = request.scratch_env {
    command.env(key, &scratch_dir);
  }

  let mut child = match command.spawn() {
    Ok(child) => child,
    Err(e) => {
      cleanup();
      return Err(format!(
        "Could not start {}: {e}",
        request
          .binary
          .file_name()
          .map(|name| name.to_string_lossy())
          .unwrap_or_default()
      ));
    }
  };

  if let Some(bytes) = request.stdin_bytes
    && let Some(mut stdin) = child.stdin.take()
  {
    if let Err(e) = stdin.write_all(&bytes) {
      clean_child(&mut child);
      cleanup();
      return Err(format!("Could not write to CLI stdin: {e}"));
    }
  }

  let deadline = Instant::now() + Duration::from_millis(request.timeout_ms);
  let mut timed_out = false;
  let mut cancelled = false;
  let status = loop {
    match child.try_wait() {
      Ok(Some(status)) => break Some(status),
      Ok(None) => {}
      Err(e) => {
        clean_child(&mut child);
        cleanup();
        return Err(format!("Could not wait for CLI: {e}"));
      }
    }
    if request
      .cancel
      .as_ref()
      .is_some_and(|flag| flag.load(Ordering::Relaxed))
    {
      clean_child(&mut child);
      cancelled = true;
      break None;
    }
    if Instant::now() >= deadline {
      clean_child(&mut child);
      timed_out = true;
      break None;
    }
    if let Some(callback) = request.on_stdout.as_deref_mut() {
      let current = fs::read_to_string(&out_path).unwrap_or_default();
      if let Err(message) = callback(&current, &scratch_dir) {
        clean_child(&mut child);
        cleanup();
        return Err(message);
      }
    }
    std::thread::sleep(Duration::from_millis(150));
  };

  let stdout_raw = fs::read(&out_path)
    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    .unwrap_or_default();
  let stderr_raw = fs::read(&err_path)
    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    .unwrap_or_default();
  cleanup();

  Ok(CliRun {
    success: status.as_ref().is_some_and(|s| s.success()),
    code: status.as_ref().and_then(|s| s.code()),
    stdout: redact_secrets(&stdout_raw, &request.redact),
    stderr: redact_secrets(&stderr_raw, &request.redact),
    timed_out,
    cancelled,
  })
}
