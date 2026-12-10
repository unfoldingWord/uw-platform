use std::collections::BTreeSet;
use std::path::Path;

use serde_json::Value;

const CONF: &str = include_str!("../tauri.conf.json");
const CAPABILITY: &str = include_str!("../capabilities/local.json");
const BUILD: &str = include_str!("../build.rs");
const HOST: &str = include_str!("lib.rs");

fn json(text: &str) -> Value {
    serde_json::from_str(text).expect("valid json")
}

fn quoted_between(text: &str, start: &str, end: &str) -> Vec<String> {
    let from = text.find(start).expect("start marker") + start.len();
    let to = from + text[from..].find(end).expect("end marker");
    text[from..to]
        .split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

fn build_commands() -> BTreeSet<String> {
    quoted_between(BUILD, "COMMANDS: &[&str] = &[", "];")
        .into_iter()
        .collect()
}

fn handled_commands() -> BTreeSet<String> {
    let from = HOST.find("generate_handler![").expect("handler list");
    let to = from + HOST[from..].find(']').expect("handler end");
    HOST[from..to]
        .split(|c: char| c == ',' || c.is_whitespace() || c == '[')
        .filter_map(|item| item.rsplit("::").next())
        .filter(|name| !name.is_empty() && *name != "generate_handler!")
        .map(str::to_owned)
        .collect()
}

fn permission_of(command: &str) -> String {
    format!("allow-{}", command.replace('_', "-"))
}

#[test]
fn loads_only_the_bundled_files_and_never_a_dev_server() {
    let conf = json(CONF);
    assert!(conf["build"].get("devUrl").is_none());
    assert_eq!(conf["build"]["frontendDist"], "../dist");
}

#[test]
fn builds_the_window_in_code_and_leaves_the_prototype_unfrozen_for_the_live_editor() {
    let conf = json(CONF);
    assert_eq!(conf["app"]["windows"], Value::Array(Vec::new()));
    assert_eq!(conf["app"]["security"]["freezePrototype"], false);
    assert_eq!(
        conf["app"]["security"]["capabilities"],
        serde_json::json!(["local"])
    );
}

#[test]
fn grants_the_one_capability_to_the_local_webview_alone() {
    let capability = json(CAPABILITY);
    assert_eq!(capability["identifier"], "local");
    assert_eq!(capability["local"], true);
    assert_eq!(capability["webviews"], serde_json::json!(["local"]));
    assert!(capability.get("windows").is_none());
    assert!(capability.get("remote").is_none());
}

#[test]
fn keeps_no_other_capability_file_and_none_names_the_live_webview() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let names: Vec<String> = std::fs::read_dir(folder)
        .expect("capabilities folder")
        .map(|entry| {
            entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    assert_eq!(names, vec!["local.json".to_owned()]);
    assert!(!CAPABILITY.contains("\"live\""));
    assert!(!CAPABILITY.contains("\"main\""));
}

#[test]
fn grants_exactly_the_built_commands_and_listening_for_events() {
    let capability = json(CAPABILITY);
    let granted: BTreeSet<String> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|item| item.as_str().expect("a permission name").to_owned())
        .collect();
    let mut wanted: BTreeSet<String> = build_commands().iter().map(|c| permission_of(c)).collect();
    wanted.insert("core:event:allow-listen".to_owned());
    assert_eq!(granted, wanted);
}

#[test]
fn handles_exactly_the_built_commands() {
    assert_eq!(handled_commands(), build_commands());
}

#[test]
fn keeps_the_commands_the_copy_screens_call_today_beside_the_window_commands() {
    for gone in ["sign_in", "sign_in_state", "open_in_browser", "sign_out"] {
        assert!(!build_commands().contains(gone), "{gone}");
    }
    for wanted in [
        "surface_show_live",
        "surface_back",
        "surface_dirty",
        "surface_probe_now",
        "surface_listening",
        "surface_drawn",
        "host_report",
        "status_publish",
        "sign_out_finish",
        "folder_pick",
    ] {
        assert!(build_commands().contains(wanted), "{wanted}");
    }
}
