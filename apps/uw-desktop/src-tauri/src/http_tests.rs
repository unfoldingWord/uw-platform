use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::{PlatformRequest, allowed, send};
use crate::credential::CookieSource;
use crate::origin::Platform;
use crate::testing::{Answer, MockServer, block_on, jwt, test_client};

const NOW: u64 = 1_800_000_000;

fn post(path: &str) -> PlatformRequest {
    PlatformRequest {
        method: "POST".to_owned(),
        path: path.to_owned(),
        body: Some(r#"{"protocol":1}"#.to_owned()),
    }
}

struct Jar {
    cookies: Vec<(String, String)>,
    reads: AtomicUsize,
}

impl Jar {
    fn holding(pairs: &[(&str, &str)]) -> Self {
        Self {
            cookies: pairs
                .iter()
                .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
                .collect(),
            reads: AtomicUsize::new(0),
        }
    }

    fn empty() -> Self {
        Self::holding(&[])
    }

    fn session(token: &str) -> Self {
        Self::holding(&[("CF_Authorization", token)])
    }

    fn reads(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }
}

impl CookieSource for Jar {
    fn cookies(&self) -> impl Future<Output = Vec<(String, String)>> + Send {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let cookies = self.cookies.clone();
        async move { cookies }
    }
}

fn signed_in_platform(server: &MockServer) -> Platform {
    Platform::assume(server.origin.clone(), false)
}

#[test]
fn allows_only_the_sync_and_offline_command_paths() {
    for (method, path) in [
        ("POST", "/api/sync/replicas"),
        ("GET", "/api/sync/replicas"),
        ("POST", "/api/sync/pull"),
        ("POST", "/api/sync/commands/request_replica_hold"),
        ("POST", "/api/sync/commands/revoke_replica_hold"),
        ("POST", "/api/pages/commands/update_page"),
        ("POST", "/api/collections/commands/create_task"),
    ] {
        assert!(allowed(method, path), "{method} {path}");
    }
    for (method, path) in [
        ("GET", "/api/sync/pull"),
        ("DELETE", "/api/sync/replicas"),
        ("POST", "/api/sync/commands/grant_replica_hold"),
        ("POST", "/api/sync/commands/revoke_replica"),
        ("POST", "/api/pages/commands/"),
        ("POST", "/api/pages/commands/update_page/x"),
        ("POST", "/api/pages/commands/Update"),
        ("POST", "/api/pages/commands/../../me"),
        ("POST", "/api/pages/commands/update_page?x=1"),
        ("POST", "/api/pages/commands/update_page#x"),
        ("POST", "/api/harness/commands/approve"),
        ("GET", "/api/me"),
        ("POST", "https://evil.test/api/sync/pull"),
        ("POST", "//evil.test/api/sync/pull"),
    ] {
        assert!(!allowed(method, path), "{method} {path}");
    }
}

#[test]
fn sends_the_live_session_cookie_with_json_headers() {
    let server = MockServer::start(|_| Answer::new(200, r#"{"outcome":"ok"}"#));
    let token = jwt(NOW + 3_600);
    let jar = Jar::holding(&[("theme", "dark"), ("CF_Authorization", &token)]);
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &jar,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(
        (reply.status, reply.body.as_str()),
        (200, r#"{"outcome":"ok"}"#)
    );
    let seen = &server.seen()[0];
    assert_eq!(
        (seen.method.as_str(), seen.target.as_str()),
        ("POST", "/api/sync/pull")
    );
    let cookie = format!("CF_Authorization={token}");
    assert_eq!(seen.header("cookie"), Some(cookie.as_str()));
    assert_eq!(seen.header("cf-access-token"), None);
    assert_eq!(seen.header("content-type"), Some("application/json"));
    assert_eq!(seen.header("accept"), Some("application/json"));
    assert_eq!(seen.header("sec-fetch-site"), None);
    assert_eq!(seen.body, r#"{"protocol":1}"#);
}

#[test]
fn sends_the_binding_cookie_beside_the_session_when_access_set_one() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let token = jwt(NOW + 3_600);
    let jar = Jar::holding(&[("CF_Binding", "b1"), ("CF_Authorization", &token)]);
    let platform = signed_in_platform(&server);
    block_on(send(
        &test_client(),
        &platform,
        &jar,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    let cookie = format!("CF_Authorization={token}; CF_Binding=b1");
    assert_eq!(server.seen()[0].header("cookie"), Some(cookie.as_str()));
}

#[test]
fn answers_a_synthetic_401_without_the_network_when_the_window_holds_no_session() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &Jar::empty(),
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
    assert!(server.seen().is_empty());
}

#[test]
fn answers_a_synthetic_401_when_the_session_has_expired() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &Jar::session(&jwt(NOW - 1)),
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
    assert!(server.seen().is_empty());
}

#[test]
fn passes_a_redirect_through_without_following_it() {
    let server = MockServer::start(|_| {
        Answer::new(302, "").with("location", "https://team.cloudflareaccess.com/login")
    });
    let jar = Jar::session(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &jar,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 302);
    assert_eq!(server.seen().len(), 1);
}

#[test]
fn passes_a_401_through_unchanged() {
    let server = MockServer::start(|_| Answer::new(401, ""));
    let jar = Jar::session(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &jar,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
}

#[test]
fn passes_any_other_refusal_through_unchanged() {
    let server = MockServer::start(|_| Answer::new(403, r#"{"reason":"pending_approval"}"#));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &Jar::session(&jwt(NOW + 3_600)),
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(
        (reply.status, reply.body.as_str()),
        (403, r#"{"reason":"pending_approval"}"#)
    );
}

#[test]
fn sends_no_cookie_and_reads_no_jar_in_dev_mode_on_a_loopback_origin() {
    let server = MockServer::start(|_| Answer::new(200, "[]"));
    let platform = crate::origin::Platform::parse(server.origin.as_str()).expect("loopback");
    let request = PlatformRequest {
        method: "GET".to_owned(),
        path: "/api/sync/replicas".to_owned(),
        body: None,
    };
    let jar = Jar::session(&jwt(NOW + 3_600));
    let reply = block_on(send(&test_client(), &platform, &jar, &request, NOW)).expect("answered");
    assert_eq!(reply.status, 200);
    let seen = &server.seen()[0];
    assert_eq!(seen.method, "GET");
    assert_eq!(seen.header("cookie"), None);
    assert_eq!(seen.header("cf-access-token"), None);
    assert_eq!(jar.reads(), 0);
}

#[test]
fn refuses_a_path_off_the_allowlist_without_the_network_or_the_jar() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let jar = Jar::session(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let outcome = block_on(send(&test_client(), &platform, &jar, &post("/api/me"), NOW));
    assert_eq!(outcome, Err("not_allowed".to_owned()));
    assert!(server.seen().is_empty());
    assert_eq!(jar.reads(), 0);
}

#[test]
fn reports_network_when_the_platform_cannot_be_reached() {
    let platform = Platform::assume(url::Url::parse("http://127.0.0.1:9").expect("url"), true);
    let outcome = block_on(send(
        &test_client(),
        &platform,
        &Jar::empty(),
        &post("/api/sync/pull"),
        NOW,
    ));
    assert_eq!(outcome, Err("network".to_owned()));
}
