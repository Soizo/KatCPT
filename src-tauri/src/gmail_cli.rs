//! Read-only Gmail connector through Google's official `gwscli`.
//!
//! OAuth sign-in runs `gwscli` inside a throwaway isolated HOME so no other
//! gwscli sign-in on the Mac is touched. Only `{clientId, clientSecret,
//! refreshToken}` is kept — inside the encrypted secrets store — and the
//! temporary plaintext `token.json` directory is always deleted. Tool calls
//! mint short-lived access tokens in Rust and pass them only through
//! `GWSCLI_OAUTH_TOKEN` in the child environment, with a fixed read-only argv.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri_plugin_opener::OpenerExt;

use crate::cli_runner::{CliRun, CliRunRequest, find_binary, redact_token, run_cli, unique_suffix};
use crate::git::truncate_output;
use crate::secrets::{read_secret, remove_secret, set_secret};
use crate::{data_dir, safe_name};

const GMAIL_TOOL_TIMEOUT_MS: u64 = 60_000;
const GMAIL_LOGIN_TIMEOUT_MS: u64 = 300_000;
const GMAIL_OUTPUT_LIMIT: usize = 32_000;
const GMAIL_QUERY_LIMIT: usize = 1000;
const GMAIL_DEFAULT_PAGE_SIZE: u32 = 20;
const GMAIL_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";

const READONLY_SCOPES: [&str; 3] = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.messages.readonly",
  "https://www.googleapis.com/auth/gmail.labels.readonly",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GmailAction {
  SearchThreads,
  GetThread,
  GetMessage,
  ListLabels,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GmailCliInput {
  pub action: GmailAction,
  pub query: Option<String>,
  pub thread_id: Option<String>,
  pub message_id: Option<String>,
  pub page_size: Option<u32>,
  pub page_token: Option<String>,
}

#[derive(serde::Serialize)]
pub(crate) struct GmailCliStatus {
  cli: bool,
  path: Option<String>,
  version: Option<String>,
  connected: bool,
  error: Option<String>,
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OAuthBundle {
  pub client_id: String,
  #[serde(default)]
  pub client_secret: String,
  pub refresh_token: String,
}

struct CachedToken {
  refresh_token: String,
  access_token: String,
  expires_at: Instant,
}

fn token_cache() -> &'static Mutex<HashMap<String, CachedToken>> {
  static CACHE: OnceLock<Mutex<HashMap<String, CachedToken>>> = OnceLock::new();
  CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

struct LoginGuard {
  key: String,
}

impl Drop for LoginGuard {
  fn drop(&mut self) {
    if let Ok(mut map) = login_registry().lock() {
      map.remove(&self.key);
    }
  }
}

fn login_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
  static LOGINS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
  LOGINS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn gmail_binary() -> Option<PathBuf> {
  find_binary("gwscli", Some("GWSCLI_PATH"), &[])
}

fn parse_bundle(raw: &str) -> Result<OAuthBundle, String> {
  let bundle: OAuthBundle =
    serde_json::from_str(raw).map_err(|_| "Stored Gmail credentials are invalid.".to_string())?;
  if bundle.client_id.trim().is_empty() || bundle.refresh_token.trim().is_empty() {
    return Err("Stored Gmail credentials are incomplete; reconnect Gmail.".to_string());
  }
  Ok(bundle)
}

fn load_bundle(app: &tauri::AppHandle, reference: &str) -> Result<OAuthBundle, String> {
  let raw = read_secret(app, reference)?
    .ok_or("Gmail is not connected. Connect it in Preferences → Connect.")?;
  parse_bundle(&raw)
}

fn unsupported(condition: bool, message: &str) -> Result<(), String> {
  if condition { Err(message.to_string()) } else { Ok(()) }
}

fn checked_id<'a>(value: &'a Option<String>, field: &str) -> Result<&'a str, String> {
  let raw = value.as_deref().unwrap_or("");
  if raw.chars().any(char::is_whitespace) || raw.chars().any(char::is_control) {
    return Err(format!("{field} must not contain whitespace or control characters."));
  }
  let id = raw;
  if id.is_empty() {
    return Err(format!("{field} is required for this action."));
  }
  if id.len() > 256 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
    return Err(format!("{field} must be an ASCII identifier (letters, digits, '-', '_')."));
  }
  Ok(id)
}

