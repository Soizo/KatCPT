//! Per-session run claims shared by all webviews in one app process.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// One run per session at a time. Two chat windows on the same session would
/// otherwise append two transcripts at the same head and fork the history.
pub(crate) struct SessionClaim {
  label: String,
  token: String,
  touched: Instant,
}

pub(crate) struct SessionRuns(pub(crate) Mutex<HashMap<String, SessionClaim>>);
const SESSION_RUN_TTL: Duration = Duration::from_secs(5 * 60);
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

/// Process-local monotonic token combined with the pid so a reclaimed or
/// expired lease never reuses an older owner's token.
fn next_token() -> String {
  let seq = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
  format!("{}:{seq}", std::process::id())
}

#[tauri::command]
pub(crate) fn claim_session_run(
  state: tauri::State<SessionRuns>,
  key: String,
  label: String,
) -> Option<String> {
  let Ok(mut runs) = state.0.lock() else {
    return None;
  };
  claim_run(&mut runs, &key, &label)
}

/// A free key, an expired claim, or the SAME window reclaiming its own claim
/// succeeds with a fresh token (invalidating any previous token); a different
/// window inside the TTL is refused.
fn claim_run(runs: &mut HashMap<String, SessionClaim>, key: &str, label: &str) -> Option<String> {
  if let Some(claim) = runs.get(key) {
    if claim.label != label && claim.touched.elapsed() < SESSION_RUN_TTL {
      return None;
    }
  }
  let token = next_token();
  runs.insert(
    key.to_string(),
    SessionClaim {
      label: label.to_string(),
      token: token.clone(),
      touched: Instant::now(),
    },
  );
  Some(token)
}

#[tauri::command]
pub(crate) fn heartbeat_session_run(
  state: tauri::State<SessionRuns>,
  key: String,
  label: String,
  token: String,
) -> bool {
  let Ok(mut runs) = state.0.lock() else {
    return false;
  };
  heartbeat_run(&mut runs, &key, &label, &token)
}

fn heartbeat_run(
  runs: &mut HashMap<String, SessionClaim>,
  key: &str,
  label: &str,
  token: &str,
) -> bool {
  match runs.get_mut(key) {
    Some(claim) if claim.label == label && claim.token == token => {
      claim.touched = Instant::now();
      true
    }
    _ => false,
  }
}

#[tauri::command]
pub(crate) fn release_session_run(
  state: tauri::State<SessionRuns>,
  key: String,
  label: String,
  token: String,
) {
  if let Ok(mut runs) = state.0.lock() {
    release_run(&mut runs, &key, &label, &token);
  }
}

fn release_run(runs: &mut HashMap<String, SessionClaim>, key: &str, label: &str, token: &str) {
  if runs
    .get(key)
    .is_some_and(|claim| claim.label == label && claim.token == token)
  {
    runs.remove(key);
  }
}

/// Whether any listed run-claim key is held by a live (unexpired) run. A
/// poisoned lock reports busy so an agent folder move never races a run.
pub(crate) fn has_active_claims(runs: &SessionRuns, keys: &[String]) -> bool {
  let Ok(map) = runs.0.lock() else { return true };
  keys.iter().any(|key| {
    map
      .get(key)
      .is_some_and(|claim| claim.touched.elapsed() < SESSION_RUN_TTL)
  })
}

#[cfg(test)]
pub(crate) fn session_runs_with_claim(key: &str) -> SessionRuns {
  let mut map = HashMap::new();
  claim_run(&mut map, key, "test-window").unwrap();
  SessionRuns(Mutex::new(map))
}

/// Drop every claim a window owned when it is destroyed.
pub(crate) fn release_session_runs_for_label(state: tauri::State<SessionRuns>, label: &str) {
  if let Ok(mut runs) = state.0.lock() {
    release_runs_for_label(&mut runs, label);
  }
}

fn release_runs_for_label(runs: &mut HashMap<String, SessionClaim>, label: &str) {
  runs.retain(|_, claim| claim.label != label);
}

#[cfg(test)]
mod tests {
  use super::*;

  fn expire(runs: &mut HashMap<String, SessionClaim>, key: &str) {
    runs.get_mut(key).unwrap().touched =
      Instant::now() - SESSION_RUN_TTL - Duration::from_secs(1);
  }

