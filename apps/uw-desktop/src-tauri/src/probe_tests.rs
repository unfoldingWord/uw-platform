use std::net::TcpListener;
use std::thread;
use std::time::{Duration, Instant};

use super::{NetError, PROBE_PATH, PROBE_WAIT, Reach, probe, probe_within, reach};
use crate::origin::Platform;
use crate::testing::{Answer, MockServer, block_on, test_client};

fn platform(server: &MockServer) -> Platform {
    Platform::assume(server.origin.clone(), false)
}

#[test]
fn counts_any_answer_below_500_as_up() {
    for status in [200, 204, 302, 401, 403, 404] {
        assert_eq!(reach(Ok(status)), Reach::Up, "{status}");
    }
}

#[test]
fn counts_a_server_error_or_no_answer_as_down() {
    for status in [500, 502, 503, 504] {
        assert_eq!(reach(Ok(status)), Reach::Down, "{status}");
    }
    for error in [NetError::Connect, NetError::Timeout, NetError::Other] {
        assert_eq!(reach(Err(error)), Reach::Down, "{error:?}");
    }
}

#[test]
fn waits_three_seconds_on_the_health_probe() {
    assert_eq!(PROBE_PATH, "/health/probe");
    assert_eq!(PROBE_WAIT, Duration::from_secs(3));
}

#[test]
fn asks_the_health_probe_once_with_no_credential_and_no_redirect() {
    let server = MockServer::start(|_| Answer::new(302, "").with("location", "/elsewhere"));
    let found = block_on(probe(&test_client(), &platform(&server)));
    assert_eq!(found, Reach::Up);
    let seen = server.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].target, "/health/probe");
    assert_eq!(seen[0].header("cookie"), None);
    assert_eq!(seen[0].header("cf-access-token"), None);
    assert_eq!(seen[0].header("authorization"), None);
}

#[test]
fn reports_a_platform_answering_503_as_down() {
    let server = MockServer::start(|_| Answer::new(503, "down"));
    assert_eq!(
        block_on(probe(&test_client(), &platform(&server))),
        Reach::Down
    );
}

#[test]
fn reports_a_closed_port_as_down() {
    let port = TcpListener::bind("127.0.0.1:0")
        .expect("bind")
        .local_addr()
        .expect("address")
        .port();
    let origin = url::Url::parse(&format!("http://127.0.0.1:{port}")).expect("url");
    let closed = Platform::assume(origin, false);
    assert_eq!(block_on(probe(&test_client(), &closed)), Reach::Down);
}

#[test]
fn gives_up_on_a_platform_that_does_not_answer_in_time() {
    let server = MockServer::start(|_| {
        thread::sleep(Duration::from_millis(800));
        Answer::new(200, "late")
    });
    let started = Instant::now();
    let found = block_on(probe_within(
        &test_client(),
        &platform(&server),
        Duration::from_millis(150),
    ));
    assert_eq!(found, Reach::Down);
    assert!(started.elapsed() < Duration::from_millis(700));
}