fn checked_page_token(value: &Option<String>) -> Result<Option<String>, String> {
  match value.as_deref() {
    None => Ok(None),
    Some(raw) => {
      let token = raw.trim();
      if token.is_empty() || token.len() > 2048 || token.chars().any(char::is_control) {
        Err("pageToken must be 1..2048 characters without control characters.".to_string())
      } else {
        Ok(Some(format!("--pageToken={token}")))
      }
    }
  }
}

fn checked_page_size(value: Option<u32>) -> Result<String, String> {
  let size = value.unwrap_or(GMAIL_DEFAULT_PAGE_SIZE);
  if !(1..=50).contains(&size) {
    return Err("pageSize must be between 1 and 50.".to_string());
  }
  Ok(format!("--pageSize={size}"))
}

fn gmail_tool_argv(input: &GmailCliInput) -> Result<Vec<String>, String> {
  let s = |value: &str| value.to_string();
  match input.action {
    GmailAction::SearchThreads => {
      unsupported(
        input.thread_id.is_some() || input.message_id.is_some(),
        "search_threads does not accept threadId or messageId.",
      )?;
      let mut argv = vec![s("gmail"), s("search_threads")];
      if let Some(raw) = input.query.as_deref() {
        let query = raw.trim();
        if query.is_empty() || query.len() > GMAIL_QUERY_LIMIT || query.chars().any(|c| c == '\0') {
          return Err(format!(
            "query must be 1..{GMAIL_QUERY_LIMIT} bytes and contain no NUL bytes."
          ));
        }
        argv.push(format!("--query={query}"));
      }
      argv.push(checked_page_size(input.page_size)?);
      if let Some(page_token) = checked_page_token(&input.page_token)? {
        argv.push(page_token);
      }
      Ok(argv)
    }
    GmailAction::GetThread => {
      unsupported(
        input.query.is_some()
          || input.message_id.is_some()
          || input.page_size.is_some()
          || input.page_token.is_some(),
        "get_thread accepts only threadId.",
      )?;
      let id = checked_id(&input.thread_id, "threadId")?;
      Ok(vec![
        s("gmail"),
        s("get_thread"),
        format!("--threadId={id}"),
        s("--messageFormat=PLAIN_TEXT"),
      ])
    }
    GmailAction::GetMessage => {
      unsupported(
        input.query.is_some()
          || input.thread_id.is_some()
          || input.page_size.is_some()
          || input.page_token.is_some(),
        "get_message accepts only messageId.",
      )?;
      let id = checked_id(&input.message_id, "messageId")?;
      Ok(vec![
        s("gmail"),
        s("get_message"),
        format!("--messageId={id}"),
        s("--messageFormat=PLAIN_TEXT"),
      ])
    }
    GmailAction::ListLabels => {
      unsupported(
        input.query.is_some()
          || input.thread_id.is_some()
          || input.message_id.is_some()
          || input.page_size.is_some()
          || input.page_token.is_some(),
        "list_labels takes no arguments.",
      )?;
      Ok(vec![s("gmail"), s("list_labels")])
    }
  }
}

fn run_gwscli(
  app: &tauri::AppHandle,
  args: &[String],
  extra_envs: Vec<(String, String)>,
  scratch_dir: Option<PathBuf>,
  stdin_bytes: Option<Vec<u8>>,
  timeout_ms: u64,
  cancel: Option<Arc<AtomicBool>>,
  redact: Vec<String>,
  on_stdout: Option<Box<dyn FnMut(&str, &Path) -> Result<(), String> + Send>>,
) -> Result<CliRun, String> {
  let binary = gmail_binary()
    .ok_or("gwscli was not found; install it from https://developers.google.com/workspace/guides/workspace-cli.")?;
  let mut envs = vec![
    ("GWSCLI_TELEMETRY_ENABLED".to_string(), "0".to_string()),
    ("XDG_CONFIG_HOME".to_string(), "{SCRATCH}/.config".to_string()),
  ];
  envs.extend(extra_envs);
  run_cli(CliRunRequest {
    binary: &binary,
    args,
    base_dir: data_dir(app)?.join("connect").join("gwscli"),
    envs,
    scratch_env: Some("HOME"),
    scratch_dir,
    extra_files: Vec::new(),
    stdin_bytes,
    timeout_ms,
    redact,
    cancel,
    on_stdout,
  })
}

