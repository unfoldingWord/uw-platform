use serde_json::json;

use super::{StatusView, SyncOutcome, history_script, local_message, status_script};
use crate::surface::{Event, HistoryStep, LocalEvent};

const KINDS: [&str; 12] = [
    "up_to_date",
    "sending",
    "waiting",
    "offline_live",
    "sign_in",
    "sync_failed",
    "conflicts",
    "reachable_dirty",
    "refused",
    "update_needed",
    "erase_soon",
    "revoked",
];

fn view(text: serde_json::Value) -> Result<StatusView, String> {
    serde_json::from_value::<StatusView>(text)
        .map_err(|_| "unreadable".to_owned())
        .and_then(StatusView::checked)
}

#[test]
fn reads_every_status_kind_the_copy_publishes() {
    for kind in KINDS {
        let read = view(json!({"kind": kind, "at": 1, "count": 2, "action": "none"}));
        if kind == "refused" {
            assert!(read.is_err(), "{kind}");
        } else {
            assert!(read.is_ok(), "{kind}");
        }
    }
    for action in ["none", "try_now", "sign_in", "review", "go_live"] {
        let read = view(json!({"kind": "sign_in", "at": 1, "count": 0, "action": action}));
        assert!(read.is_ok(), "{action}");
    }
}

#[test]
fn needs_a_reason_on_a_refusal_and_on_nothing_else() {
    for reason in ["not_wired", "pending_approval", "not_permitted"] {
        let refused =
            json!({"kind": "refused", "at": 1, "count": 0, "action": "none", "reason": reason});
        assert!(view(refused).is_ok(), "{reason}");
    }
    let stray =
        json!({"kind": "waiting", "at": 1, "count": 3, "action": "none", "reason": "not_wired"});
    assert!(view(stray).is_err());
}

#[test]
fn refuses_free_text_unknown_fields_and_instants_no_date_can_hold() {
    for bad in [
        json!({"kind": "hello", "at": 1, "count": 0, "action": "none"}),
        json!({"kind": "waiting", "at": 1, "count": 0, "action": "click me"}),
        json!({"kind": "waiting", "at": 1, "count": 0, "action": "none", "text": "<b>"}),
        json!({"kind": "waiting", "at": -1, "count": 0, "action": "none"}),
        json!({"kind": "waiting", "at": 1, "count": -2, "action": "none"}),
        json!({"kind": "waiting", "at": 8_640_000_000_000_001_u64, "count": 0, "action": "none"}),
    ] {
        assert!(view(bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn sends_the_live_page_a_fixed_event_carrying_only_the_view() {
    let shown =
        view(json!({"kind": "waiting", "at": 7, "count": 3, "action": "review"})).expect("view");
    assert_eq!(
        status_script(&shown),
        r#"window.dispatchEvent(new CustomEvent('uw-desktop-status',{detail:{"kind":"waiting","at":7,"count":3,"action":"review"}}))"#
    );
}

#[test]
fn tells_the_live_page_it_is_offline_at_the_given_instant() {
    assert_eq!(
        status_script(&StatusView::offline(1_700_000_000_000)),
        r#"window.dispatchEvent(new CustomEvent('uw-desktop-status',{detail:{"kind":"offline_live","at":1700000000000,"count":0,"action":"none"}}))"#
    );
}

#[test]
fn keeps_the_refusal_reason_in_the_event_sent_to_the_live_page() {
    let refused = view(json!({"kind": "refused", "at": 1, "count": 0, "action": "none", "reason": "pending_approval"}))
        .expect("view");
    assert!(status_script(&refused).contains(r#""reason":"pending_approval""#));
}

#[test]
fn turns_only_an_offline_sync_outcome_into_a_host_event() {
    let offline: SyncOutcome = serde_json::from_value(json!("offline")).expect("outcome");
    assert_eq!(offline.event(), Some(Event::HostOffline));
    for quiet in [
        "synced",
        "signed_out",
        "refused",
        "revoked",
        "update_needed",
    ] {
        let outcome: SyncOutcome = serde_json::from_value(json!(quiet)).expect("outcome");
        assert_eq!(outcome.event(), None, "{quiet}");
    }
    assert!(serde_json::from_value::<SyncOutcome>(json!("ok")).is_err());
}

#[test]
fn names_each_message_to_the_local_webview_by_a_closed_kind() {
    assert_eq!(
        local_message(&LocalEvent::Draw("/pages/a?x=1".to_owned())),
        json!({"kind": "draw", "path": "/pages/a?x=1"})
    );
    assert_eq!(
        local_message(&LocalEvent::Reachable),
        json!({"kind": "reachable"})
    );
    assert_eq!(local_message(&LocalEvent::Tick), json!({"kind": "tick"}));
    assert_eq!(local_message(&LocalEvent::Sync), json!({"kind": "sync"}));
    assert_eq!(
        local_message(&LocalEvent::SignInFailed),
        json!({"kind": "sign_in_failed"})
    );
}

#[test]
fn moves_through_history_with_fixed_scripts_only() {
    assert_eq!(history_script(HistoryStep::Back), "history.back()");
    assert_eq!(history_script(HistoryStep::Forward), "history.forward()");
    assert_eq!(history_script(HistoryStep::Reload), "location.reload()");
}
