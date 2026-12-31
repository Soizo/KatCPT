//! Read-only Gmail connector through Google's official `gwscli`.
//!
//! OAuth sign-in is a direct standard OAuth 2.0 authorization-code + PKCE
//! loopback flow against Google's token endpoint (with prompt=consent so a
//! refresh token is always issued). Only `{clientId, clientSecret,
//! refreshToken}` is kept — inside the encrypted secrets store — with no
//! intermediate `token.json` written at all. `gwscli` handles all Gmail data
//! calls: Rust refreshes short-lived access tokens and passes them only
//! through `GWSCLI_OAUTH_TOKEN` with fixed read-only argv.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rand::RngCore;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri_plugin_opener::OpenerExt;

use crate::cli_runner::{CliRun, CliRunRequest, find_binary, redact_token, run_cli};
use crate::git::truncate_output;
use crate::secrets::{read_secret, remove_secret, set_secret};
use crate::{data_dir, safe_name};

const GMAIL_TOOL_TIMEOUT_MS: u64 = 60_000;
const GMAIL_LOGIN_TIMEOUT_MS: u64 = 300_000;
const GMAIL_OUTPUT_LIMIT: usize = 32_000;
const GMAIL_QUERY_LIMIT: usize = 1000;
const GMAIL_DEFAULT_PAGE_SIZE: u32 = 20;
const GMAIL_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
// users.getProfile accepts gmail.readonly (already in READONLY_SCOPES), so
// learning the bound address needs no extra OAuth scope or consent item.
const GMAIL_PROFILE_URL: &str =
  "https://gmail.googleapis.com/gmail/v1/users/me/profile";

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
  ListDrafts,
  GetDraft,
  ListFilters,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GmailThreadView {
  Minimal,
  Metadata,
  Summary,
  Ids,
}