fn gws_content_text(stdout: &str) -> Option<String> {
  let value = serde_json::from_str::<Value>(stdout.trim()).ok()?;
  let content = value.get("content")?.as_array()?;
  let parts: Vec<&str> = content.iter().filter_map(|part| part.get("text").and_then(Value::as_str)).collect();
  Some(parts.join("\n"))
}

fn run_gwscli_tool(
  app: &tauri::AppHandle,
  args: &[String],
  token: &str,
  timeout_ms: u64,
) -> Result<String, String> {
  let run = run_gwscli(
    app,
    args,
    vec![("GWSCLI_OAUTH_TOKEN".to_string(), token.to_string())],
    None,
    None,
    timeout_ms,
    None,
    vec![token.to_string()],
    None,
  )?;
  if run.timed_out {
    return Err(format!("gwscli did not finish within {} seconds.", timeout_ms / 1000));
  }
  let extracted = gws_content_text(&run.stdout);
  let is_error = serde_json::from_str::<Value>(run.stdout.trim())
    .ok()
    .and_then(|v| v.get("isError").and_then(Value::as_bool))
    .unwrap_or(false);
  if !run.success || is_error {
    let detail = extracted
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .map(str::to_string)
      .unwrap_or_else(|| {
        let fallback = if run.stderr.trim().is_empty() {
          run.stdout.trim()
        } else {
          run.stderr.trim()
        };
        if fallback.is_empty() {
          "gwscli failed.".to_string()
        } else {
          fallback.to_string()
        }
      });
    return Err(truncate_output(detail, GMAIL_OUTPUT_LIMIT));
  }
  let text = extracted.unwrap_or_else(|| run.stdout.trim_end().to_string());
  if text.trim().is_empty() {
    Ok("(no output)".to_string())
  } else {
    Ok(truncate_output(text, GMAIL_OUTPUT_LIMIT))
  }
}

struct RefreshedToken {
  access_token: String,
  expires_in: u64,
  new_refresh_token: Option<String>,
}

async fn fetch_access_token(bundle: &OAuthBundle) -> Result<RefreshedToken, String> {
  let client = reqwest::Client::builder()
    .timeout(Duration::from_secs(20))
    .redirect(reqwest::redirect::Policy::none())
    .build()
    .map_err(|e| e.to_string())?;
  let body = {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer
      .append_pair("grant_type", "refresh_token")
      .append_pair("client_id", &bundle.client_id)
      .append_pair("refresh_token", &bundle.refresh_token);
    if !bundle.client_secret.is_empty() {
      serializer.append_pair("client_secret", &bundle.client_secret);
    }
    serializer.finish()
  };
  let response = client
    .post(GMAIL_TOKEN_URL)
    .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
    .body(body)
    .send()
    .await
    .map_err(|e| format!("Could not reach Google OAuth: {e}"))?;
  let status = response.status();
  let bytes = response.bytes().await.map_err(|e| e.to_string())?;
  let text = String::from_utf8_lossy(&bytes[..bytes.len().min(65_536)]).into_owned();
  let redact = |s: &str| {
    redact_token(
      &redact_token(s, Some(&bundle.client_secret)),
      Some(&bundle.refresh_token),
    )
  };
  let value: Value = serde_json::from_str(&text).map_err(|_| {
    format!(
      "Google OAuth returned an unreadable response (HTTP {status}): {}",
      truncate_output(redact(&text), 500)
    )
  })?;
  if !status.is_success() {
    let message = value
      .get("error_description")
      .and_then(Value::as_str)
      .or_else(|| value.get("error").and_then(Value::as_str))
      .unwrap_or("Token refresh failed");
    return Err(format!("Google OAuth: {}", redact(message)));
  }
  if let Some(scope_text) = value.get("scope").and_then(Value::as_str) {
    let scopes: Vec<&str> = scope_text.split_whitespace().collect();
    if scopes.is_empty() || scopes.iter().any(|s| !READONLY_SCOPES.contains(s)) {
      return Err("Google OAuth returned a non-read-only scope set; refusing it.".to_string());
    }
  }
  let access_token = value
    .get("access_token")
    .and_then(Value::as_str)
    .filter(|s| !s.is_empty())
    .ok_or("Google OAuth response had no access_token.")?
    .to_string();
  Ok(RefreshedToken {
    access_token,
    expires_in: value.get("expires_in").and_then(Value::as_u64).unwrap_or(3600),
    new_refresh_token: value
      .get("refresh_token")
      .and_then(Value::as_str)
      .filter(|s| !s.is_empty())
      .map(str::to_string),
  })
}

