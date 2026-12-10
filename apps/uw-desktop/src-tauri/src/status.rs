use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::surface::{Event, HistoryStep, LocalEvent};

const LATEST_INSTANT: u64 = 8_640_000_000_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusKind {
    UpToDate,
    Sending,
    Waiting,
    OfflineLive,
    SignIn,
    SyncFailed,
    Conflicts,
    ReachableDirty,
    Refused,
    UpdateNeeded,
    EraseSoon,
    Revoked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusAction {
    None,
    TryNow,
    SignIn,
    Review,
    GoLive,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RefusedReason {
    NotWired,
    PendingApproval,
    NotPermitted,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StatusView {
    kind: StatusKind,
    at: u64,
    count: u32,
    action: StatusAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reason: Option<RefusedReason>,
}

impl StatusView {
    pub fn offline(at: u64) -> Self {
        Self {
            kind: StatusKind::OfflineLive,
            at,
            count: 0,
            action: StatusAction::None,
            reason: None,
        }
    }

    pub fn checked(self) -> Result<Self, String> {
        let refused = self.kind == StatusKind::Refused;
        if refused == self.reason.is_some() && self.at <= LATEST_INSTANT {
            Ok(self)
        } else {
            Err("not_a_status".to_owned())
        }
    }
}

pub fn status_script(view: &StatusView) -> String {
    let detail = serde_json::to_string(view).unwrap_or_else(|_| "null".to_owned());
    format!("window.dispatchEvent(new CustomEvent('uw-desktop-status',{{detail:{detail}}}))")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncOutcome {
    Synced,
    Offline,
    SignedOut,
    Refused,
    Revoked,
    UpdateNeeded,
}

impl SyncOutcome {
    pub fn event(self) -> Option<Event> {
        (self == Self::Offline).then_some(Event::HostOffline)
    }
}

pub fn local_message(event: &LocalEvent) -> Value {
    match event {
        LocalEvent::Draw(path) => json!({"kind": "draw", "path": path}),
        LocalEvent::Reachable => json!({"kind": "reachable"}),
        LocalEvent::Tick => json!({"kind": "tick"}),
        LocalEvent::Sync => json!({"kind": "sync"}),
        LocalEvent::SignInFailed => json!({"kind": "sign_in_failed"}),
    }
}

pub fn history_script(step: HistoryStep) -> &'static str {
    match step {
        HistoryStep::Back => "history.back()",
        HistoryStep::Forward => "history.forward()",
        HistoryStep::Reload => "location.reload()",
    }
}

#[cfg(test)]
#[path = "status_tests.rs"]
mod tests;
