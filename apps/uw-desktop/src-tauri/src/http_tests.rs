use super::{PlatformRequest, allowed, send};
use crate::origin::Platform;
use crate::testing::{Answer, MemoryTokens, MockServer, block_on, jwt, test_client};

const NOW: u64 = 1_800_000_000;

fn post(path: &str) -> PlatformRequest {
    PlatformRequest {
        method: "POST".to_owned(),
        path: path.to_owned(),
        body: Some(r#"{"protocol":1}"#.to_owned()),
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
fn sends_the_keychain_token_as_cf_access_token_with_json_headers() {
    let server = MockServer::start(|_| Answer::new(200, r#"{"outcome":"ok"}"#));
    let token = jwt(NOW + 3_600);
    let tokens = MemoryTokens::holding(&token);
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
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
    assert_eq!(seen.header("cf-access-token"), Some(token.as_str()));
    assert_eq!(seen.header("content-type"), Some("application/json"));
    assert_eq!(seen.header("accept"), Some("application/json"));
    assert_eq!(seen.header("sec-fetch-site"), None);
    assert_eq!(seen.body, r#"{"protocol":1}"#);
}

#[test]
fn answers_a_synthetic_401_without_the_network_when_no_token_is_held() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &MemoryTokens::default(),
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
    assert!(server.seen().is_empty());
}

#[test]
fn answers_a_synthetic_401_when_the_token_has_expired() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let tokens = MemoryTokens::holding(&jwt(NOW - 1));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
    assert!(server.seen().is_empty());
}

#[test]
fn does_not_follow_a_redirect_and_forgets_a_token_the_edge_refused() {
    let server = MockServer::start(|_| {
        Answer::new(302, "").with("location", "https://team.cloudflareaccess.com/login")
    });
    let tokens = MemoryTokens::holding(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 302);
    assert_eq!(server.seen().len(), 1);
    assert_eq!(tokens.current(), None);
}

#[test]
fn forgets_a_token_the_platform_answered_401() {
    let server = MockServer::start(|_| Answer::new(401, ""));
    let tokens = MemoryTokens::holding(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 401);
    assert_eq!(tokens.current(), None);
}

#[test]
fn keeps_the_token_when_the_platform_refuses_for_another_reason() {
    let server = MockServer::start(|_| Answer::new(403, r#"{"reason":"pending_approval"}"#));
    let token = jwt(NOW + 3_600);
    let tokens = MemoryTokens::holding(&token);
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 403);
    assert_eq!(tokens.current(), Some(token));
}

#[test]
fn sends_no_token_in_dev_mode_on_a_loopback_origin() {
    let server = MockServer::start(|_| Answer::new(200, "[]"));
    let platform = crate::origin::Platform::parse(server.origin.as_str()).expect("loopback");
    let request = PlatformRequest {
        method: "GET".to_owned(),
        path: "/api/sync/replicas".to_owned(),
        body: None,
    };
    let reply = block_on(send(
        &test_client(),
        &platform,
        &MemoryTokens::default(),
        &request,
        NOW,
    ))
    .expect("answered");
    assert_eq!(reply.status, 200);
    let seen = &server.seen()[0];
    assert_eq!(seen.method, "GET");
    assert_eq!(seen.header("cf-access-token"), None);
}

#[test]
fn refuses_a_path_off_the_allowlist_without_the_network() {
    let server = MockServer::start(|_| Answer::new(200, "{}"));
    let tokens = MemoryTokens::holding(&jwt(NOW + 3_600));
    let platform = signed_in_platform(&server);
    let outcome = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/me"),
        NOW,
    ));
    assert_eq!(outcome, Err("not_allowed".to_owned()));
    assert!(server.seen().is_empty());
}

#[test]
fn reports_network_when_the_platform_cannot_be_reached() {
    let platform = Platform::assume(url::Url::parse("http://127.0.0.1:9").expect("url"), true);
    let outcome = block_on(send(
        &test_client(),
        &platform,
        &MemoryTokens::default(),
        &post("/api/sync/pull"),
        NOW,
    ));
    assert_eq!(outcome, Err("network".to_owned()));
}

struct StuckTokens {
    token: String,
}

impl crate::keychain::TokenStore for StuckTokens {
    fn read(&self) -> Result<Option<String>, String> {
        Ok(Some(self.token.clone()))
    }

    fn write(&self, _token: &str) -> Result<(), String> {
        Err("keychain".to_owned())
    }

    fn erase(&self) -> Result<(), String> {
        Err("keychain".to_owned())
    }
}

#[test]
fn still_answers_401_when_the_keychain_cannot_forget_the_token() {
    let server = MockServer::start(|_| Answer::new(401, ""));
    let tokens = StuckTokens {
        token: jwt(NOW + 3_600),
    };
    let platform = signed_in_platform(&server);
    let reply = block_on(send(
        &test_client(),
        &platform,
        &tokens,
        &post("/api/sync/pull"),
        NOW,
    ))
    .expect("the 401 reply, not a keychain error");
    assert_eq!(reply.status, 401);
}
