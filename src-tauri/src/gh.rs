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
const GH_QUERY_LIMIT: usize = 1000;
const GH_DEFAULT_LIMIT: u32 = 20;

const REPO_JSON_FIELDS: &str = "nameWithOwner,description,url,isPrivate,defaultBranchRef,primaryLanguage,stargazerCount,forkCount,licenseInfo,updatedAt";
const ISSUE_LIST_JSON_FIELDS: &str = "number,title,state,labels,author,createdAt,updatedAt,url";
const ISSUE_VIEW_JSON_FIELDS: &str =
  "number,title,body,state,labels,author,assignees,milestone,createdAt,updatedAt,url";
const PR_LIST_JSON_FIELDS: &str =
  "number,title,state,isDraft,author,headRefName,baseRefName,createdAt,updatedAt,url";
const PR_VIEW_JSON_FIELDS: &str = "number,title,body,state,isDraft,author,baseRefName,headRefName,additions,deletions,changedFiles,mergeable,reviewDecision,createdAt,updatedAt,url";
const SEARCH_REPOS_JSON_FIELDS: &str =
  "fullName,description,url,language,stargazersCount,forksCount,isPrivate,updatedAt";
const SEARCH_ISSUES_JSON_FIELDS: &str = "number,title,state,url,repository,author,labels,updatedAt";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GithubAction {
  RepoView,
  IssueList,
  IssueView,
  PrList,
  PrView,
  PrDiff,
  SearchRepos,
  SearchIssues,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GithubState {
  Open,
  Closed,
  All,
}

impl GithubState {
  fn as_str(self) -> &'static str {
    match self {
      Self::Open => "open",
      Self::Closed => "closed",
      Self::All => "all",
    }
  }
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GithubCliInput {
  pub action: GithubAction,
  pub repo: Option<String>,
  pub number: Option<u64>,
  pub query: Option<String>,
  pub limit: Option<u32>,
  pub state: Option<GithubState>,
}

/// Fixed structured actions are the read-only boundary; the token only
/// controls which repositories GitHub lets those reads see.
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
  dirs.into_iter()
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

fn redact_token(text: &str, token: Option<&str>) -> String {
  match token.filter(|token| !token.is_empty()) {
    Some(token) => text.replace(token, "[redacted]"),
    None => text.to_string(),
  }
}

/// Run one gh command with output on disk rather than in pipes: a large
/// response cannot fill a pipe and deadlock the wait, and the timeout still
/// applies. Each call gets its own GH_CONFIG_DIR so gh-written state never
/// survives into another call. The token rides only in the child's environment
/// and is redacted from captured output before any caller sees it.
fn run_gh(
  app: &tauri::AppHandle,
  token: Option<&str>,
  args: &[String],
  timeout_ms: u64,
) -> Result<GhRun, String> {
  let gh = gh_binary()
    .ok_or("GitHub CLI (gh) was not found; install it from https://cli.github.com.")?;
  let base = data_dir(app)?.join("connect").join("gh");
  let work = base.join("work");
  fs::create_dir_all(&work).map_err(|e| e.to_string())?;

  static RUN: AtomicU64 = AtomicU64::new(0);
  let seq = RUN.fetch_add(1, Ordering::Relaxed);
  let stamp = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|duration| duration.as_nanos())
    .unwrap_or(0);
  let run_id = format!("{}-{stamp}-{seq}", std::process::id());
  let config = base.join(format!("config-{run_id}"));
  let out_path = base.join(format!("out-{run_id}.txt"));
  let err_path = base.join(format!("err-{run_id}.txt"));
  let cleanup = || {
    let _ = fs::remove_dir_all(&config);
    let _ = fs::remove_file(&out_path);
    let _ = fs::remove_file(&err_path);
  };
  if let Err(e) = fs::create_dir_all(&config) {
    cleanup();
    return Err(e.to_string());
  }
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
      cleanup();
      return Err(format!("Could not start gh: {e}"));
    }
  };
  let status = match child.wait_timeout(std::time::Duration::from_millis(timeout_ms)) {
    Ok(status) => status,
    Err(e) => {
      let _ = child.kill();
      let _ = child.wait();
      cleanup();
      return Err(format!("Could not wait for gh: {e}"));
    }
  };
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
  cleanup();
  Ok(GhRun {
    success,
    stdout: redact_token(&stdout, token),
    stderr: redact_token(&stderr, token),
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
        gh_version(&run.stdout)
          .unwrap_or_else(|| run.stdout.lines().next().unwrap_or("").trim().to_string()),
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

fn validate_repo(repo: &str) -> Result<(), String> {
  if repo.len() > 201 || !repo.is_ascii() || repo.matches('/').count() != 1 {
    return Err("repo must be an ASCII owner/name pair with one slash.".to_string());
  }
  let (owner, name) = repo
    .split_once('/')
    .ok_or("repo must be an ASCII owner/name pair with one slash.")?;
  let valid_owner = !owner.is_empty()
    && owner.len() <= 100
    && !owner.starts_with('-')
    && !owner.ends_with('-')
    && owner
      .bytes()
      .all(|b| b.is_ascii_alphanumeric() || b == b'-');
  let valid_name = !name.is_empty()
    && name.len() <= 100
    && name != "."
    && name != ".."
    && !name.starts_with('-')
    && name
      .bytes()
      .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'));
  if valid_owner && valid_name {
    Ok(())
  } else {
    Err(
      "Invalid repo; expected owner/name in ASCII letters, digits, '.', '_' or '-'."
        .to_string(),
    )
  }
}

fn required_repo(input: &GithubCliInput) -> Result<&str, String> {
  let repo = input
    .repo
    .as_deref()
    .ok_or("repo is required for repository actions (owner/name).")?;
  validate_repo(repo)?;
  Ok(repo)
}

fn required_number(input: &GithubCliInput) -> Result<String, String> {
  let number = input
    .number
    .ok_or("number is required for issue_view, pr_view and pr_diff (positive integer).")?;
  if number == 0 || number > i64::MAX as u64 {
    return Err("number must be a positive integer.".to_string());
  }
  Ok(number.to_string())
}

fn checked_limit(input: &GithubCliInput) -> Result<String, String> {
  let limit = input.limit.unwrap_or(GH_DEFAULT_LIMIT);
  if !(1..=100).contains(&limit) {
    return Err("limit must be between 1 and 100.".to_string());
  }
  Ok(limit.to_string())
}

fn required_query(input: &GithubCliInput) -> Result<String, String> {
  let query = input
    .query
    .as_deref()
    .ok_or("query is required for search actions.")?
    .trim();
  if query.is_empty() {
    return Err("query must not be empty.".to_string());
  }
  if query.len() > GH_QUERY_LIMIT || query.contains('\0') {
    return Err(format!(
      "query must be at most {GH_QUERY_LIMIT} bytes and contain no NUL bytes."
    ));
  }
  Ok(query.to_string())
}

fn unsupported(condition: bool, message: &str) -> Result<(), String> {
  if condition {
    Err(message.to_string())
  } else {
    Ok(())
  }
}

/// Build gh argv solely from validated structured fields. Flags always precede
/// `--` for search so even a query starting with `--` stays positional.
fn github_tool_argv(input: &GithubCliInput) -> Result<Vec<String>, String> {
  let s = |value: &str| value.to_string();
  match input.action {
    GithubAction::RepoView => {
      let repo = required_repo(input)?;
      unsupported(
        input.number.is_some()
          || input.query.is_some()
          || input.limit.is_some()
          || input.state.is_some(),
        "repo_view accepts only repo; number, query, limit and state are not supported.",
      )?;
      Ok(vec![
        s("repo"),
        s("view"),
        s(repo),
        s("--json"),
        s(REPO_JSON_FIELDS),
      ])
    }
    GithubAction::IssueList | GithubAction::PrList => {
      let repo = required_repo(input)?;
      let limit = checked_limit(input)?;
      unsupported(
        input.number.is_some() || input.query.is_some(),
        "issue_list and pr_list do not accept number or query.",
      )?;
      let (group, fields) = if input.action == GithubAction::IssueList {
        ("issue", ISSUE_LIST_JSON_FIELDS)
      } else {
        ("pr", PR_LIST_JSON_FIELDS)
      };
      Ok(vec![
        s(group),
        s("list"),
        s("--repo"),
        s(repo),
        s("--state"),
        s(input.state.unwrap_or(GithubState::Open).as_str()),
        s("--limit"),
        limit,
        s("--json"),
        s(fields),
      ])
    }
    GithubAction::IssueView | GithubAction::PrView | GithubAction::PrDiff => {
      let repo = required_repo(input)?;
      let number = required_number(input)?;
      unsupported(
        input.query.is_some() || input.limit.is_some() || input.state.is_some(),
        "issue_view, pr_view and pr_diff do not accept query, limit or state.",
      )?;
      if input.action == GithubAction::PrDiff {
        return Ok(vec![
          s("pr"),
          s("diff"),
          number,
          s("--repo"),
          s(repo),
          s("--color"),
          s("never"),
        ]);
      }
      let (group, fields) = if input.action == GithubAction::IssueView {
        ("issue", ISSUE_VIEW_JSON_FIELDS)
      } else {
        ("pr", PR_VIEW_JSON_FIELDS)
      };
      Ok(vec![
        s(group),
        s("view"),
        number,
        s("--repo"),
        s(repo),
        s("--json"),
        s(fields),
      ])
    }
    GithubAction::SearchRepos => {
      let query = required_query(input)?;
      let limit = checked_limit(input)?;
      unsupported(
        input.repo.is_some() || input.number.is_some() || input.state.is_some(),
        "search_repos accepts only query and limit.",
      )?;
      Ok(vec![
        s("search"),
        s("repos"),
        s("--limit"),
        limit,
        s("--json"),
        s(SEARCH_REPOS_JSON_FIELDS),
        s("--"),
        query,
      ])
    }
    GithubAction::SearchIssues => {
      let query = required_query(input)?;
      let limit = checked_limit(input)?;
      unsupported(
        input.number.is_some() || input.state.is_some(),
        "search_issues does not accept number or state.",
      )?;
      let mut argv = vec![s("search"), s("issues")];
      if let Some(repo) = input.repo.as_deref() {
        validate_repo(repo)?;
        argv.extend([s("--repo"), s(repo)]);
      }
      argv.extend([
        s("--limit"),
        limit,
        s("--json"),
        s(SEARCH_ISSUES_JSON_FIELDS),
        s("--"),
        query,
      ]);
      Ok(argv)
    }
  }
}

/// The model-facing call: fixed read-only subcommands only, with argv built in
/// Rust and token redaction applied inside run_gh before output truncation.
#[tauri::command(async)]
pub(crate) fn github_cli(
  app: tauri::AppHandle,
  reference: String,
  input: GithubCliInput,
) -> Result<String, String> {
  safe_name(&reference)?;
  let argv = github_tool_argv(&input)?;
  let token = read_secret(&app, &reference)?
    .ok_or("GitHub is not connected. Add a read-only token in Preferences → Connect.")?;
  let run = run_gh(&app, Some(&token), &argv, GH_TOOL_TIMEOUT_MS)?;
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

#[cfg(test)]
mod tests {
  use super::*;

  fn input(action: GithubAction) -> GithubCliInput {
    GithubCliInput {
      action,
      repo: None,
      number: None,
      query: None,
      limit: None,
      state: None,
    }
  }

  fn repo_input(action: GithubAction) -> GithubCliInput {
    GithubCliInput {
      repo: Some("cli/cli".to_string()),
      ..input(action)
    }
  }

  #[test]
  fn builds_fixed_argv_for_each_action() {
    let repo_view = github_tool_argv(&repo_input(GithubAction::RepoView)).unwrap();
    assert_eq!(&repo_view[..3], ["repo", "view", "cli/cli"]);
    assert!(repo_view.iter().any(|arg| arg == REPO_JSON_FIELDS));

    for action in [GithubAction::IssueList, GithubAction::PrList] {
      let argv = github_tool_argv(&repo_input(action)).unwrap();
      assert!(argv.contains(&"--limit".to_string()));
      assert!(argv.contains(&"20".to_string()));
      assert!(argv.contains(&"open".to_string()));
    }

    let mut view = repo_input(GithubAction::IssueView);
    view.number = Some(42);
    assert_eq!(
      github_tool_argv(&view).unwrap(),
      strings(&[
        "issue",
        "view",
        "42",
        "--repo",
        "cli/cli",
        "--json",
        ISSUE_VIEW_JSON_FIELDS,
      ])
    );

    let mut diff = repo_input(GithubAction::PrDiff);
    diff.number = Some(7);
    assert_eq!(
      github_tool_argv(&diff).unwrap(),
      strings(&["pr", "diff", "7", "--repo", "cli/cli", "--color", "never"])
    );

    let mut search = input(GithubAction::SearchRepos);
    search.query = Some("rust tui".to_string());
    search.limit = Some(5);
    assert_eq!(
      github_tool_argv(&search).unwrap(),
      strings(&[
        "search",
        "repos",
        "--limit",
        "5",
        "--json",
        SEARCH_REPOS_JSON_FIELDS,
        "--",
        "rust tui",
      ])
    );
  }

  #[test]
  fn search_query_cannot_inject_flags() {
    for query in [
      "--repo=evil/evil --json",
      "--help",
      "-R evil/evil",
      "--limit=999",
    ] {
      let request = GithubCliInput {
        query: Some(query.to_string()),
        ..input(GithubAction::SearchIssues)
      };
      let argv = github_tool_argv(&request).unwrap();
      let sep = argv.iter().position(|arg| arg == "--").unwrap();
      assert_eq!(argv.len(), sep + 2);
      assert_eq!(argv[sep + 1], query);
      assert!(!argv[..sep].iter().any(|arg| arg == "evil/evil"));
      assert!(!argv[..sep].contains(&query.to_string()));
    }
  }

  #[test]
  fn validates_repo_and_rejects_unknown_fields_by_type() {
    for repo in ["cli/cli", "octo-org/repo.name_1", "owner/.github"] {
      assert!(validate_repo(repo).is_ok(), "{repo} should be valid");
    }
    for repo in [
      "",
      "owner",
      "owner/repo/extra",
      "/repo",
      "owner/",
      "owner//repo",
      "owner\\repo",
      "owner repo/name",
      "owner/re po",
      "owner/repo\n",
      "-owner/repo",
      "owner/--flag",
      "owner/.",
      "owner/..",
      "所有/仓库",
      "owner/repø",
    ] {
      assert!(validate_repo(repo).is_err(), "{repo} should be rejected");
    }

    let unknown = serde_json::from_value::<GithubCliInput>(serde_json::json!({
        "action": "repo_view",
        "repo": "cli/cli",
        "args": ["api", "/user"]
      }));
    assert!(unknown.is_err());
    let negative = serde_json::from_value::<GithubCliInput>(serde_json::json!({
        "action": "issue_view",
        "repo": "cli/cli",
        "number": -1
      }));
    assert!(negative.is_err());
  }

  #[test]
  fn rejects_invalid_action_parameter_combinations() {
    let missing_repo = github_tool_argv(&input(GithubAction::RepoView));
    assert!(missing_repo.is_err());

    let missing_number = github_tool_argv(&repo_input(GithubAction::IssueView));
    assert!(missing_number.is_err());

    let zero_number = GithubCliInput {
      number: Some(0),
      ..repo_input(GithubAction::PrView)
    };
    assert!(github_tool_argv(&zero_number).is_err());

    let extra_query = GithubCliInput {
      query: Some("unexpected".to_string()),
      ..repo_input(GithubAction::RepoView)
    };
    assert!(github_tool_argv(&extra_query).is_err());

    for limit in [0, 101] {
      let request = GithubCliInput {
        limit: Some(limit),
        ..repo_input(GithubAction::IssueList)
      };
      assert!(github_tool_argv(&request).is_err());
    }

    let view_limit = GithubCliInput {
      number: Some(1),
      limit: Some(10),
      ..repo_input(GithubAction::IssueView)
    };
    assert!(github_tool_argv(&view_limit).is_err());

    let view_state = GithubCliInput {
      number: Some(1),
      state: Some(GithubState::Closed),
      ..repo_input(GithubAction::PrView)
    };
    assert!(github_tool_argv(&view_state).is_err());

    let missing_query = input(GithubAction::SearchIssues);
    assert!(github_tool_argv(&missing_query).is_err());
    for query in ["  ".to_string(), "x".repeat(GH_QUERY_LIMIT + 1)] {
      let request = GithubCliInput {
        query: Some(query),
        ..input(GithubAction::SearchIssues)
      };
      assert!(github_tool_argv(&request).is_err());
    }

    let search_repos_repo = GithubCliInput {
      repo: Some("cli/cli".to_string()),
      query: Some("cli".to_string()),
      ..input(GithubAction::SearchRepos)
    };
    assert!(github_tool_argv(&search_repos_repo).is_err());
  }

  #[test]
  fn generated_argv_never_exposes_other_gh_commands_or_write_verbs() {
    let forbidden = [
      "auth",
      "alias",
      "config",
      "extension",
      "api",
      "create",
      "edit",
      "close",
      "reopen",
      "merge",
      "comment",
      "delete",
      "fork",
      "clone",
      "release",
      "workflow",
      "secret",
      "variable",
      "label",
      "milestone",
    ];
    let mut requests = vec![
      repo_input(GithubAction::RepoView),
      repo_input(GithubAction::IssueList),
      repo_input(GithubAction::PrList),
    ];
    for action in [
      GithubAction::IssueView,
      GithubAction::PrView,
      GithubAction::PrDiff,
    ] {
      requests.push(GithubCliInput {
        number: Some(1),
        ..repo_input(action)
      });
    }
    for action in [GithubAction::SearchRepos, GithubAction::SearchIssues] {
      requests.push(GithubCliInput {
        query: Some("rust".to_string()),
        ..input(action)
      });
    }
    for request in &requests {
      let argv = github_tool_argv(request).unwrap();
      assert!(argv.len() >= 2);
      for arg in &argv {
        assert!(!forbidden.contains(&arg.as_str()), "forbidden token {arg}");
        assert!(!arg.starts_with("--template"));
        assert!(!arg.starts_with("--jq"));
        assert!(!arg.starts_with("--web"));
      }
    }
  }

  #[test]
  fn redact_token_masks_only_non_empty_exact_tokens() {
    let token = "github_pat_FAKE_1234567890abcdef";
    let text = format!("stdout has {token} and stderr also has {token}");
    assert_eq!(
      redact_token(&text, Some(token)),
      "stdout has [redacted] and stderr also has [redacted]"
    );
    assert_eq!(redact_token(&text, Some("")), text);
    assert_eq!(redact_token(&text, None), text);
    assert_eq!(
      redact_token("token prefix only", Some(token)),
      "token prefix only"
    );

    let long_secret = format!("{token}-{}", "y".repeat(80_000));
    let redacted = truncate_output(redact_token(&long_secret, Some(token)), GH_OUTPUT_LIMIT);
    assert!(!redacted.contains(token));
    assert!(redacted.starts_with("[redacted]-"));
    assert!(redacted.contains("output truncated"));
  }

  fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_string()).collect()
  }
}
