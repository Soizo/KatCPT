//! Read-only Mail connector through Himalaya 3 (`himalaya`).
//! A per-run TOML config never contains the password: Himalaya reads it from
//! the child environment through a fixed `/bin/sh` command. Only unified
//! read subcommands are built from validated structured input.

use std::path::PathBuf;

use serde_json::Value;
use toml::Value as TomlValue;
use url::{Host, Url};

use crate::cli_runner::{CliRun, CliRunRequest, find_binary, run_cli};
use crate::git::truncate_output;
use crate::secrets::read_secret;
use crate::{data_dir, safe_name};

const MAIL_TOOL_TIMEOUT_MS: u64 = 60_000;
const MAIL_CHECK_TIMEOUT_MS: u64 = 30_000;
const MAIL_OUTPUT_LIMIT: usize = 32_000;
const MAIL_QUERY_LIMIT: usize = 1000;
const MAIL_DEFAULT_LIMIT: u32 = 20;

const PASSWORD_COMMAND: [&str; 3] = [
  "/bin/sh",
  "-c",
  "printf '%s' \"$KATCPT_MAIL_PASSWORD\"",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum MailBackend {
  Imap,
  Jmap,
}

impl MailBackend {
  fn as_str(self) -> &'static str {
    match self {
      Self::Imap => "imap",
      Self::Jmap => "jmap",
    }
  }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MailConnection {
  pub backend: MailBackend,
  pub server: String,
  pub username: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MailAction {
  MailboxList,
  EnvelopeList,
  EnvelopeSearch,
  MessageRead,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MailCliInput {
  pub action: MailAction,
  pub mailbox: Option<String>,
  pub id: Option<String>,
  pub query: Option<String>,
  pub limit: Option<u32>,
  pub page: Option<u32>,
}

#[derive(serde::Serialize)]
pub(crate) struct MailCliStatus {
  cli: bool,
  path: Option<String>,
  version: Option<String>,
  connected: bool,
  username: Option<String>,
  error: Option<String>,
}

fn mail_binary() -> Option<PathBuf> {
  find_binary("himalaya", Some("HIMALAYA_PATH"), &[])
}

fn host_text(url: &Url) -> Result<String, String> {
  match url.host() {
    Some(Host::Ipv6(ip)) => Ok(format!("[{ip}]")),
    Some(host) => {
      let text = host.to_string();
      if text.is_empty() || text.len() > 253 {
        Err("Mail server host is invalid.".to_string())
      } else {
        Ok(text)
      }
    }
    None => Err("Mail server URL needs a host.".to_string()),
  }
}

/// Validate and normalize a server URL. Cleartext IMAP without STARTTLS and
/// embedded URL credentials are refused.
fn normalize_server(backend: MailBackend, raw: &str) -> Result<String, String> {
  let trimmed = raw.trim();
  if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(char::is_control) {
    return Err("Enter a valid mail server URL.".to_string());
  }
  let with_scheme = if trimmed.contains("://") {
    trimmed.to_string()
  } else {
    let scheme = match backend {
      MailBackend::Imap => "imaps",
      MailBackend::Jmap => "https",
    };
    format!("{scheme}://{trimmed}")
  };
  let url = Url::parse(&with_scheme).map_err(|e| format!("Invalid server URL: {e}"))?;
  if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
    return Err("Server URL cannot contain credentials or a fragment.".to_string());
  }
  let host = host_text(&url)?;
  match backend {
    MailBackend::Imap => {
      if url.query().is_some() || (url.path() != "" && url.path() != "/") {
        return Err("IMAP server URL cannot contain a path or query.".to_string());
      }
      match url.scheme() {
        "imaps" => {
          let port = url.port().unwrap_or(993);
          Ok(format!("imaps://{host}:{port}"))
        }
        "imap" => {
          let port = url.port().unwrap_or(143);
          Ok(format!("imap://{host}:{port}"))
        }
        _ => Err("IMAP server must use imaps:// (or imap:// with STARTTLS).".to_string()),
      }
    }
    MailBackend::Jmap => {
      if url.scheme() != "https" || url.query().is_some() {
        return Err("JMAP server must be an https:// URL.".to_string());
      }
      let path = url.path();
      Ok(format!("https://{host}:{}{}", url.port().unwrap_or(443), path))
    }
  }
}

fn validate_username(raw: &str) -> Result<String, String> {
  let username = raw.trim();
  if username.is_empty()
    || username.len() > 320
    || username.chars().any(char::is_control)
  {
    return Err("Enter a valid mail account username/email.".to_string());
  }
  Ok(username.to_string())
}

fn password_command_value() -> TomlValue {
  TomlValue::Array(
    PASSWORD_COMMAND
      .iter()
      .map(|part| TomlValue::String((*part).to_string()))
      .collect(),
  )
}

fn table(entries: Vec<(&str, TomlValue)>) -> TomlValue {
  let mut map = toml::map::Map::new();
  for (key, value) in entries {
    map.insert(key.to_string(), value);
  }
  TomlValue::Table(map)
}

fn mail_config_toml(connection: &MailConnection) -> Result<String, String> {
  let server = normalize_server(connection.backend, &connection.server)?;
  let username = validate_username(&connection.username)?;
  let mut account = vec![("default", TomlValue::Boolean(true))];
  match connection.backend {
    MailBackend::Imap => {
      let starttls = server.starts_with("imap://");
      let mut imap = vec![
        ("server", TomlValue::String(server)),
        (
          "sasl",
          table(vec![(
            "plain",
            table(vec![
              ("username", TomlValue::String(username)),
              ("password", table(vec![("command", password_command_value())])),
            ]),
          )]),
        ),
      ];
      if starttls {
        imap.insert(1, ("starttls", TomlValue::Boolean(true)));
      }
      account.push(("imap", table(imap)));
    }
    MailBackend::Jmap => {
      account.push((
        "jmap",
        table(vec![
          ("server", TomlValue::String(server)),
          (
            "auth",
            table(vec![(
              "bearer",
              table(vec![("token", table(vec![("command", password_command_value())]))]),
            )]),
          ),
        ]),
      ));
    }
  }
  let value = table(vec![("accounts", table(vec![("katcpt", table(account))]))]);
  toml::to_string(&value).map_err(|e| format!("Could not build mail config: {e}"))
}

fn run_himalaya(
  app: &tauri::AppHandle,
  connection: &MailConnection,
  password: &str,
  subcommand: &[String],
  timeout_ms: u64,
) -> Result<CliRun, String> {
  if password.is_empty() || password.chars().any(|c| c == '\0' || c == '\n' || c == '\r') {
    return Err("Mail password must not be empty or contain newlines/NUL bytes.".to_string());
  }
  // Ensure config is validated before writing it.
  let config = mail_config_toml(connection)?;
  let binary = mail_binary()
    .ok_or("Himalaya was not found; install it with `brew install himalaya`.")?;
  let mut args = vec![
    "-c".to_string(),
    "{SCRATCH}/config.toml".to_string(),
    "-b".to_string(),
    connection.backend.as_str().to_string(),
    "--log-level".to_string(),
    "off".to_string(),
    "--json".to_string(),
  ];
  args.extend_from_slice(subcommand);
  run_cli(CliRunRequest {
    binary: &binary,
    args: &args,
    base_dir: data_dir(app)?.join("connect").join("himalaya"),
    envs: vec![("XDG_CONFIG_HOME".to_string(), "{SCRATCH}/xdg".to_string())],
    scratch_env: Some("HOME"),
    scratch_dir: None,
    extra_files: vec![("config.toml".to_string(), config)],
    stdin_bytes: None,
    timeout_ms,
    redact: vec![password.to_string()],
    cancel: None,
    on_stdout: None,
  })
}

fn check_failure(run: &CliRun) -> String {
  if run.timed_out {
    return "Himalaya timed out while checking the account.".to_string();
  }
  if let Ok(value) = serde_json::from_str::<Value>(run.stdout.trim()) {
    if let Some(backends) = value
      .get("accounts")
      .and_then(|a| a.get(0))
      .and_then(|a| a.get("backends"))
      .and_then(Value::as_array)
    {
      let errors: Vec<&str> = backends
        .iter()
        .filter_map(|b| b.get("error").and_then(Value::as_str))
        .filter(|e| !e.trim().is_empty())
        .collect();
      if !errors.is_empty() {
        return truncate_output(errors.join("; "), MAIL_OUTPUT_LIMIT);
      }
    }
    if let Some(error) = value.get("error").and_then(Value::as_str) {
      return error.to_string();
    }
  }
  let text = if !run.stderr.trim().is_empty() {
    run.stderr.trim()
  } else {
    run.stdout.trim()
  };
  if text.is_empty() {
    "Himalaya could not connect to the account.".to_string()
  } else {
    truncate_output(text.to_string(), MAIL_OUTPUT_LIMIT)
  }
}

fn account_check(
  app: &tauri::AppHandle,
  connection: &MailConnection,
  password: &str,
) -> Result<(), String> {
  let sub = vec![
    "account".to_string(),
    "check".to_string(),
    "--backend".to_string(),
    connection.backend.as_str().to_string(),
  ];
  let run = run_himalaya(app, connection, password, &sub, MAIL_CHECK_TIMEOUT_MS)?;
  if run.success {
    return Ok(());
  }
  Err(check_failure(&run))
}

#[tauri::command(async)]
pub(crate) fn mail_cli_status(
  app: tauri::AppHandle,
  reference: String,
  connection: Option<MailConnection>,
) -> Result<MailCliStatus, String> {
  safe_name(&reference)?;
  let mut status = MailCliStatus {
    cli: false,
    path: None,
    version: None,
    connected: false,
    username: None,
    error: None,
  };
  let Some(binary) = mail_binary() else {
    return Ok(status);
  };
  status.cli = true;
  status.path = Some(binary.display().to_string());
  let version_args = vec!["--version".to_string()];
  let version_req = CliRunRequest {
    binary: &binary,
    args: &version_args,
    base_dir: data_dir(&app)?.join("connect").join("himalaya"),
    envs: Vec::new(),
    scratch_env: Some("HOME"),
    scratch_dir: None,
    extra_files: Vec::new(),
    stdin_bytes: None,
    timeout_ms: 15_000,
    redact: Vec::new(),
    cancel: None,
    on_stdout: None,
  };
  if let Ok(run) = run_cli(version_req)
    && run.success
  {
    status.version = run
      .stdout
      .split_whitespace()
      .nth(1)
      .map(|v| v.trim_start_matches('v').to_string());
  }

  let password = match read_secret(&app, &reference) {
    Ok(secret) => secret,
    Err(e) => {
      status.error = Some(e);
      return Ok(status);
    }
  };
  let (Some(password), Some(connection)) = (password, connection) else {
    return Ok(status);
  };
  match validate_username(&connection.username).and_then(|user| {
    account_check(&app, &connection, &password)?;
    Ok(user)
  }) {
    Ok(user) => {
      status.connected = true;
      status.username = Some(user);
    }
    Err(e) => status.error = Some(e),
  }
  Ok(status)
}

#[tauri::command(async)]
pub(crate) fn mail_cli_check(
  app: tauri::AppHandle,
  connection: MailConnection,
  password: String,
) -> Result<String, String> {
  let password = password.trim_end_matches(['\r', '\n']);
  if password.is_empty() {
    return Err("Enter the mail password or app password first.".to_string());
  }
  account_check(&app, &connection, password)?;
  validate_username(&connection.username)
}

fn unsupported(condition: bool, message: &str) -> Result<(), String> {
  if condition { Err(message.to_string()) } else { Ok(()) }
}

fn optional_mailbox(input: &MailCliInput) -> Result<Option<String>, String> {
  match input.mailbox.as_deref() {
    None => Ok(None),
    Some(raw) => {
      let value = raw.trim();
      if value.is_empty() || value.len() > 512 || value.chars().any(char::is_control) {
        Err("mailbox must be 1..512 characters without control characters.".to_string())
      } else {
        Ok(Some(format!("--mailbox={value}")))
      }
    }
  }
}

fn pagination(input: &MailCliInput) -> Result<Vec<String>, String> {
  let limit = input.limit.unwrap_or(MAIL_DEFAULT_LIMIT);
  if !(1..=50).contains(&limit) {
    return Err("limit must be between 1 and 50.".to_string());
  }
  let page = input.page.unwrap_or(1);
  if page == 0 || page > 1_000_000 {
    return Err("page must be between 1 and 1000000.".to_string());
  }
  Ok(vec![
    format!("--page={page}"),
    format!("--page-size={limit}"),
  ])
}

fn required_text<'a>(
  value: &'a Option<String>,
  field: &str,
  max_bytes: usize,
) -> Result<&'a str, String> {
  let text = value
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .ok_or_else(|| format!("{field} is required for this action."))?;
  if text.len() > max_bytes || text.chars().any(|c| c == '\0' || c.is_control()) {
    return Err(format!("{field} must be at most {max_bytes} bytes without control characters."));
  }
  Ok(text)
}