async fn access_token_for(app: &tauri::AppHandle, reference: &str) -> Result<String, String> {
  let bundle = load_bundle(app, reference)?;
  if let Ok(cache) = token_cache().lock()
    && let Some(entry) = cache.get(reference)
    && entry.refresh_token == bundle.refresh_token
    && entry.expires_at > Instant::now() + Duration::from_secs(60)
  {
    return Ok(entry.access_token.clone());
  }
  let RefreshedToken {
    access_token,
    expires_in,
    new_refresh_token,
  } = fetch_access_token(&bundle).await?;
  let expires_in = expires_in.clamp(60, 86_400);
  if let Some(ref new_refresh) = new_refresh_token {
    let updated = OAuthBundle {
      refresh_token: new_refresh.clone(),
      ..bundle.clone()
    };
    set_secret(
      app.clone(),
      reference.to_string(),
      serde_json::to_string(&updated).map_err(|e| e.to_string())?,
    )?;
  }
  let refresh_for_cache = new_refresh_token.unwrap_or_else(|| bundle.refresh_token.clone());
  if let Ok(mut cache) = token_cache().lock() {
    cache.insert(
      reference.to_string(),
      CachedToken {
        refresh_token: refresh_for_cache,
        access_token: access_token.clone(),
        expires_at: Instant::now() + Duration::from_secs(expires_in),
      },
    );
  }
  Ok(access_token)
}

fn extract_auth_url(stdout: &str) -> Option<String> {
  let marker = "https://accounts.google.com/o/oauth2/v2/auth?";
  let start = stdout.find(marker)?;
  let candidate: String = stdout[start..]
    .chars()
    .take_while(|c| !c.is_whitespace() && *c != '"')
    .collect();
  let parsed = url::Url::parse(&candidate).ok()?;
  if parsed.scheme() != "https"
    || parsed.host_str() != Some("accounts.google.com")
    || parsed.path() != "/o/oauth2/v2/auth"
  {
    return None;
  }
  // gwscli passes access_type=offline but omits prompt=consent, so Google
  // returns refresh_token only on the first consent. Without forcing consent
  // a re-connect (or re-run after an interrupted attempt) writes token.json
  // with no refresh_token field. Append it without touching the original
  // query encoding of PKCE/state/redirect_uri.
  if !parsed.query_pairs().any(|(key, _)| key == "prompt") {
    return Some(format!("{candidate}&prompt=consent"));
  }
  let kept: Vec<(String, String)> = parsed
    .query_pairs()
    .into_owned()
    .filter(|(key, _)| key != "prompt")
    .collect();
  let mut forced = parsed;
  forced
    .query_pairs_mut()
    .clear()
    .extend_pairs(&kept)
    .append_pair("prompt", "consent");
  Some(forced.to_string())
}

fn locate_gws_file(scratch: &Path, name: &str) -> Option<PathBuf> {
  [
    scratch.join("Library").join("Application Support").join("gwscli").join(name),
    scratch.join(".config").join("gwscli").join(name),
  ]
  .into_iter()
  .find(|path| path.is_file())
}

