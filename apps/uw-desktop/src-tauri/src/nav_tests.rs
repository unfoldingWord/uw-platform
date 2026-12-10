use url::Url;

use super::{
    Label, Policy, ReservedPath, Route, interim, is_local, page_refuses, refuses_embedded, route,
};
use crate::origin::{Platform, SignInHosts};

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

const TEAM: &str = "https://team.cloudflareaccess.com";
const REFUSED: &str = "https://accounts.google.com/signin/oauth/error?authError=ChRkaXNhbGxvd2VkX3VzZXJhZ2VudBIGR29vZ2xl&client_id=x";

fn policy(idp_in_window: bool) -> Policy {
    let platform = Platform::parse("https://example.org").expect("platform");
    let hosts = SignInHosts::parse(&platform, TEAM, "accounts.google.com").expect("hosts");
    Policy::new(platform, hosts, idp_in_window)
}

fn dev_policy() -> Policy {
    let platform = Platform::parse("http://127.0.0.1:8787").expect("dev");
    let hosts = SignInHosts::parse(&platform, TEAM, "accounts.google.com").expect("hosts");
    Policy::new(platform, hosts, true)
}

fn live(policy: &mut Policy, text: &str) -> Route {
    route(policy, Label::Live, &url(text))
}

fn local(policy: &mut Policy, text: &str) -> Route {
    route(policy, Label::Local, &url(text))
}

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
fn reads_only_the_two_webview_labels() {
    assert_eq!(Label::of("live"), Some(Label::Live));
    assert_eq!(Label::of("local"), Some(Label::Local));
    for other in ["main", "Live", "", "local2"] {
        assert_eq!(Label::of(other), None, "{other}");
    }
}

#[test]
fn reserves_a_closed_set_of_platform_paths_in_the_live_webview() {
    let mut policy = policy(true);
    for (path, reserved) in [
        ("/desktop", ReservedPath::Settings),
        ("/desktop/settings", ReservedPath::Settings),
        ("/cdn-cgi/access/logout", ReservedPath::SignOut),
        ("/desktop/sign-out", ReservedPath::SignOut),
        ("/offline/reconnect", ReservedPath::Review),
        ("/desktop/sync", ReservedPath::Sync),
    ] {
        let text = format!("https://example.org{path}");
        assert_eq!(
            live(&mut policy, &text),
            Route::Reserved(reserved),
            "{path}"
        );
    }
}

#[test]
fn gives_each_reserved_path_the_local_screen_it_draws() {
    assert_eq!(ReservedPath::Settings.local_path(), "/desktop/settings");
    assert_eq!(ReservedPath::SignOut.local_path(), "/desktop/sign-out");
    assert_eq!(ReservedPath::Review.local_path(), "/offline/reconnect");
    assert_eq!(ReservedPath::Sync.local_path(), "/desktop/sync");
}

#[test]
fn blocks_an_unknown_desktop_path_and_draws_other_offline_paths_locally() {
    let mut policy = policy(true);
    for path in ["/desktop/", "/desktop/sql", "/desktop/settings/x"] {
        let text = format!("https://example.org{path}");
        assert_eq!(live(&mut policy, &text), Route::Block, "{path}");
    }
    assert_eq!(
        live(&mut policy, "https://example.org/offline/new-page?area=10"),
        Route::Local("/offline/new-page?area=10".to_owned())
    );
}

#[test]
fn keeps_every_other_platform_page_in_the_live_webview() {
    let mut policy = policy(true);
    for text in [
        "https://example.org/",
        "https://example.org/pages/abc?as=text",
        "https://example.org/desktopish",
        "https://example.org/offline",
    ] {
        assert_eq!(live(&mut policy, text), Route::Stay, "{text}");
    }
}

#[test]
fn lets_the_access_team_through_and_sends_other_https_to_the_browser() {
    let mut policy = policy(true);
    assert_eq!(
        live(&mut policy, &format!("{TEAM}/cdn-cgi/access/login")),
        Route::Stay
    );
    assert_eq!(live(&mut policy, "https://evil.test/x"), Route::Browser);
    assert_eq!(
        live(&mut policy, "https://example.org.evil.test/"),
        Route::Browser
    );
    for text in [
        "http://example.org/",
        "http://evil.test/",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,x",
    ] {
        assert_eq!(live(&mut policy, text), Route::Block, "{text}");
    }
}

#[test]
fn keeps_the_identity_provider_in_the_window_or_hands_off_by_policy() {
    let mut inside = policy(true);
    live(&mut inside, &format!("{TEAM}/cdn-cgi/access/login"));
    assert_eq!(
        live(&mut inside, "https://accounts.google.com/o/oauth2/auth"),
        Route::Stay
    );
    let mut outside = policy(false);
    live(&mut outside, &format!("{TEAM}/cdn-cgi/access/login"));
    assert_eq!(
        live(&mut outside, "https://accounts.google.com/o/oauth2/auth"),
        Route::HandOff
    );
}

#[test]
fn switches_to_the_hand_off_for_good_when_the_provider_refuses_the_embedded_engine() {
    let mut policy = policy(true);
    live(&mut policy, &format!("{TEAM}/cdn-cgi/access/login"));
    assert_eq!(live(&mut policy, REFUSED), Route::HandOff);
    assert!(!policy.idp_in_window());
    assert_eq!(
        live(&mut policy, "https://accounts.google.com/o/oauth2/auth"),
        Route::HandOff
    );
}