fn mail_tool_argv(input: &MailCliInput) -> Result<Vec<String>, String> {
  match input.action {
    MailAction::MailboxList => {
      unsupported(
        input.id.is_some()
          || input.query.is_some()
          || input.limit.is_some()
          || input.page.is_some(),
        "mailbox_list does not accept id, query, limit or page.",
      )?;
      unsupported(
        input.mailbox.is_some(),
        "mailbox_list does not accept mailbox.",
      )?;
      Ok(vec!["mailbox".to_string(), "list".to_string()])
    }
    MailAction::EnvelopeList => {
      unsupported(
        input.id.is_some() || input.query.is_some(),
        "envelope_list does not accept id or query.",
      )?;
      let mut argv = vec!["envelope".to_string(), "list".to_string()];
      if let Some(mailbox) = optional_mailbox(input)? {
        argv.push(mailbox);
      }
      argv.extend(pagination(input)?);
      Ok(argv)
    }
    MailAction::EnvelopeSearch => {
      unsupported(input.id.is_some(), "envelope_search does not accept id.")?;
      let query = required_text(&input.query, "query", MAIL_QUERY_LIMIT)?;
      let mut argv = vec!["envelope".to_string(), "search".to_string()];
      if let Some(mailbox) = optional_mailbox(input)? {
        argv.push(mailbox);
      }
      argv.extend(pagination(input)?);
      argv.extend([
        "--sort=newest-first".to_string(),
        "--".to_string(),
        query.to_string(),
      ]);
      Ok(argv)
    }
    MailAction::MessageRead => {
      unsupported(
        input.query.is_some() || input.limit.is_some() || input.page.is_some(),
        "message_read accepts only mailbox and id.",
      )?;
      let id = required_text(&input.id, "id", 256)?;
      let mut argv = vec!["message".to_string(), "read".to_string()];
      if let Some(mailbox) = optional_mailbox(input)? {
        argv.push(mailbox);
      }
      argv.extend(["--".to_string(), id.to_string()]);
      Ok(argv)
    }
  }
}