fn read_oauth_bundle_from_scratch(scratch: &Path) -> Result<OAuthBundle, String> {
  let token_path = locate_gws_file(scratch, "token.json")
    .ok_or("gwscli login finished without a token.json file.")?;
  let client_path = locate_gws_file(scratch, "client_credentials.json")
    .ok_or("gwscli login finished without client_credentials.json.")?;
  let token_raw = fs::read_to_string(&token_path).map_err(|e| e.to_string())?;
  let client_raw = fs::read_to_string(&client_path).map_err(|e| e.to_string())?;
  let token: Value = serde_json::from_str(&token_raw).map_err(|_| "Invalid token.json from gwscli.")?;
  let client: Value = serde_json::from_str(&client_raw).map_err(|_| "Invalid client_credentials.json from gwscli.")?;

  let scopes: Vec<&str> = token
    .get("scopes")
    .and_then(Value::as_array)
    .map(|arr| arr.iter().filter_map(Value::as_str).collect())
    .unwrap_or_default();
  if scopes.is_empty()
    || scopes
      .iter()
      .any(|scope| !READONLY_SCOPES.contains(scope))
  {
    return Err("gwscli returned non-read-only or missing OAuth scopes; refusing to store it.".to_string());
  }

  let client_fields = client
    .get("installed")
    .or_else(|| client.get("web"))
    .unwrap_or(&client);
  let client_id = client_fields
    .get("client_id")
    .and_then(Value::as_str)
    .filter(|s| !s.is_empty())
    .ok_or("OAuth client JSON is missing client_id.")?
    .to_string();
  let client_secret = client_fields
    .get("client_secret")
    .and_then(Value::as_str)
    .unwrap_or("")
    .to_string();
  let refresh_token = token
    .get("refresh_token")
    .and_then(Value::as_str)
    .filter(|s| !s.is_empty())
    .ok_or("Google did not return a refresh token. Revoke the app's access in Google Account permissions and sign in again.")?
    .to_string();

  Ok(OAuthBundle {
    client_id,
    client_secret,
    refresh_token,
  })
}

fn validate_client_json_path(path: &str) -> Result<(), String> {
  let file = Path::new(path);
  if !file.is_file() {
    return Err("OAuth client JSON file does not exist.".to_string());
  }
  let len = fs::metadata(file).map_err(|e| e.to_string())?.len();
  if len == 0 || len > 1_048_576 {
    return Err("OAuth client JSON file must be smaller than 1 MB.".to_string());
  }
  let text = fs::read_to_string(file).map_err(|e| e.to_string())?;
  let value: Value = serde_json::from_str(&text).map_err(|_| "Selected file is not valid JSON.")?;
  let fields = value.get("installed").or_else(|| value.get("web")).unwrap_or(&value);
  let client_id = fields.get("client_id").and_then(Value::as_str).unwrap_or("");
  if !client_id.contains(".apps.googleusercontent.com") {
    return Err("Selected JSON is not a Google OAuth Desktop client file.".to_string());
  }
  Ok(())
}

