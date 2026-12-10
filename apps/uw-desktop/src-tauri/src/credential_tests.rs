use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::{CookieSource, Credential, current, is_access_cookie, pick};
use crate::origin::Platform;
use crate::testing::{block_on, jwt};

const NOW: u64 = 1_800_000_000;

fn jar(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

struct Jar {
    cookies: Vec<(String, String)>,
    reads: AtomicUsize,
}

impl Jar {
    fn holding(pairs: &[(&str, &str)]) -> Self {
        Self {
            cookies: jar(pairs),
            reads: AtomicUsize::new(0),
        }
    }
}

impl CookieSource for Jar {
    fn cookies(&self) -> impl Future<Output = Vec<(String, String)>> + Send {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let cookies = self.cookies.clone();
        async move { cookies }
    }
}

#[test]
fn finds_no_credential_in_an_empty_jar() {
    assert_eq!(pick(&[], NOW), Credential::Missing);
    assert_eq!(pick(&jar(&[("theme", "dark")]), NOW), Credential::Missing);
}

#[test]
fn sends_only_the_access_cookie_and_drops_every_other_cookie() {
    let token = jwt(NOW + 3_600);
    let cookies = jar(&[
        ("theme", "dark"),
        ("CF_Authorization", &token),
        ("uw_s", "x"),
    ]);
    assert_eq!(
        pick(&cookies, NOW),
        Credential::Session(format!("CF_Authorization={token}"))
    );
}

#[test]
fn adds_the_binding_cookie_when_access_set_one() {
    let token = jwt(NOW + 3_600);
    let cookies = jar(&[("CF_Binding", "bind-1"), ("CF_Authorization", &token)]);
    assert_eq!(
        pick(&cookies, NOW),
        Credential::Session(format!("CF_Authorization={token}; CF_Binding=bind-1"))
    );
}

#[test]
fn reports_an_expired_session_within_the_clock_skew_as_expired() {
    for exp in [NOW - 1, NOW + 30] {
        let cookies = jar(&[("CF_Authorization", &jwt(exp))]);
        assert_eq!(pick(&cookies, NOW), Credential::Expired, "{exp}");
    }
    let unreadable = jar(&[("CF_Authorization", "not-a-jwt")]);
    assert_eq!(pick(&unreadable, NOW), Credential::Expired);
}

#[test]
fn prefers_a_live_access_cookie_over_an_expired_one() {
    let live = jwt(NOW + 3_600);
    let cookies = jar(&[
        ("CF_Authorization", &jwt(NOW - 10)),
        ("CF_Authorization", &live),
    ]);
    assert_eq!(
        pick(&cookies, NOW),
        Credential::Session(format!("CF_Authorization={live}"))
    );
}

#[test]
fn a_binding_cookie_alone_is_no_credential() {
    assert_eq!(pick(&jar(&[("CF_Binding", "b")]), NOW), Credential::Missing);
}

#[test]
fn knows_the_two_access_cookies_by_exact_name() {
    assert!(is_access_cookie("CF_Authorization"));
    assert!(is_access_cookie("CF_Binding"));
    for other in ["cf_authorization", "CF_AppSession", "CF_Authorization2", ""] {
        assert!(!is_access_cookie(other), "{other}");
    }
}

#[test]
fn reads_the_live_webview_jar_against_a_signed_in_platform() {
    let token = jwt(NOW + 3_600);
    let source = Jar::holding(&[("CF_Authorization", &token)]);
    let platform = Platform::parse("https://example.org").expect("platform");
    assert_eq!(
        block_on(current(&platform, &source, NOW)),
        Credential::Session(format!("CF_Authorization={token}"))
    );
    assert_eq!(source.reads.load(Ordering::SeqCst), 1);
}

#[test]
fn sends_nothing_and_reads_no_cookie_against_a_dev_platform() {
    let source = Jar::holding(&[("CF_Authorization", &jwt(NOW + 3_600))]);
    let platform = Platform::parse("http://127.0.0.1:8787").expect("dev");
    assert_eq!(block_on(current(&platform, &source, NOW)), Credential::Dev);
    assert_eq!(source.reads.load(Ordering::SeqCst), 0);
}
