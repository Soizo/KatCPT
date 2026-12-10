//! Per-window agent ownership and per-session run locks: which chat window
//! owns which agent, which window was focused last, and which session already
//! has a run in flight.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::{Emitter, Manager};

/// Per-window agent ownership. Each chat window picks its own agent; the
/// last focused window's agent is what Preferences → This Agent edits and
/// what a picker looks for before switching the current window.
#[derive(Default)]
pub(crate) struct ChatAgentState {
  pub(crate) agents: HashMap<String, String>,
  /// Focus order per window; the highest value is the most recent window.
  pub(crate) focus: HashMap<String, u64>,
  order: u64,
  pub(crate) last: Option<String>,
}
pub(crate) struct ChatAgents(pub(crate) Mutex<ChatAgentState>);

fn emit_active_chat_agent(app: &tauri::AppHandle, agent: &str) {
  let _ = app.emit("katcpt:active-chat-agent", agent);
}

pub(crate) fn most_recent(guard: &ChatAgentState) -> Option<String> {
  guard
    .agents
    .keys()
    .max_by_key(|label| guard.focus.get(*label).copied().unwrap_or(0))
    .cloned()
}

/// Mark a window as the most recently focused one.
fn touch_label(guard: &mut ChatAgentState, label: &str) {
  guard.order += 1;
  let order = guard.order;
  guard.focus.insert(label.to_string(), order);
}

#[tauri::command]
pub(crate) fn set_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  label: String,
  agent: String,
) {
  let emit = {
    let Ok(mut guard) = state.0.lock() else {
      return;
    };
    guard.agents.insert(label.clone(), agent.clone());
    // A newly created window registers before it is focused; only the launch
    // window claims the "last" slot on registration by default.
    if guard.last.as_deref() == Some(&label) || guard.last.is_none() {
      touch_label(&mut guard, &label);
      guard.last = Some(label);
      true
    } else {
      false
    }
  };
  if emit {
    emit_active_chat_agent(&app, &agent);
  }
}

#[tauri::command]
pub(crate) fn touch_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  label: String,
) {
  let agent = {
    let Ok(mut guard) = state.0.lock() else {
      return;
    };
    let Some(agent) = guard.agents.get(&label).cloned() else {
      return;
    };
    touch_label(&mut guard, &label);
    guard.last = Some(label);
    agent
  };
  emit_active_chat_agent(&app, &agent);
}

/// Focus an existing window for the agent. Returns false when no window owns
/// it, which tells the caller to switch the current window instead.
#[tauri::command]
pub(crate) fn focus_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  agent: String,
) -> bool {
  let label = {
    let Ok(mut guard) = state.0.lock() else {
      return false;
    };
    let mut labels: Vec<String> = guard
      .agents
      .iter()
      .filter(|(_, owned)| *owned == &agent)
      .map(|(label, _)| label.clone())
      .collect();
    labels.sort_by_key(|label| std::cmp::Reverse(guard.focus.get(label).copied().unwrap_or(0)));
    let mut found = None;
    for label in labels {
      if app.get_webview_window(&label).is_some() {
        found = Some(label);
        break;
      }
      guard.agents.remove(&label);
      guard.focus.remove(&label);
    }
    let Some(label) = found else {
      return false;
    };
    touch_label(&mut guard, &label);
    guard.last = Some(label.clone());
    label
  };
  if let Some(window) = app.get_webview_window(&label) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
  emit_active_chat_agent(&app, &agent);
  true
}

/// Preferences picked an agent with no window to focus. Move the last
/// focused chat window to it; the window applies the change locally.
#[tauri::command]
pub(crate) fn switch_last_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
  agent: String,
) -> bool {
  let label = {
    let Ok(mut guard) = state.0.lock() else {
      return false;
    };
    if let Some(stale) = guard.last.clone() {
      if app.get_webview_window(&stale).is_none() {
        guard.agents.remove(&stale);
        guard.focus.remove(&stale);
        guard.last = most_recent(&guard);
      }
    }
    let Some(label) = guard.last.clone() else {
      return false;
    };
    guard.agents.insert(label.clone(), agent.clone());
    touch_label(&mut guard, &label);
    guard.last = Some(label.clone());
    label
  };
  let _ = app.emit_to(label, "katcpt:switch-agent", agent.clone());
  emit_active_chat_agent(&app, &agent);
  true
}

#[tauri::command]
pub(crate) fn last_chat_agent(
  app: tauri::AppHandle,
  state: tauri::State<ChatAgents>,
) -> Option<String> {
  let Ok(mut guard) = state.0.lock() else {
    return None;
  };
  if let Some(stale) = guard.last.clone() {
    if app.get_webview_window(&stale).is_none() {
      guard.agents.remove(&stale);
      guard.focus.remove(&stale);
      guard.last = most_recent(&guard);
    }
  }
  let label = guard.last.clone()?;
  guard.agents.get(&label).cloned()
}

/// One run per session at a time. Two chat windows on the same session would
/// otherwise append two transcripts at the same head and fork the history.
/// The timestamp lets a crashed webview's claim expire instead of locking the
/// session until the app exits.
pub(crate) struct SessionRuns(pub(crate) Mutex<HashMap<String, std::time::Instant>>);
const SESSION_RUN_TTL: std::time::Duration = std::time::Duration::from_secs(30 * 60);

#[tauri::command]
pub(crate) fn claim_session_run(state: tauri::State<SessionRuns>, key: String) -> bool {
  let Ok(mut runs) = state.0.lock() else {
    return false;
  };
  if let Some(started) = runs.get(&key) {
    if started.elapsed() < SESSION_RUN_TTL {
      return false;
    }
  }
  runs.insert(key, std::time::Instant::now());
  true
}

#[tauri::command]
pub(crate) fn release_session_run(state: tauri::State<SessionRuns>, key: String) {
  if let Ok(mut runs) = state.0.lock() {
    runs.remove(&key);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn most_recent_chat_moves_off_a_closed_window() {
    let mut state = ChatAgentState::default();
    state.agents.insert("main".into(), "alpha".into());
    touch_label(&mut state, "main");
    state.agents.insert("chat-1".into(), "beta".into());
    touch_label(&mut state, "chat-1");
    assert_eq!(most_recent(&state), Some("chat-1".to_string()));

    state.agents.remove("chat-1");
    state.focus.remove("chat-1");
    assert_eq!(most_recent(&state), Some("main".to_string()));
    assert_eq!(state.agents.get("main"), Some(&"alpha".to_string()));
  }
}