#[tauri::command(async)]
pub(crate) async fn gmail_oauth_login(
  app: tauri::AppHandle,
  reference: String,
  oauth_client_path: String,
) -> Result<String, String> {
  safe_name(&reference)?;
  validate_client_json_path(&oauth_client_path)?;
  if gmail_binary().is_none() {
    return Err("gwscli was not found; install it before connecting Gmail.".to_string());
  }
  let cancel = {
    let mut map = login_registry()
      .lock()
      .map_err(|_| "Login state lock failed.")?;
    if map.contains_key(&reference) {
      return Err("A Google sign-in is already in progress for this connector.".to_string());
    }
    let flag = Arc::new(AtomicBool::new(false));
    map.insert(reference.clone(), flag.clone());
    flag
  };
  let _guard = LoginGuard {
    key: reference.clone(),
  };

  let session_root = data_dir(&app)?
    .join("connect")
    .join("gwscli-oauth")
    .join(format!("session-{}", unique_suffix()));
  let scratch = session_root.join("home");
  fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(&scratch, fs::Permissions::from_mode(0o700));
  }

  let login_inner: Result<OAuthBundle, String> = async {
    let setup_args = vec![
      "auth".to_string(),
      "setup".to_string(),
      format!("--oauth_client_file={oauth_client_path}"),
    ];
    let setup_app = app.clone();
    let setup_scratch = scratch.clone();
    let setup_cancel = cancel.clone();
    let setup = tokio::task::spawn_blocking(move || {
      run_gwscli(
        &setup_app,
        &setup_args,
        Vec::new(),
        Some(setup_scratch),
        Some(b"Y\n".to_vec()),
        30_000,
        Some(setup_cancel),
        Vec::new(),
        None,
      )
    })
    .await
    .map_err(|e| format!("OAuth setup task failed: {e}"))??;
    if setup.cancelled || cancel.load(Ordering::Relaxed) {
      return Err("Google sign-in was cancelled.".to_string());
    }
    if !setup.success {
      let detail = setup.stderr.trim();
      return Err(if detail.is_empty() {
        "gwscli could not save the OAuth client credentials.".to_string()
      } else {
        truncate_output(detail.to_string(), 1000)
      });
    }

    let login_args = vec![
      "auth".to_string(),
      "login".to_string(),
      "gmail".to_string(),
      "--bundle=readonly".to_string(),
    ];
    let login_app = app.clone();
    let opener_app = app.clone();
    let login_scratch = scratch.clone();
    let login_cancel = cancel.clone();
    let login = tokio::task::spawn_blocking(move || {
      let mut opened = false;
      let on_stdout = move |stdout: &str, _dir: &Path| -> Result<(), String> {
        if !opened
          && let Some(url) = extract_auth_url(stdout)
        {
          opener_app
            .opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|e| format!("Could not open Google sign-in in the browser: {e}"))?;
          opened = true;
        }
        Ok(())
      };
      run_gwscli(
        &login_app,
        &login_args,
        Vec::new(),
        Some(login_scratch),
        None,
        GMAIL_LOGIN_TIMEOUT_MS,
        Some(login_cancel),
        Vec::new(),
        Some(Box::new(on_stdout)),
      )
    })
    .await
    .map_err(|e| format!("OAuth login task failed: {e}"))??;
    if login.cancelled || cancel.load(Ordering::Relaxed) {
      return Err("Google sign-in was cancelled.".to_string());
    }
    if login.timed_out {
      return Err("Google sign-in timed out after 5 minutes; try again.".to_string());
    }
    if !login.success {
      let detail = login.stderr.trim();
      return Err(if detail.is_empty() {
        "Google sign-in did not complete.".to_string()
      } else {
        truncate_output(detail.to_string(), 1000)
      });
    }
    read_oauth_bundle_from_scratch(&scratch)
  }
  .await;

  // Always remove the throwaway HOME containing plaintext token.json first.
  let _ = fs::remove_dir_all(&session_root);

  let mut bundle = login_inner?;
  let refreshed = fetch_access_token(&bundle).await?;
  if let Some(new_refresh) = refreshed.new_refresh_token {
    bundle.refresh_token = new_refresh;
  }
  let verify_app = app.clone();
  let verify_token = refreshed.access_token.clone();
  let list_args = vec!["gmail".to_string(), "list_labels".to_string()];
  tokio::task::spawn_blocking(move || {
    run_gwscli_tool(&verify_app, &list_args, &verify_token, 30_000)
  })
  .await
  .map_err(|e| format!("Gmail verification task failed: {e}"))??;

  set_secret(
    app,
    reference.clone(),
    serde_json::to_string(&bundle).map_err(|e| e.to_string())?,
  )?;
  if let Ok(mut cache) = token_cache().lock() {
    cache.insert(
      reference,
      CachedToken {
        refresh_token: bundle.refresh_token.clone(),
        access_token: refreshed.access_token,
        expires_at: Instant::now()
          + Duration::from_secs(refreshed.expires_in.clamp(60, 86_400)),
      },
    );
  }
  Ok("connected".to_string())
}