impl GmailThreadView {
  fn cli_value(self) -> &'static str {
    match self {
      Self::Minimal => "THREAD_VIEW_MINIMAL",
      Self::Metadata => "THREAD_VIEW_METADATA_ONLY",
      Self::Summary => "THREAD_VIEW_SUMMARY",
      Self::Ids => "THREAD_VIEW_IDS_ONLY",
    }
  }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GmailDraftView {
  Metadata,
  Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GmailFormat {
  Plain,
  Minimal,
  Full,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GmailCliInput {
  pub action: GmailAction,
  pub query: Option<String>,
  pub thread_id: Option<String>,
  pub message_id: Option<String>,
  pub draft_id: Option<String>,
  pub page_size: Option<i64>,
  pub page_token: Option<String>,
  pub thread_view: Option<GmailThreadView>,
  pub draft_view: Option<GmailDraftView>,
  pub format: Option<GmailFormat>,
  pub include_trash: Option<bool>,
}

#[derive(serde::Serialize)]
pub(crate) struct GmailCliStatus {
  cli: bool,
  path: Option<String>,
  version: Option<String>,
  connected: bool,
  email: Option<String>,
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

fn optional_query(value: &Option<String>) -> Result<Option<String>, String> {
  let Some(raw) = value.as_deref() else {
    return Ok(None);
  };
  let query = raw.trim();
  if query.is_empty() {
    return Ok(None);
  }
  if query.len() > GMAIL_QUERY_LIMIT || query.contains('\0') {
    return Err(format!("query must be at most {GMAIL_QUERY_LIMIT} bytes and contain no NUL bytes."));
  }
  Ok(Some(format!("--query={query}")))
}

fn checked_page_token(value: &Option<String>) -> Result<Option<String>, String> {
  let Some(raw) = value.as_deref() else {
    return Ok(None);
  };
  let token = raw.trim();
  if token.is_empty() {
    return Ok(None);
  }
  if token.len() > 2048 || token.chars().any(char::is_control) {
    Err("pageToken must be at most 2048 characters without control characters.".to_string())
  } else {
    Ok(Some(format!("--pageToken={token}")))
  }
}

/// Forgiving like `web_search`: 0 or omitted uses the default (20) and values
/// above 50 clamp to 50 rather than bouncing the model with an error.
fn page_size_arg(value: Option<i64>) -> String {
  let size = match value {
    Some(n) if n > 0 => (n.min(50)) as u32,
    _ => GMAIL_DEFAULT_PAGE_SIZE,
  };
  format!("--pageSize={size}")
}

/// Fixed read-only subcommands only. Optional fields an action does not use
/// are ignored rather than rejected, so a model passing a stray `pageSize`
/// alongside `threadId` gets its answer instead of a validation round-trip.
fn gmail_tool_argv(input: &GmailCliInput) -> Result<Vec<String>, String> {
  let s = |value: &str| value.to_string();
  match input.action {
    GmailAction::SearchThreads => {
      let mut argv = vec![s("gmail"), s("search_threads")];
      if let Some(query) = optional_query(&input.query)? {
        argv.push(query);
      }
      argv.push(page_size_arg(input.page_size));
      if let Some(token) = checked_page_token(&input.page_token)? {
        argv.push(token);
      }
      argv.push(format!(
        "--view={}",
        input.thread_view.unwrap_or(GmailThreadView::Minimal).cli_value()
      ));
      if input.include_trash == Some(true) {
        argv.push(s("--includeTrash"));
      }
      Ok(argv)
    }
    GmailAction::GetThread => {
      let id = checked_id(&input.thread_id, "threadId")?;
      let format = match input.format.unwrap_or(GmailFormat::Plain) {
        GmailFormat::Plain => "PLAIN_TEXT",
        GmailFormat::Minimal => "MINIMAL",
        GmailFormat::Full => "FULL_CONTENT",
      };
      Ok(vec![
        s("gmail"),
        s("get_thread"),
        format!("--threadId={id}"),
        format!("--messageFormat={format}"),
      ])
    }
    GmailAction::GetMessage => {
      let id = checked_id(&input.message_id, "messageId")?;
      let format = match input.format {
        Some(GmailFormat::Full) => "FULL_CONTENT",
        _ => "PLAIN_TEXT",
      };
      Ok(vec![
        s("gmail"),
        s("get_message"),
        format!("--messageId={id}"),
        format!("--messageFormat={format}"),
      ])
    }
    GmailAction::ListLabels => Ok(vec![s("gmail"), s("list_labels")]),
    GmailAction::ListDrafts => {
      let mut argv = vec![s("gmail"), s("list_drafts")];
      if let Some(query) = optional_query(&input.query)? {
        argv.push(query);
      }
      argv.push(page_size_arg(input.page_size));
      if let Some(token) = checked_page_token(&input.page_token)? {
        argv.push(token);
      }
      if input.draft_view == Some(GmailDraftView::Full) {
        argv.push(s("--view=DRAFT_VIEW_FULL"));
      }
      Ok(argv)
    }
    GmailAction::GetDraft => {
      let id = checked_id(&input.draft_id, "draftId")?;
      let format = match input.format {
        Some(GmailFormat::Full) => "FULL_CONTENT",
        _ => "PLAIN_TEXT",
      };
      Ok(vec![
        s("gmail"),
        s("get_draft"),
        format!("--draftId={id}"),
        format!("--messageFormat={format}"),
      ])
    }
    GmailAction::ListFilters => Ok(vec![s("gmail"), s("list_filters")]),
  }
}

fn run_gwscli(
  app: &tauri::AppHandle,
  args: &[String],
  extra_envs: Vec<(String, String)>,
  timeout_ms: u64,
  redact: Vec<String>,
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
    extra_files: Vec::new(),
    timeout_ms,
    redact,
  })
}

fn gws_content_text(stdout: &str) -> Option<String> {
  let value = serde_json::from_str::<Value>(stdout.trim()).ok()?;
  let content = value.get("content")?.as_array()?;
  let parts: Vec<&str> = content.iter().filter_map(|part| part.get("text").and_then(Value::as_str)).collect();
  Some(parts.join("\n"))
}

/// Cap very long body strings inside a JSON value so one giant HTML newsletter
/// cannot crowd out every other message or force mid-JSON truncation.
fn cap_long_bodies(value: &mut Value) {
  match value {
    Value::Object(map) => {
      for (key, child) in map.iter_mut() {
        if (key == "plaintextBody" || key == "htmlBody")
          && let Some(text) = child.as_str()
        {
          let chars: Vec<char> = text.chars().collect();
          if chars.len() > 6000 {
            let prefix: String = chars.into_iter().take(6000).collect();
            *child = Value::String(format!("{prefix}\n… [truncated]"));
          }
        } else {
          cap_long_bodies(child);
        }
      }
    }
    Value::Array(items) => {
      for item in items {
        cap_long_bodies(item);
      }
    }
    _ => {}
  }
}

fn json_len(value: &Value) -> usize {
  serde_json::to_string(value).map(|s| s.len()).unwrap_or(usize::MAX)
}

/// Keep structured results valid JSON under `limit` instead of slicing raw
/// text mid-object: cap long bodies first, then trim the largest list's item
/// count (binary search) while preserving cursors like `nextPageToken`.
fn compact_gmail_value(mut value: Value, limit: usize) -> Value {
  if json_len(&value) <= limit {
    return value;
  }
  cap_long_bodies(&mut value);
  if json_len(&value) <= limit {
    return value;
  }

  let array_key: Option<String> = match &value {
    Value::Object(map) => {
      let preferred = ["threads", "messages", "drafts", "labels", "filters"];
      preferred
        .iter()
        .find(|key| {
          map.get(**key)
            .and_then(Value::as_array)
            .is_some_and(|arr| !arr.is_empty())
        })
        .map(|key| (*key).to_string())
        .or_else(|| {
          map
            .iter()
            .filter(|(_, v)| v.as_array().is_some_and(|arr| !arr.is_empty()))
            .max_by_key(|(_, v)| json_len(v))
            .map(|(k, _)| k.clone())
        })
    }
    _ => None,
  };

  if let Some(key) = array_key
    && let Some(map) = value.as_object_mut()
  {
    let original = map
      .get(&key)
      .and_then(Value::as_array)
      .cloned()
      .unwrap_or_default();
    let mut lo = 0usize;
    let mut hi = original.len();
    while lo < hi {
      let mid = (lo + hi).div_ceil(2);
      map.insert(key.clone(), Value::Array(original[..mid].to_vec()));
      map.insert("truncated".to_string(), Value::Bool(true));
      let size = serde_json::to_string(map).map(|s| s.len()).unwrap_or(usize::MAX);
      if size <= limit {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    map.insert(key, Value::Array(original[..lo].to_vec()));
    map.insert("truncated".to_string(), Value::Bool(true));
    if json_len(&value) <= limit {
      return value;
    }
  }

  let text = serde_json::to_string(&value).unwrap_or_default();
  Value::String(truncate_output(text, limit))
}

fn run_gwscli_value(
  app: &tauri::AppHandle,
  args: &[String],
  token: &str,
  timeout_ms: u64,
) -> Result<Value, String> {
  let run = run_gwscli(
    app,
    args,
    vec![("GWSCLI_OAUTH_TOKEN".to_string(), token.to_string())],
    timeout_ms,
    vec![token.to_string()],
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
    return Ok(Value::Object(serde_json::Map::new()));
  }
  match serde_json::from_str::<Value>(text.trim()) {
    Ok(parsed) => Ok(compact_gmail_value(parsed, GMAIL_OUTPUT_LIMIT)),
    Err(_) => Ok(Value::String(truncate_output(text, GMAIL_OUTPUT_LIMIT))),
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

fn parse_profile_email(value: &Value) -> Result<String, String> {
  let email = value
    .get("emailAddress")
    .and_then(Value::as_str)
    .unwrap_or("")
    .trim();
  if email.is_empty()
    || email.len() > 320
    || !email.contains('@')
    || email.chars().any(char::is_whitespace)
    || email.chars().any(char::is_control)
  {
    return Err("Gmail profile response did not include a valid emailAddress.".to_string());
  }
  Ok(email.to_string())
}

/// Read the authenticated Gmail address via `users.getProfile`. Covered by the
/// existing `gmail.readonly` scope; never requests wider scopes.
async fn fetch_account_email(access_token: &str) -> Result<String, String> {
  let client = reqwest::Client::builder()
    .timeout(Duration::from_secs(15))
    .redirect(reqwest::redirect::Policy::none())
    .build()
    .map_err(|e| e.to_string())?;
  let response = client
    .get(GMAIL_PROFILE_URL)
    .bearer_auth(access_token)
    .send()
    .await
    .map_err(|e| {
      format!(
        "Could not reach Gmail profile endpoint: {}",
        redact_token(&e.to_string(), Some(access_token))
      )
    })?;
  let status = response.status();
  let bytes = response.bytes().await.map_err(|e| e.to_string())?;
  let text = String::from_utf8_lossy(&bytes[..bytes.len().min(65_536)]).into_owned();
  let value: Value = serde_json::from_str(&text)
    .map_err(|_| format!("Gmail profile returned an unreadable response (HTTP {status})."))?;
  if !status.is_success() {
    return Err(format!("Gmail profile request failed (HTTP {status})."));
  }
  parse_profile_email(&value)
}

fn readonly_scope_text_allowed(text: &str) -> bool {
  let scopes: Vec<&str> = text.split_whitespace().collect();
  !scopes.is_empty() && scopes.iter().all(|s| READONLY_SCOPES.contains(s))
}

fn read_client_credentials(path: &str) -> Result<(String, String), String> {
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
  let client_secret = fields
    .get("client_secret")
    .and_then(Value::as_str)
    .unwrap_or("")
    .to_string();
  Ok((client_id.to_string(), client_secret))
}

fn random_url_token() -> String {
  let mut bytes = [0u8; 32];
  rand::rngs::OsRng.fill_bytes(&mut bytes);
  URL_SAFE_NO_PAD.encode(bytes)
}

fn pkce_challenge(verifier: &str) -> String {
  URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn build_auth_url(
  client_id: &str,
  redirect_uri: &str,
  state: &str,
  challenge: &str,
) -> String {
  let mut url = url::Url::parse(GOOGLE_AUTH_URL).expect("fixed Google auth URL");
  url
    .query_pairs_mut()
    .append_pair("client_id", client_id)
    .append_pair("redirect_uri", redirect_uri)
    .append_pair("response_type", "code")
    .append_pair("scope", &READONLY_SCOPES.join(" "))
    .append_pair("access_type", "offline")
    .append_pair("prompt", "consent")
    .append_pair("state", state)
    .append_pair("code_challenge", challenge)
    .append_pair("code_challenge_method", "S256");
  url.to_string()
}

#[derive(Debug, PartialEq, Eq)]
enum CallbackMatch {
  Found(String),
  Denied(String),
  WrongState,
  Ignore,
}

fn parse_callback_request(request: &str, expected_state: &str) -> CallbackMatch {
  let first = request.split("\r\n").next().unwrap_or("");
  let mut parts = first.split_whitespace();
  let method = parts.next().unwrap_or("");
  let target = parts.next().unwrap_or("");
  if method != "GET" || target.is_empty() {
    return CallbackMatch::Ignore;
  }
  let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
    return CallbackMatch::Ignore;
  };
  if url.path() != "/" {
    return CallbackMatch::Ignore;
  }
  let mut code = None;
  let mut state = None;
  let mut error = None;
  for (key, value) in url.query_pairs() {
    match key.as_ref() {
      "code" => code = Some(value.into_owned()),
      "state" => state = Some(value.into_owned()),
      "error" => error = Some(value.into_owned()),
      _ => {}
    }
  }
  if let Some(err) = error {
    return CallbackMatch::Denied(err);
  }
  if state.as_deref() != Some(expected_state) {
    return CallbackMatch::WrongState;
  }
  match code {
    Some(value) if !value.is_empty() => CallbackMatch::Found(value),
    _ => CallbackMatch::WrongState,
  }
}

fn write_http_response(stream: &mut TcpStream, status: &str, body: &str) {
  let response = format!(
    "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
    body.len()
  );
  let _ = stream.write_all(response.as_bytes());
  let _ = stream.flush();
}

fn wait_for_code(
  listener: TcpListener,
  expected_state: String,
  cancel: Arc<AtomicBool>,
) -> Result<String, String> {
  listener
    .set_nonblocking(true)
    .map_err(|e| format!("Could not configure loopback listener: {e}"))?;
  let deadline = Instant::now() + Duration::from_millis(GMAIL_LOGIN_TIMEOUT_MS);
  loop {
    if cancel.load(Ordering::Relaxed) {
      return Err("Google sign-in was cancelled.".to_string());
    }
    if Instant::now() >= deadline {
      return Err("Google sign-in timed out after 5 minutes; try again.".to_string());
    }
    match listener.accept() {
      Ok((mut stream, _)) => {
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut raw = Vec::new();
        let mut chunk = [0u8; 2048];
        while raw.len() < 16_384 {
          match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
              raw.extend_from_slice(&chunk[..n]);
              if raw.windows(4).any(|w| w == b"\r\n\r\n") {
                break;
              }
            }
            Err(_) => break,
          }
        }
        let request = String::from_utf8_lossy(&raw);
        match parse_callback_request(&request, &expected_state) {
          CallbackMatch::Found(code) => {
            write_http_response(
              &mut stream,
              "200 OK",
              "<!doctype html><html><body><h2>Authorization successful!</h2><p>You may close this window and return to KatCPT.</p></body></html>",
            );
            return Ok(code);
          }
          CallbackMatch::Denied(err) => {
            write_http_response(
              &mut stream,
              "400 Bad Request",
              "<!doctype html><html><body><p>Google sign-in was cancelled or denied. You can close this window and retry in KatCPT.</p></body></html>",
            );
            return Err(format!("Google sign-in was not approved ({err})."));
          }
          CallbackMatch::WrongState => {
            write_http_response(
              &mut stream,
              "400 Bad Request",
              "<!doctype html><html><body><p>Stale sign-in request. Return to KatCPT to start a new sign-in.</p></body></html>",
            );
          }
          CallbackMatch::Ignore => {
            let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          }
        }
      }
      Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
        std::thread::sleep(Duration::from_millis(100));
      }
      Err(e) => return Err(format!("Loopback sign-in listener failed: {e}")),
    }
  }
}

async fn exchange_code_for_bundle(
  client_id: String,
  client_secret: String,
  code: String,
  redirect_uri: String,
  verifier: String,
) -> Result<OAuthBundle, String> {
  let client = reqwest::Client::builder()
    .timeout(Duration::from_secs(20))
    .redirect(reqwest::redirect::Policy::none())
    .build()
    .map_err(|e| e.to_string())?;
  let body = {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer
      .append_pair("grant_type", "authorization_code")
      .append_pair("code", &code)
      .append_pair("redirect_uri", &redirect_uri)
      .append_pair("client_id", &client_id)
      .append_pair("code_verifier", &verifier);
    if !client_secret.is_empty() {
      serializer.append_pair("client_secret", &client_secret);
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
  let value: Value = serde_json::from_str(&text).map_err(|_| {
    format!(
      "Google OAuth token exchange failed (HTTP {status}): {}",
      truncate_output(redact_token(&text, Some(&client_secret)), 500)
    )
  })?;
  if !status.is_success() {
    let message = value
      .get("error_description")
      .and_then(Value::as_str)
      .or_else(|| value.get("error").and_then(Value::as_str))
      .unwrap_or("Token exchange failed");
    return Err(format!(
      "Google OAuth: {}",
      redact_token(message, Some(&client_secret))
    ));
  }
  if let Some(scope) = value.get("scope").and_then(Value::as_str)
    && !readonly_scope_text_allowed(scope)
  {
    return Err("Google OAuth returned non-read-only scopes; refusing them.".to_string());
  }
  let refresh_token = value
    .get("refresh_token")
    .and_then(Value::as_str)
    .filter(|s| !s.is_empty())
    .ok_or("Google token response did not include refresh_token despite prompt=consent.")?
    .to_string();

  Ok(OAuthBundle {
    client_id,
    client_secret,
    refresh_token,
  })
}

#[tauri::command(async)]
pub(crate) async fn gmail_oauth_login(
  app: tauri::AppHandle,
  reference: String,
  oauth_client_path: String,
) -> Result<String, String> {
  safe_name(&reference)?;
  let (client_id, client_secret) = read_client_credentials(&oauth_client_path)?;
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

  let listener = TcpListener::bind("127.0.0.1:0")
    .map_err(|e| format!("Could not start local sign-in listener: {e}"))?;
  let port = listener.local_addr().map_err(|e| e.to_string())?.port();
  let redirect_uri = format!("http://127.0.0.1:{port}/");
  let verifier = random_url_token();
  let state = random_url_token();
  let challenge = pkce_challenge(&verifier);
  let auth_url = build_auth_url(&client_id, &redirect_uri, &state, &challenge);

  app
    .opener()
    .open_url(auth_url.as_str(), None::<&str>)
    .map_err(|e| format!("Could not open Google sign-in in the browser: {e}"))?;

  let code = tokio::task::spawn_blocking(move || {
    wait_for_code(listener, state, cancel)
  })
  .await
  .map_err(|e| format!("OAuth listener task failed: {e}"))??;

  let mut bundle = exchange_code_for_bundle(
    client_id,
    client_secret,
    code,
    redirect_uri,
    verifier,
  )
  .await?;
  let refreshed = fetch_access_token(&bundle).await?;
  if let Some(new_refresh) = refreshed.new_refresh_token {
    bundle.refresh_token = new_refresh;
  }
  let verify_app = app.clone();
  let verify_token = refreshed.access_token.clone();
  let list_args = vec!["gmail".to_string(), "list_labels".to_string()];
  tokio::task::spawn_blocking(move || {
    run_gwscli_value(&verify_app, &list_args, &verify_token, 30_000)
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
    email: None,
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
      15_000,
      Vec::new(),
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
          let call_token = token.clone();
          let list_args = vec!["gmail".to_string(), "list_labels".to_string()];
          match tokio::task::spawn_blocking(move || {
            run_gwscli_value(&call_app, &list_args, &call_token, 20_000)
          })
          .await
          {
            Ok(Ok(_)) => {
              status.connected = true;
              // Best-effort address lookup: a transient profile failure must
              // never mark a working token disconnected; UI keeps prior email.
              status.email = fetch_account_email(&token).await.ok();
            }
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
) -> Result<Value, String> {
  safe_name(&reference)?;
  let args = gmail_tool_argv(&input)?;
  let token = access_token_for(&app, &reference).await?;
  tokio::task::spawn_blocking(move || {
    run_gwscli_value(&app, &args, &token, GMAIL_TOOL_TIMEOUT_MS)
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
      draft_id: None,
      page_size: None,
      page_token: None,
      thread_view: None,
      draft_view: None,
      format: None,
      include_trash: None,
    }
  }

  #[test]
  fn fixed_argv_covers_all_seven_readonly_actions() {
    let mut search = input(GmailAction::SearchThreads);
    search.query = Some("-is:starred from:alice".to_string());
    search.page_size = Some(5);
    search.thread_view = Some(GmailThreadView::Summary);
    search.include_trash = Some(true);
    search.page_token = Some("tok 1".to_string());
    let argv = gmail_tool_argv(&search).unwrap();
    assert_eq!(argv[0..2], ["gmail", "search_threads"]);
    assert!(argv.contains(&"--query=-is:starred from:alice".to_string()));
    assert!(argv.contains(&"--pageSize=5".to_string()));
    assert!(argv.contains(&"--view=THREAD_VIEW_SUMMARY".to_string()));
    assert!(argv.contains(&"--includeTrash".to_string()));
    assert!(argv.contains(&"--pageToken=tok 1".to_string()));
    assert!(!argv.contains(&"-is:starred".to_string()));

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
    thread.format = Some(GmailFormat::Minimal);
    assert!(gmail_tool_argv(&thread).unwrap().contains(&"--messageFormat=MINIMAL".to_string()));
    thread.format = Some(GmailFormat::Full);
    assert!(gmail_tool_argv(&thread).unwrap().contains(&"--messageFormat=FULL_CONTENT".to_string()));

    let mut message = input(GmailAction::GetMessage);
    message.message_id = Some("19abc".to_string());
    let argv = gmail_tool_argv(&message).unwrap();
    assert!(argv.contains(&"--messageFormat=PLAIN_TEXT".to_string()));
    assert!(!argv.iter().any(|a| a.contains("RAW")));
    message.format = Some(GmailFormat::Full);
    assert!(gmail_tool_argv(&message).unwrap().contains(&"--messageFormat=FULL_CONTENT".to_string()));

    assert_eq!(
      gmail_tool_argv(&input(GmailAction::ListLabels)).unwrap(),
      vec!["gmail", "list_labels"]
    );
    assert_eq!(
      gmail_tool_argv(&input(GmailAction::ListFilters)).unwrap(),
      vec!["gmail", "list_filters"]
    );

    let drafts_default = gmail_tool_argv(&input(GmailAction::ListDrafts)).unwrap();
    assert_eq!(drafts_default[0..2], ["gmail", "list_drafts"]);
    assert!(!drafts_default.iter().any(|a| a.starts_with("--view")));
    let mut draft_full = input(GmailAction::ListDrafts);
    draft_full.draft_view = Some(GmailDraftView::Full);
    draft_full.query = Some("from:bob".to_string());
    let argv = gmail_tool_argv(&draft_full).unwrap();
    assert!(argv.contains(&"--view=DRAFT_VIEW_FULL".to_string()));
    assert!(argv.contains(&"--query=from:bob".to_string()));

    let mut get_draft = input(GmailAction::GetDraft);
    get_draft.draft_id = Some("r-123_abc".to_string());
    assert_eq!(
      gmail_tool_argv(&get_draft).unwrap(),
      vec!["gmail", "get_draft", "--draftId=r-123_abc", "--messageFormat=PLAIN_TEXT"]
    );
  }

  #[test]
  fn ignores_irrelevant_fields_and_clamps_page_size() {
    let mut get = input(GmailAction::GetMessage);
    get.message_id = Some("abc".to_string());
    get.query = Some("unrelated query".to_string());
    get.page_size = Some(50);
    get.thread_id = Some("other".to_string());
    let argv = gmail_tool_argv(&get).unwrap();
    assert!(!argv.iter().any(|a| a.starts_with("--query") || a.starts_with("--pageSize") || a.starts_with("--threadId")));

    let mut search = input(GmailAction::SearchThreads);
    for (given, expected) in [(Some(-3), "--pageSize=20"), (Some(0), "--pageSize=20"), (None, "--pageSize=20"), (Some(500), "--pageSize=50"), (Some(7), "--pageSize=7")] {
      search.page_size = given;
      assert!(gmail_tool_argv(&search).unwrap().contains(&expected.to_string()));
    }
    search.query = Some("   ".to_string());
    search.page_token = Some("".to_string());
    let argv = gmail_tool_argv(&search).unwrap();
    assert!(!argv.iter().any(|a| a.starts_with("--query") || a.starts_with("--pageToken")));
  }

  #[test]
  fn rejects_bad_required_ids_unknown_fields_and_non_readonly_enums() {
    assert!(gmail_tool_argv(&input(GmailAction::GetThread)).is_err());
    assert!(gmail_tool_argv(&input(GmailAction::GetDraft)).is_err());

    let mut get = input(GmailAction::GetMessage);
    for bad in ["--messageFormat=RAW", "abc def", "abc\n", ""] {
      get.message_id = Some(bad.to_string());
      assert!(gmail_tool_argv(&get).is_err(), "{bad} should fail");
    }

    let mut search = input(GmailAction::SearchThreads);
    search.query = Some("x".repeat(GMAIL_QUERY_LIMIT + 1));
    assert!(gmail_tool_argv(&search).is_err());

    assert!(serde_json::from_value::<GmailCliInput>(serde_json::json!({
      "action": "get_message",
      "messageId": "abc",
      "to": "evil@example.com"
    }))
    .is_err());
    for write_action in ["send_message", "reply", "create_draft", "trash_message", "label_message"] {
      assert!(serde_json::from_value::<GmailCliInput>(serde_json::json!({
        "action": write_action
      }))
      .is_err());
    }
  }

  #[test]
  fn compacts_oversized_payload_as_valid_json_and_keeps_cursor() {
    let big = "body text ".repeat(3000);
    let value = serde_json::json!({
      "nextPageToken": "cursor-123",
      "resultCountEstimate": 50,
      "threads": (0..50).map(|i| serde_json::json!({
        "id": format!("t{i}"),
        "messages": [{ "plaintextBody": big, "subject": format!("Subject {i}") }]
      })).collect::<Vec<_>>()
    });
    let compacted = compact_gmail_value(value, GMAIL_OUTPUT_LIMIT);
    let serialized = serde_json::to_string(&compacted).unwrap();
    assert!(serialized.len() <= GMAIL_OUTPUT_LIMIT, "len={}", serialized.len());
    assert_eq!(compacted["nextPageToken"], "cursor-123");
    assert_eq!(compacted["truncated"], true);

    let single = serde_json::json!({ "id": "m1", "plaintextBody": "x".repeat(60_000) });
    let compacted_single = compact_gmail_value(single, GMAIL_OUTPUT_LIMIT);
    assert!(json_len(&compacted_single) <= GMAIL_OUTPUT_LIMIT);
    assert!(compacted_single["plaintextBody"].as_str().unwrap().contains("[truncated]"));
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
  fn pkce_challenge_matches_rfc7636_vector() {
    assert_eq!(
      pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
  }

  #[test]
  fn auth_url_requests_offline_consent_pkce_and_readonly_scopes() {
    let raw = build_auth_url(
      "123.apps.googleusercontent.com",
      "http://127.0.0.1:45678/",
      "state123",
      "challenge456",
    );
    let url = url::Url::parse(&raw).unwrap();
    assert_eq!(url.host_str(), Some("accounts.google.com"));
    let get = |key: &str| -> Vec<String> {
      url
        .query_pairs()
        .filter(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .collect()
    };
    assert_eq!(get("prompt"), vec!["consent"]);
    assert_eq!(get("access_type"), vec!["offline"]);
    assert_eq!(get("response_type"), vec!["code"]);
    assert_eq!(get("code_challenge"), vec!["challenge456"]);
    assert_eq!(get("code_challenge_method"), vec!["S256"]);
    assert_eq!(get("redirect_uri"), vec!["http://127.0.0.1:45678/"]);
    assert_eq!(get("state"), vec!["state123"]);
    let scope = get("scope");
    assert!(readonly_scope_text_allowed(&scope[0]));
    assert!(!scope[0].contains("modify") && !scope[0].contains("compose"));
  }

  #[test]
  fn loopback_listener_ignores_favicon_and_returns_decoded_code() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = std::thread::spawn(move || {
      wait_for_code(
        listener,
        "expected-state".to_string(),
        Arc::new(AtomicBool::new(false)),
      )
    });

    let mut fav = TcpStream::connect(("127.0.0.1", port)).unwrap();
    fav
      .set_read_timeout(Some(Duration::from_secs(3)))
      .unwrap();
    fav
      .write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: localhost\r\n\r\n")
      .unwrap();
    let mut buf = [0u8; 128];
    let _ = fav.read(&mut buf).unwrap();

    let mut cb = TcpStream::connect(("127.0.0.1", port)).unwrap();
    cb.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    cb
      .write_all(
        b"GET /?code=abc%2F123&state=expected-state HTTP/1.1\r\nHost: localhost\r\n\r\n",
      )
      .unwrap();
    let mut response = String::new();
    cb.read_to_string(&mut response).unwrap();
    assert!(response.contains("Authorization successful!"));
    assert_eq!(handle.join().unwrap().unwrap(), "abc/123");

    assert_eq!(
      parse_callback_request(
        "GET /?code=x&state=wrong HTTP/1.1\r\n\r\n",
        "expected-state"
      ),
      CallbackMatch::WrongState
    );
    assert_eq!(
      parse_callback_request(
        "GET /?error=access_denied&state=expected-state HTTP/1.1\r\n\r\n",
        "expected-state"
      ),
      CallbackMatch::Denied("access_denied".to_string())
    );
  }

  #[test]
  fn parses_only_valid_profile_email_addresses() {
    assert_eq!(
      parse_profile_email(&serde_json::json!({ "emailAddress": "  Alice@gmail.com " })).unwrap(),
      "Alice@gmail.com"
    );
    for bad in [
      serde_json::json!({}),
      serde_json::json!({ "emailAddress": "" }),
      serde_json::json!({ "emailAddress": "not-an-email" }),
      serde_json::json!({ "emailAddress": "a b@example.com" }),
      serde_json::json!({ "emailAddress": "a\n@example.com" }),
      serde_json::json!({ "emailAddress": 42 }),
    ] {
      assert!(parse_profile_email(&bad).is_err(), "{bad} should fail");
    }
  }

  #[test]
  fn scope_allowlist_rejects_non_readonly_scopes() {
    for scope in ["gmail.compose", "gmail.modify", "mail.google.com"] {
      let full = format!("https://www.googleapis.com/auth/{scope}");
      assert!(!READONLY_SCOPES.contains(&full.as_str()));
    }
  }
}
