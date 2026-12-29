//! Per-session run claims shared by all webviews in one app process.

use std::collections::HashMap;
use std::sync::Mutex;

/// One run per session at a time. Two chat windows on the same session would
/// otherwise append two transcripts at the same head and fork the history.
pub(crate) struct SessionClaim {
    label: String,
    started: std::time::Instant,
}

pub(crate) struct SessionRuns(pub(crate) Mutex<HashMap<String, SessionClaim>>);
const SESSION_RUN_TTL: std::time::Duration = std::time::Duration::from_secs(30 * 60);

#[tauri::command]
pub(crate) fn claim_session_run(
    state: tauri::State<SessionRuns>,
    key: String,
    label: String,
) -> bool {
    let Ok(mut runs) = state.0.lock() else {
        return false;
    };
    claim_run(&mut runs, &key, &label)
}

/// A free key, an expired claim, or the SAME window reclaiming its own claim
/// succeeds; a different window inside the TTL is refused.
fn claim_run(runs: &mut HashMap<String, SessionClaim>, key: &str, label: &str) -> bool {
    if let Some(claim) = runs.get(key) {
        if claim.label != label && claim.started.elapsed() < SESSION_RUN_TTL {
            return false;
        }
    }
    runs.insert(
        key.to_string(),
        SessionClaim {
            label: label.to_string(),
            started: std::time::Instant::now(),
        },
    );
    true
}

#[tauri::command]
pub(crate) fn release_session_run(state: tauri::State<SessionRuns>, key: String) {
    if let Ok(mut runs) = state.0.lock() {
        runs.remove(&key);
    }
}

/// Drop every claim a window owned when it is destroyed.
pub(crate) fn release_session_runs_for_label(state: tauri::State<SessionRuns>, label: &str) {
    if let Ok(mut runs) = state.0.lock() {
        runs.retain(|_, claim| claim.label != label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_claim_reclaims_for_its_own_window_but_blocks_another() {
        let mut runs: HashMap<String, SessionClaim> = HashMap::new();
        assert!(claim_run(&mut runs, "kat:s1", "main"));
        assert!(claim_run(&mut runs, "kat:s1", "main"));
        assert!(!claim_run(&mut runs, "kat:s1", "chat-2"));
        runs.get_mut("kat:s1").unwrap().started =
            std::time::Instant::now() - SESSION_RUN_TTL - std::time::Duration::from_secs(1);
        assert!(claim_run(&mut runs, "kat:s1", "chat-2"));
    }

    #[test]
    fn destroying_a_window_releases_only_its_claims() {
        let mut runs: HashMap<String, SessionClaim> = HashMap::new();
        claim_run(&mut runs, "kat:s1", "main");
        claim_run(&mut runs, "kat:s2", "chat-2");
        runs.retain(|_, claim| claim.label != "main");
        assert!(!runs.contains_key("kat:s1"));
        assert!(runs.contains_key("kat:s2"));
    }
}