#[tauri::command(async)]
pub(crate) fn gmail_oauth_cancel(reference: String) -> Result<(), String> {
  safe_name(&reference)?;
  if let Ok(map) = login_registry().lock()
    && let Some(flag) = map.get(&reference)
  {
    flag.store(true, Ordering::Relaxed);
  }
  Ok(())
}

/// Remove local credentials only: never revoke at Google on Disconnect,
/// because Credential Gift may have copied the same refresh token to another
/// Profile whose connection must keep working (same rule as GitHub).
#[tauri::command(async)]
pub(crate) fn gmail_disconnect(
  app: tauri::AppHandle,
  reference: String,
) -> Result<(), String> {
  safe_name(&reference)?;
  if let Ok(mut cache) = token_cache().lock() {
    cache.remove(&reference);
  }
  remove_secret(app, reference)
}

#[tauri::command(async)]
pub(crate) async fn gmail_cli_status(
  app: tauri::AppHandle,
  reference: String,
) -> Result<GmailCliStatus, String> {
  safe_name(&reference)?;
  let mut status = GmailCliStatus {
    cli: false,
    path: None,
    version: None,
    connected: false,
    error: None,
  };
  let Some(binary) = gmail_binary() else {
    return Ok(status);
  };
  status.cli = true;
  status.path = Some(binary.display().to_string());
  let version_args = vec!["version".to_string()];
  let version_app = app.clone();
  if let Ok(Ok(run)) = tokio::task::spawn_blocking(move || {
    run_gwscli(
      &version_app,
      &version_args,
      Vec::new(),
      None,
      None,
      15_000,
      None,
      Vec::new(),
      None,
    )
  })
  .await
    && run.success
  {
    status.version = run
      .stdout
      .lines()
      .next()
      .and_then(|line| line.split_whitespace().nth(2))
      .map(str::to_string);
  }

  match load_bundle(&app, &reference) {
    Ok(_) => {
      let token_result = access_token_for(&app, &reference).await;
      match token_result {
        Ok(token) => {
          let call_app = app.clone();
          let list_args = vec!["gmail".to_string(), "list_labels".to_string()];
          match tokio::task::spawn_blocking(move || {
            run_gwscli_tool(&call_app, &list_args, &token, 20_000)
          })
          .await
          {
            Ok(Ok(_)) => status.connected = true,
            Ok(Err(e)) => status.error = Some(e),
            Err(e) => status.error = Some(e.to_string()),
          }
        }
        Err(e) => status.error = Some(e),
      }
    }
    Err(e) => {
      // Missing bundle is normal before first connect; only surface real read errors.
      if !e.starts_with("Gmail is not connected.") {
        status.error = Some(e);
      }
    }
  }
  Ok(status)
}

#[tauri::command(async)]
pub(crate) async fn gmail_cli(
  app: tauri::AppHandle,
  reference: String,
  input: GmailCliInput,
) -> Result<String, String> {
  safe_name(&reference)?;
  let args = gmail_tool_argv(&input)?;
  let token = access_token_for(&app, &reference).await?;
  tokio::task::spawn_blocking(move || {
    run_gwscli_tool(&app, &args, &token, GMAIL_TOOL_TIMEOUT_MS)
  })
  .await
  .map_err(|e| format!("gwscli task failed: {e}"))?
}

#[cfg(test)]
mod tests {
  use super::*;

  fn input(action: GmailAction) -> GmailCliInput {
    GmailCliInput {
      action,
      query: None,
      thread_id: None,
      message_id: None,
      page_size: None,
      page_token: None,
    }
  }

