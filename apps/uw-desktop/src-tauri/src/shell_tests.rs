use url::Url;

use super::{device_label, replica_file, sync_host_allowed};

#[test]
fn names_the_replica_file_after_the_origin_alone() {
    assert_eq!(
        replica_file("https://uw-platform-staging.unfoldingword.workers.dev"),
        "https---uw-platform-staging-unfoldingword-workers-dev.sqlite3"
    );
    assert_eq!(
        replica_file("http://127.0.0.1:8787"),
        "http---127-0-0-1-8787.sqlite3"
    );
}

#[test]
fn gives_the_device_name_the_person_sees_and_never_an_empty_one() {
    assert_eq!(device_label(" ana-laptop \n"), "ana-laptop");
    assert_eq!(device_label("   "), "this computer");
    assert_eq!(device_label(&"x".repeat(200)).len(), 64);
}

#[test]
fn drops_the_local_network_suffix_from_the_device_name() {
    assert_eq!(device_label(" ana-laptop.local \n"), "ana-laptop");
    assert_eq!(device_label("Ana-Laptop.LOCAL"), "Ana-Laptop");
    assert_eq!(device_label(".local"), "this computer");
    assert_eq!(device_label("ana.localdomain"), "ana.localdomain");
}

fn local_page() -> Url {
    let text = if cfg!(windows) {
        "http://tauri.localhost/index.html"
    } else {
        "tauri://localhost/index.html"
    };
    Url::parse(text).expect("local url")
}

#[test]
fn lets_only_the_local_webview_on_a_bundled_page_reach_the_sync_host() {
    assert!(sync_host_allowed("local", Some(&local_page())));
}

#[test]
fn refuses_the_live_webview_even_when_it_shows_a_bundled_page() {
    assert!(!sync_host_allowed("live", Some(&local_page())));
    assert!(!sync_host_allowed("main", Some(&local_page())));
}

#[test]
fn refuses_the_local_webview_once_it_shows_any_other_page_or_none() {
    let remote = Url::parse("https://example.org/").expect("remote");
    assert!(!sync_host_allowed("local", Some(&remote)));
    assert!(!sync_host_allowed("local", None));
}