#[test]
fn a_provider_link_outside_a_sign_in_opens_in_the_browser_and_changes_nothing() {
    let mut inside = policy(true);
    live(&mut inside, "https://example.org/pages/a");
    assert_eq!(live(&mut inside, REFUSED), Route::Browser);
    assert!(inside.idp_in_window());
    let mut outside = policy(false);
    live(&mut outside, &format!("{TEAM}/cdn-cgi/access/login"));
    live(&mut outside, "https://example.org/pages/a");
    assert_eq!(
        live(&mut outside, "https://accounts.google.com/o/oauth2/auth"),
        Route::Browser
    );
}

#[test]
fn a_refusing_page_switches_to_the_hand_off_only_on_the_provider_during_a_sign_in() {
    let google = url("https://accounts.google.com/signin/oauth/error");
    let refusal = "Error 403: disallowed_useragent";
    let mut policy = policy(true);
    assert!(!policy.page_refused(&google, refusal));
    live(&mut policy, &format!("{TEAM}/cdn-cgi/access/login"));
    assert!(!policy.page_refused(&url("https://example.org/pages/a"), refusal));
    assert!(!policy.page_refused(&google, "Choose an account"));
    assert!(policy.idp_in_window());
    assert!(policy.page_refused(&google, refusal));
    assert!(!policy.idp_in_window());
}

#[test]
fn reads_disallowed_useragent_in_a_url_plain_encoded_or_in_the_page_text() {
    for text in [
        REFUSED,
        "https://accounts.google.com/x?error=disallowed_useragent",
        "https://accounts.google.com/x?e=Error%20403%3A%20disallowed_useragent",
        "https://accounts.google.com/disallowed_useragent",
    ] {
        assert!(refuses_embedded(&url(text)), "{text}");
    }
    for text in [
        "https://accounts.google.com/o/oauth2/auth?client_id=x",
        "https://accounts.google.com/x?authError=bm90aGluZw",
    ] {
        assert!(!refuses_embedded(&url(text)), "{text}");
    }
    assert!(page_refuses(
        "Error 403: disallowed_useragent. This browser is not secure"
    ));
    assert!(!page_refuses("Choose an account"));
}

#[test]
fn allows_the_access_logout_once_after_the_local_erase() {
    let mut policy = policy(true);
    let logout = "https://example.org/cdn-cgi/access/logout";
    policy.allow_logout_once();
    assert_eq!(live(&mut policy, logout), Route::Stay);
    assert_eq!(
        live(&mut policy, logout),
        Route::Reserved(ReservedPath::SignOut)
    );
}

#[test]
fn the_logout_flag_does_not_open_the_sign_out_screen_path() {
    let mut policy = policy(true);
    policy.allow_logout_once();
    assert_eq!(
        live(&mut policy, "https://example.org/desktop/sign-out"),
        Route::Reserved(ReservedPath::SignOut)
    );
    assert_eq!(
        live(&mut policy, "https://example.org/cdn-cgi/access/logout"),
        Route::Stay
    );
}

#[test]
fn keeps_local_pages_shows_platform_links_live_and_opens_other_https_outside() {
    let mut policy = policy(true);
    assert_eq!(local(&mut policy, &format!("{OWN}/x")), Route::Stay);
    assert_eq!(
        local(&mut policy, "https://example.org/pages/abc"),
        Route::ShowLive(url("https://example.org/pages/abc"))
    );
    assert_eq!(local(&mut policy, "https://evil.test/"), Route::Browser);
    assert_eq!(local(&mut policy, &format!("{TEAM}/")), Route::Browser);
    assert_eq!(local(&mut policy, "http://example.org/"), Route::Block);
    assert_eq!(local(&mut policy, "javascript:alert(1)"), Route::Block);
}

#[test]
fn blocks_a_local_process_on_a_tauri_localhost_port() {
    let mut policy = policy(true);
    for text in [
        "http://tauri.localhost:8080/x",
        "https://tauri.localhost:4443/",
        "tauri://localhost:99/",
        "https://localhost/",
        "https://127.0.0.1:9000/",
        "https://[::1]/",
        "https://0.0.0.0/",
    ] {
        assert_eq!(local(&mut policy, text), Route::Block, "{text}");
        assert_eq!(live(&mut policy, text), Route::Block, "{text}");
    }
}

#[test]
fn the_live_webview_never_stays_on_a_local_page() {
    let mut policy = policy(true);
    assert_eq!(live(&mut policy, &format!("{OWN}/")), Route::Block);
}

#[test]
fn a_dev_platform_has_no_team_and_no_identity_provider() {
    let mut policy = dev_policy();
    assert_eq!(
        live(&mut policy, "http://127.0.0.1:8787/pages/x"),
        Route::Stay
    );
    assert_eq!(live(&mut policy, &format!("{TEAM}/")), Route::Browser);
    assert_eq!(
        live(&mut policy, "https://accounts.google.com/"),
        Route::Browser
    );
}

#[test]
fn the_interim_window_opens_only_platform_links_outside_and_refuses_the_rest() {
    let mut policy = policy(true);
    let mut interim_of = |text: &str| interim(local(&mut policy, text));
    assert_eq!(interim_of(&format!("{OWN}/x")), Route::Stay);
    assert_eq!(interim_of("https://example.org/pages/abc"), Route::Browser);
    assert_eq!(interim_of("https://evil.test/"), Route::Block);
    assert_eq!(interim_of(&format!("{TEAM}/")), Route::Block);
    assert_eq!(interim_of("javascript:alert(1)"), Route::Block);
}
