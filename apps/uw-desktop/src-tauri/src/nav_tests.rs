use url::Url;

use super::{Route, is_local, route};
use crate::origin::Platform;

fn url(text: &str) -> Url {
    Url::parse(text).expect("url")
}

#[cfg(windows)]
const OWN: &str = "http://tauri.localhost";
#[cfg(windows)]
const OTHER: &str = "tauri://localhost";
#[cfg(not(windows))]
const OWN: &str = "tauri://localhost";
#[cfg(not(windows))]
const OTHER: &str = "http://tauri.localhost";

#[test]
fn knows_the_app_own_origin_on_this_desktop_engine() {
    for path in ["/", "/pages/abc"] {
        let text = format!("{OWN}{path}");
        assert!(is_local(&url(&text)), "{text}");
    }
    for text in [
        format!("{OTHER}/"),
        format!("{OWN}:8080/"),
        format!("{OWN}:99/"),
        "https://tauri.localhost/x".to_owned(),
        "https://tauri.localhost:4443/".to_owned(),
        "http://tauri.localhost:8080/".to_owned(),
        "tauri://localhost:99/".to_owned(),
        "tauri://evil/".to_owned(),
        "http://localhost/".to_owned(),
        "https://tauri.localhost.evil.test/".to_owned(),
        "file:///etc/passwd".to_owned(),
        "about:blank".to_owned(),
    ] {
        assert!(!is_local(&url(&text)), "{text}");
    }
}

#[test]
fn blocks_a_local_process_on_a_tauri_localhost_port() {
    let platform = Platform::parse("https://example.org").expect("platform");
    for text in [
        "http://tauri.localhost:8080/x",
        "https://tauri.localhost:4443/",
        "tauri://localhost:99/",
    ] {
        assert_eq!(route(&platform, &url(text)), Route::Block, "{text}");
    }
}

#[test]
fn keeps_local_pages_opens_platform_links_outside_and_blocks_the_rest() {
    let platform = Platform::parse("https://example.org").expect("platform");
    assert_eq!(route(&platform, &url(&format!("{OWN}/x"))), Route::Stay);
    assert_eq!(
        route(&platform, &url("https://example.org/pages/abc")),
        Route::Browser
    );
    assert_eq!(route(&platform, &url("https://evil.test/")), Route::Block);
    assert_eq!(route(&platform, &url("http://example.org/")), Route::Block);
    assert_eq!(route(&platform, &url("javascript:alert(1)")), Route::Block);
}