  #[test]
  fn fixed_argv_binds_values_with_equals_and_readonly_format() {
    let mut search = input(GmailAction::SearchThreads);
    search.query = Some("--help -is:unread".to_string());
    search.page_size = Some(5);
    let argv = gmail_tool_argv(&search).unwrap();
    assert_eq!(argv[0..2], ["gmail", "search_threads"]);
    assert!(argv.contains(&"--query=--help -is:unread".to_string()));
    assert!(!argv.contains(&"--help".to_string()));

    let mut thread = input(GmailAction::GetThread);
    thread.thread_id = Some("19abc_def".to_string());
    assert_eq!(
      gmail_tool_argv(&thread).unwrap(),
      vec![
        "gmail",
        "get_thread",
        "--threadId=19abc_def",
        "--messageFormat=PLAIN_TEXT"
      ]
    );

    let mut message = input(GmailAction::GetMessage);
    message.message_id = Some("19abc".to_string());
    let argv = gmail_tool_argv(&message).unwrap();
    assert!(argv.contains(&"--messageFormat=PLAIN_TEXT".to_string()));
    assert!(!argv.iter().any(|a| a.contains("RAW") || a.contains("FULL_CONTENT")));
  }

  #[test]
  fn rejects_writeish_fields_bad_ids_and_bad_sizes() {
    let mut search = input(GmailAction::SearchThreads);
    search.page_size = Some(0);
    assert!(gmail_tool_argv(&search).is_err());
    search.page_size = Some(51);
    assert!(gmail_tool_argv(&search).is_err());

    let mut get = input(GmailAction::GetMessage);
    get.message_id = Some("--messageFormat=RAW".to_string());
    assert!(gmail_tool_argv(&get).is_err());
    get.message_id = Some("abc\n".to_string());
    assert!(gmail_tool_argv(&get).is_err());
    get.message_id = Some("abc".to_string());
    get.query = Some("unexpected".to_string());
    assert!(gmail_tool_argv(&get).is_err());

    assert!(serde_json::from_value::<GmailCliInput>(serde_json::json!({
      "action": "send_message",
      "query": "hi"
    }))
    .is_err());
  }

  #[test]
  fn parses_mcp_error_envelope() {
    let envelope = serde_json::json!({
      "content": [{"type": "text", "text": "Request failed: 401"}],
      "isError": true
    })
    .to_string();
    assert_eq!(gws_content_text(&envelope).as_deref(), Some("Request failed: 401"));
  }

  #[test]
  fn auth_url_forces_prompt_consent_preserving_pkce_and_state() {
    // gwscli omits prompt=consent, so Google skips refresh_token on repeat consent.
    let raw = "https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&client_id=123.apps.googleusercontent.com&code_challenge=abc123_-&code_challenge_method=S256&redirect_uri=http%3A%2F%2F127.0.0.1%3A56051%2F&response_type=code&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.readonly+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.labels.readonly&state=s%3D%3D";
    let opened = extract_auth_url(&format!("Please open:\n{raw}\nWaiting...")).unwrap();
    assert_ne!(opened, raw);
    let orig = url::Url::parse(raw).unwrap();
    let fixed = url::Url::parse(&opened).unwrap();
    for key in [
      "access_type",
      "client_id",
      "code_challenge",
      "code_challenge_method",
      "redirect_uri",
      "response_type",
      "scope",
      "state",
    ] {
      let before: Vec<_> = orig
        .query_pairs()
        .filter(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .collect();
      let after: Vec<_> = fixed
        .query_pairs()
        .filter(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .collect();
      assert_eq!(before, after, "{key} changed");
    }
    let prompts: Vec<_> = fixed
      .query_pairs()
      .filter(|(k, _)| k == "prompt")
      .map(|(_, v)| v.into_owned())
      .collect();
    assert_eq!(prompts, vec!["consent".to_string()]);

    // Re-extracting an already-forced URL never duplicates prompt.
    let twice = extract_auth_url(&opened).unwrap();
    assert_eq!(
      url::Url::parse(&twice)
        .unwrap()
        .query_pairs()
        .filter(|(k, _)| k == "prompt")
        .count(),
      1
    );

    assert!(extract_auth_url("https://evil.example.com/o/oauth2/v2/auth?x=1").is_none());
  }

  #[test]
  fn scope_allowlist_rejects_non_readonly_scopes() {
    for scope in ["gmail.compose", "gmail.modify", "mail.google.com"] {
      let full = format!("https://www.googleapis.com/auth/{scope}");
      assert!(!READONLY_SCOPES.contains(&full.as_str()));
    }
  }
}