  #[test]
  fn a_session_claim_reclaims_for_its_own_window_but_blocks_another() {
    let mut runs: HashMap<String, SessionClaim> = HashMap::new();
    let first = claim_run(&mut runs, "kat:s1", "main").unwrap();
    let second = claim_run(&mut runs, "kat:s1", "main").unwrap();
    assert_ne!(first, second);
    assert_eq!(claim_run(&mut runs, "kat:s1", "chat-2"), None);
    expire(&mut runs, "kat:s1");
    let third = claim_run(&mut runs, "kat:s1", "chat-2").unwrap();
    assert_ne!(third, second);
  }

  #[test]
  fn expired_lease_taken_over_by_another_label_ignores_old_owner() {
    let mut runs: HashMap<String, SessionClaim> = HashMap::new();
    let token_a = claim_run(&mut runs, "kat:s1", "main").unwrap();
    expire(&mut runs, "kat:s1");
    let token_b = claim_run(&mut runs, "kat:s1", "chat-2").unwrap();
    assert_ne!(token_a, token_b);

    let before = Instant::now() - Duration::from_secs(30);
    runs.get_mut("kat:s1").unwrap().touched = before;
    assert!(!heartbeat_run(&mut runs, "kat:s1", "main", &token_a));
    assert_eq!(runs.get("kat:s1").unwrap().touched, before);

    release_run(&mut runs, "kat:s1", "main", &token_a);
    let claim = runs.get("kat:s1").unwrap();
    assert_eq!(claim.label, "chat-2");
    assert_eq!(claim.token, token_b);

    assert!(heartbeat_run(&mut runs, "kat:s1", "chat-2", &token_b));
    assert!(runs.get("kat:s1").unwrap().touched > before);
  }

  #[test]
  fn reclaiming_the_same_label_invalidates_the_previous_token() {
    let mut runs: HashMap<String, SessionClaim> = HashMap::new();
    let old_token = claim_run(&mut runs, "kat:s1", "main").unwrap();

    let before = Instant::now() - Duration::from_secs(30);
    runs.get_mut("kat:s1").unwrap().touched = before;
    assert!(!heartbeat_run(&mut runs, "kat:s1", "chat-2", &old_token));
    release_run(&mut runs, "kat:s1", "chat-2", &old_token);
    assert_eq!(runs.get("kat:s1").unwrap().touched, before);

    let new_token = claim_run(&mut runs, "kat:s1", "main").unwrap();
    assert_ne!(old_token, new_token);
    runs.get_mut("kat:s1").unwrap().touched = before;

    assert!(!heartbeat_run(&mut runs, "kat:s1", "main", &old_token));
    assert_eq!(runs.get("kat:s1").unwrap().touched, before);
    release_run(&mut runs, "kat:s1", "main", &old_token);
    assert_eq!(runs.get("kat:s1").unwrap().token, new_token);

    assert!(heartbeat_run(&mut runs, "kat:s1", "main", &new_token));
    assert!(runs.get("kat:s1").unwrap().touched > before);
    release_run(&mut runs, "kat:s1", "main", &new_token);
    assert!(!runs.contains_key("kat:s1"));
  }

  #[test]
  fn active_claims_check_ignores_missing_and_expired_claims() {
    let runs = session_runs_with_claim("kat:s1");
    assert!(!has_active_claims(&runs, &["kat:s2".to_string()]));
    assert!(has_active_claims(
      &runs,
      &["kat:s2".to_string(), "kat:s1".to_string()]
    ));
    runs.0.lock().unwrap().get_mut("kat:s1").unwrap().touched =
      Instant::now() - SESSION_RUN_TTL - Duration::from_secs(1);
    assert!(!has_active_claims(&runs, &["kat:s1".to_string()]));
  }

  #[test]
  fn destroying_a_window_releases_only_its_claims() {
    let mut runs: HashMap<String, SessionClaim> = HashMap::new();
    let main_token = claim_run(&mut runs, "kat:s1", "main").unwrap();
    let other_token = claim_run(&mut runs, "kat:s2", "chat-2").unwrap();
    let other_main_token = claim_run(&mut runs, "kat:s3", "main").unwrap();
    assert_ne!(main_token, other_main_token);

    release_runs_for_label(&mut runs, "main");
    assert!(!runs.contains_key("kat:s1"));
    assert!(!runs.contains_key("kat:s3"));
    assert_eq!(runs.get("kat:s2").unwrap().token, other_token);
  }
}