#[tauri::command(async)]
pub(crate) fn mail_cli(
  app: tauri::AppHandle,
  reference: String,
  connection: MailConnection,
  input: MailCliInput,
) -> Result<String, String> {
  safe_name(&reference)?;
  let subcommand = mail_tool_argv(&input)?;
  let password = read_secret(&app, &reference)?
    .ok_or("Mail is not connected. Add an account in Preferences → Connect.")?;
  let run = run_himalaya(&app, &connection, &password, &subcommand, MAIL_TOOL_TIMEOUT_MS)?;
  if run.timed_out {
    return Err("Himalaya did not finish within 60 seconds.".to_string());
  }
  // Himalaya exits 3 for partial pages (some envelopes failed to fetch) while
  // still printing a valid JSON page with an `errors` array.
  let partial_json = run.code == Some(3)
    && serde_json::from_str::<Value>(run.stdout.trim())
      .ok()
      .is_some_and(|value| value.get("envelopes").is_some() || value.get("mailboxes").is_some());
  if !run.success && !partial_json {
    return Err(check_failure(&run));
  }
  let text = run.stdout.trim_end();
  if text.trim().is_empty() {
    Ok("(no output)".to_string())
  } else {
    Ok(truncate_output(text.to_string(), MAIL_OUTPUT_LIMIT))
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn connection(backend: MailBackend, server: &str) -> MailConnection {
    MailConnection {
      backend,
      server: server.to_string(),
      username: "alice@example.com".to_string(),
    }
  }

  fn input(action: MailAction) -> MailCliInput {
    MailCliInput {
      action,
      mailbox: None,
      id: None,
      query: None,
      limit: None,
      page: None,
    }
  }

  #[test]
  fn server_validation_enforces_tls_and_rejects_embedded_secrets() {
    assert_eq!(
      normalize_server(MailBackend::Imap, "imap.example.com").unwrap(),
      "imaps://imap.example.com:993"
    );
    assert_eq!(
      normalize_server(MailBackend::Imap, "imaps://imap.example.com:993").unwrap(),
      "imaps://imap.example.com:993"
    );
    assert_eq!(
      normalize_server(MailBackend::Imap, "imap://imap.example.com").unwrap(),
      "imap://imap.example.com:143"
    );
    for bad in [
      "http://imap.example.com",
      "smtp://imap.example.com",
      "imaps://user:pass@imap.example.com",
      "imaps://imap.example.com/path",
      "imaps://imap.example.com?x=1",
    ] {
      assert!(
        normalize_server(MailBackend::Imap, bad).is_err(),
        "{bad} must fail"
      );
    }
    assert_eq!(
      normalize_server(MailBackend::Jmap, "api.fastmail.com/jmap/session").unwrap(),
      "https://api.fastmail.com:443/jmap/session"
    );
    assert!(normalize_server(MailBackend::Jmap, "http://api.fastmail.com/jmap/session").is_err());
  }

  #[test]
  fn generated_toml_uses_env_command_and_never_raw_password() {
    let toml_text = mail_config_toml(&connection(MailBackend::Imap, "imaps://imap.example.com")).unwrap();
    let parsed: TomlValue = toml::from_str(&toml_text).unwrap();
    let password = &parsed["accounts"]["katcpt"]["imap"]["sasl"]["plain"]["password"];
    assert!(password.get("raw").is_none());
    let command = password.get("command").unwrap().as_array().unwrap();
    assert_eq!(command[0].as_str(), Some("/bin/sh"));
    assert!(command[2].as_str().unwrap().contains("$KATCPT_MAIL_PASSWORD"));
    assert!(!toml_text.contains("super-secret-pw"));

    let imap_plain = mail_config_toml(&connection(MailBackend::Imap, "imap://imap.example.com")).unwrap();
    assert_eq!(
      toml::from_str::<TomlValue>(&imap_plain).unwrap()["accounts"]["katcpt"]["imap"]["starttls"],
      TomlValue::Boolean(true)
    );
  }

  #[test]
  fn fixed_argv_never_marks_seen_or_injects_flags() {
    let mut search = input(MailAction::EnvelopeSearch);
    search.query = Some("from:alice --seen".to_string());
    search.mailbox = Some("INBOX --seen".to_string());
    let argv = mail_tool_argv(&search).unwrap();
    let sep = argv.iter().position(|a| a == "--").unwrap();
    assert_eq!(argv[sep + 1], "from:alice --seen");
    assert_eq!(argv.len(), sep + 2);
    assert!(!argv.iter().any(|a| a == "--seen" || a == "--raw"));

    let mut read = input(MailAction::MessageRead);
    read.id = Some("--flag".to_string());
    let argv = mail_tool_argv(&read).unwrap();
    assert_eq!(argv[argv.len() - 2], "--");
    assert_eq!(argv[argv.len() - 1], "--flag");
    assert!(!argv.iter().any(|a| a == "--seen" || a == "--raw"));

    read.limit = Some(5);
    assert!(mail_tool_argv(&read).is_err());
  }

  #[test]
  fn rejects_unknown_fields_and_bad_bounds() {
    assert!(serde_json::from_value::<MailCliInput>(serde_json::json!({
      "action": "message_read",
      "id": "1",
      "extra": true
    }))
    .is_err());

    let mut list = input(MailAction::EnvelopeList);
    for limit in [0, 51] {
      list.limit = Some(limit);
      assert!(mail_tool_argv(&list).is_err());
    }
    list.limit = Some(20);
    list.page = Some(0);
    assert!(mail_tool_argv(&list).is_err());
  }
}
