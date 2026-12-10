use std::path::{Path, PathBuf};

use url::Url;

use super::{
    NavOutcome, checks_body, copy_page, download_target, new_window, on_route, page_finished,
    page_started, status_reaches,
};
use crate::driver::Msg;
use crate::nav::{Label, ReservedPath, Route};
use crate::origin::Platform;
use crate::surface::Event;

fn platform() -> Platform {
    Platform::parse("https://example.org").expect("platform")
}

fn url(text: &str) -> Url {
    Url::parse(text).expect("url")
}

fn allowed() -> NavOutcome {
    NavOutcome {
        allow: true,
        send: None,
        outside: false,
    }
}

fn refused(send: Option<Event>) -> NavOutcome {
    NavOutcome {
        allow: false,
        send,
        outside: false,
    }
}

#[test]
fn lets_a_live_platform_page_load_and_reports_the_navigation() {
    let page = url("https://example.org/pages/a");
    assert_eq!(
        on_route(&platform(), Label::Live, &page, Route::Stay),
        NavOutcome {
            send: Some(Event::LiveNavStarted(page.clone())),
            ..allowed()
        }
    );
}

#[test]
fn lets_sign_in_pages_and_local_pages_load_without_a_report() {
    let team = url("https://team.cloudflareaccess.com/cdn-cgi/access/login");
    assert_eq!(
        on_route(&platform(), Label::Live, &team, Route::Stay),
        allowed()
    );
    let local = url("tauri://localhost/index.html");
    assert_eq!(
        on_route(&platform(), Label::Local, &local, Route::Stay),
        allowed()
    );
}

#[test]
fn turns_every_other_route_into_a_refused_load_and_one_event() {
    let page = url("https://example.org/desktop");
    let cases = [
        (
            Route::Reserved(ReservedPath::Settings),
            Some(Event::Reserved(ReservedPath::Settings)),
        ),
        (
            Route::Local("/offline/new".to_owned()),
            Some(Event::OpenLocal("/offline/new".to_owned())),
        ),
        (
            Route::ShowLive(page.clone()),
            Some(Event::OpenLive(page.clone())),
        ),
        (Route::HandOff, Some(Event::HandOff)),
        (Route::Block, None),
    ];
    for (route, send) in cases {
        assert_eq!(
            on_route(&platform(), Label::Live, &page, route.clone()),
            refused(send),
            "{route:?}"
        );
    }
}

#[test]
fn opens_an_outside_link_in_the_system_browser_and_keeps_the_page() {
    let outside = url("https://github.com/unfoldingWord");
    assert_eq!(
        on_route(&platform(), Label::Live, &outside, Route::Browser),
        NavOutcome {
            outside: true,
            ..refused(None)
        }
    );
}

#[test]
fn never_opens_a_new_window_and_routes_its_link_instead() {
    let page = url("https://example.org/pages/b");
    assert_eq!(
        new_window(Route::ShowLive(page.clone())),
        refused(Some(Event::OpenLive(page.clone())))
    );
    assert_eq!(
        new_window(Route::Browser),
        NavOutcome {
            outside: true,
            ..refused(None)
        }
    );
    assert_eq!(new_window(Route::Stay), refused(None));
    assert_eq!(new_window(Route::Block), refused(None));
}

#[test]
fn reports_only_live_pages_that_finished_loading() {
    let page = url("https://example.org/pages/a");
    assert_eq!(
        page_finished(Label::Live, &page),
        Msg::Event(Event::LiveFinished(page.clone()))
    );
}

#[test]
fn reports_each_copy_page_load_with_its_path_and_its_start() {
    let page = url("tauri://localhost/desktop/settings?tab=folder");
    assert_eq!(
        page_finished(Label::Local, &page),
        Msg::LocalLoaded("/desktop/settings?tab=folder".to_owned())
    );
    assert_eq!(page_started(Label::Local), Some(Msg::LocalLoading));
    assert_eq!(page_started(Label::Live), None);
}

#[test]
fn opens_a_copy_page_only_on_the_copy_origin() {
    let base = url("tauri://localhost/index.html");
    assert_eq!(
        copy_page(&base, "/pages/a?tab=history"),
        Some(url("tauri://localhost/pages/a?tab=history"))
    );
    assert_eq!(copy_page(&base, "//elsewhere.example/x"), None);
}

#[test]
fn sends_the_status_only_into_a_platform_page() {
    assert!(status_reaches(
        &platform(),
        Some(&url("https://example.org/pages/a"))
    ));
    assert!(!status_reaches(
        &platform(),
        Some(&url("https://accounts.google.com/signin"))
    ));
    assert!(!status_reaches(
        &platform(),
        Some(&url(
            "https://team.cloudflareaccess.com/cdn-cgi/access/login"
        ))
    ));
    assert!(!status_reaches(&platform(), None));
}

#[test]
fn reads_the_body_only_of_outside_https_pages_in_the_live_webview() {
    assert!(checks_body(
        &platform(),
        &url("https://accounts.google.com/signin")
    ));
    assert!(!checks_body(
        &platform(),
        &url("https://example.org/pages/a")
    ));
    assert!(!checks_body(
        &platform(),
        &url("tauri://localhost/index.html")
    ));
}

#[test]
fn saves_a_platform_download_into_the_downloads_folder_by_its_own_name() {
    let downloads = Path::new("/home/ana/Downloads");
    assert_eq!(
        download_target(
            &platform(),
            &url("https://example.org/files/abc/report.pdf"),
            Path::new("/somewhere/report (1).pdf"),
            downloads,
        ),
        Some(PathBuf::from("/home/ana/Downloads/report (1).pdf"))
    );
    assert_eq!(
        download_target(
            &platform(),
            &url("https://example.org/files/abc/report.pdf"),
            Path::new(""),
            downloads,
        ),
        Some(PathBuf::from("/home/ana/Downloads/report.pdf"))
    );
    assert_eq!(
        download_target(
            &platform(),
            &url("https://example.org/"),
            Path::new(""),
            downloads
        ),
        Some(PathBuf::from("/home/ana/Downloads/download"))
    );
}

#[test]
fn refuses_a_download_from_anywhere_but_the_platform() {
    assert_eq!(
        download_target(
            &platform(),
            &url("https://evil.test/a.exe"),
            Path::new("a.exe"),
            Path::new("/home/ana/Downloads"),
        ),
        None
    );
}

#[test]
fn never_lets_a_download_name_climb_out_of_the_downloads_folder() {
    let target = download_target(
        &platform(),
        &url("https://example.org/files/..%2F..%2Fetc%2Fpasswd"),
        Path::new("../../etc/passwd"),
        Path::new("/home/ana/Downloads"),
    );
    assert_eq!(target, Some(PathBuf::from("/home/ana/Downloads/passwd")));
}
