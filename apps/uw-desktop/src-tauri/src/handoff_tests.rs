use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE};
use crypto_box::aead::{Aead, AeadCore, OsRng};
use crypto_box::{PublicKey, SalsaBox, SecretKey};
use tauri::webview::Cookie;
use tauri::webview::cookie::SameSite;
use url::Url;

use super::{Browser, Endpoints, Jar, TRANSFER_SERVICE, access_cookie, hand_off, transfer};
use crate::origin::Platform;
use crate::shell::endpoints as shell_endpoints;
use crate::testing::{Answer, MockServer, Seen, block_on, jwt, test_client};

const NOW: u64 = 1_800_000_000;
const AUD: &str = "aud-123";

#[derive(Clone, Default)]
struct Transfer {
    opened: Arc<Mutex<Vec<Url>>>,
    sealed: Arc<Mutex<Option<(String, String)>>>,
}

struct FakeBrowser {
    transfer: Transfer,
    reply: Vec<u8>,
    wrong_key: bool,
}

impl Browser for FakeBrowser {
    fn open(&self, url: &Url) -> Result<(), String> {
        self.transfer
            .opened
            .lock()
            .expect("opened")
            .push(url.clone());
        let client_key = query(url, "token").ok_or("no key")?;
        *self.transfer.sealed.lock().expect("sealed") =
            Some(seal(&client_key, &self.reply, self.wrong_key));
        Ok(())
    }
}

fn query(url: &Url, name: &str) -> Option<String> {
    url.query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn seal(client_key: &str, message: &[u8], wrong_key: bool) -> (String, String) {
    let bytes: [u8; 32] = URL_SAFE
        .decode(client_key)
        .expect("client key decodes")
        .try_into()
        .expect("32 bytes");
    let server = SecretKey::generate(&mut OsRng);
    let recipient = if wrong_key {
        SecretKey::generate(&mut OsRng).public_key()
    } else {
        PublicKey::from(bytes)
    };
    let nonce = SalsaBox::generate_nonce(&mut OsRng);
    let sealed = SalsaBox::new(&recipient, &server)
        .encrypt(&nonce, message)
        .expect("seals");
    let mut body = nonce.to_vec();
    body.extend(sealed);
    (
        STANDARD.encode(body),
        URL_SAFE.encode(server.public_key().as_bytes()),
    )
}

fn access_like(transfer: Transfer, status_when_waiting: u16) -> impl Fn(&Seen) -> Answer {
    move |seen: &Seen| {
        if seen.method == "HEAD" && seen.target == "/" {
            let login = format!("/cdn-cgi/access/login/app.example?kid={AUD}&redirect_url=%2F");
            return Answer::new(302, "").with("location", &login);
        }
        if seen.target.starts_with("/transfer/") {
            return match transfer.sealed.lock().expect("sealed").clone() {
                Some((body, key)) => Answer::new(200, &body).with("service-public-key", &key),
                None => Answer::new(status_when_waiting, ""),
            };
        }
        Answer::new(404, "")
    }
}

#[derive(Default)]
struct FakeJar {
    kept: Mutex<Vec<Cookie<'static>>>,
    refuses: bool,
}

impl Jar for FakeJar {
    fn set(&self, cookie: Cookie<'static>) -> Result<(), String> {
        if self.refuses {
            return Err("keychain".to_owned());
        }
        self.kept.lock().expect("kept").push(cookie);
        Ok(())
    }
}

impl FakeJar {
    fn kept(&self) -> Vec<Cookie<'static>> {
        self.kept.lock().expect("kept").clone()
    }
}

fn endpoints(server: &MockServer) -> Endpoints {
    Endpoints {
        app: server.origin.clone(),
        transfer: server.origin.clone(),
    }
}

fn run(server: &MockServer, browser: &FakeBrowser) -> Result<String, String> {
    block_on(transfer(&test_client(), &endpoints(server), browser, NOW))
}

fn platform() -> Url {
    Url::parse("https://example.org/").expect("platform")
}

fn split_endpoints(server: &MockServer) -> Endpoints {
    let mut transfer = server.origin.clone();
    transfer.set_host(Some("localhost")).expect("transfer host");
    Endpoints {
        app: server.origin.clone(),
        transfer,
    }
}

fn run_hand_off(server: &MockServer, browser: &FakeBrowser, jar: &FakeJar) -> Result<(), String> {
    let client = test_client();
    let endpoints = split_endpoints(server);
    block_on(hand_off(&client, &endpoints, browser, jar, NOW))
}

fn browser(transfer: &Transfer, reply: &str) -> FakeBrowser {
    FakeBrowser {
        transfer: transfer.clone(),
        reply: reply.as_bytes().to_vec(),
        wrong_key: false,
    }
}

#[test]
fn transfers_the_app_token_through_the_system_browser_and_keeps_it_nowhere() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let token = jwt(NOW + 86_400);
    let reply = format!(r#"{{"app_token":"{token}","org_token":"org"}}"#);
    assert_eq!(run(&server, &browser(&transfer, &reply)), Ok(token));
    let opened = transfer.opened.lock().expect("opened")[0].clone();
    assert_eq!(opened.path(), "/cdn-cgi/access/cli");
    assert_eq!(query(&opened, "aud").as_deref(), Some(AUD));
    assert_eq!(query(&opened, "send_org_token").as_deref(), Some("true"));
    assert_eq!(
        query(&opened, "edge_token_transfer").as_deref(),
        Some("true")
    );
    let key = query(&opened, "token").expect("public key");
    let back = Url::parse(&query(&opened, "redirect_url").expect("redirect")).expect("url");
    assert_eq!(query(&back, "token").as_deref(), Some(key.as_str()));
    assert_eq!(query(&back, "aud").as_deref(), Some(AUD));
    let polled = server
        .seen()
        .into_iter()
        .filter(|seen| seen.target.starts_with("/transfer/"));
    assert!(
        polled
            .into_iter()
            .all(|seen| seen.target == format!("/transfer/{key}"))
    );
}

#[test]
fn accepts_a_transfer_that_carries_the_bare_token() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let token = jwt(NOW + 86_400);
    assert_eq!(run(&server, &browser(&transfer, &token)), Ok(token));
}

#[test]
fn refuses_a_token_that_has_already_expired() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let outcome = run(&server, &browser(&transfer, &jwt(NOW - 10)));
    assert_eq!(outcome, Err("unreadable_token".to_owned()));
}

#[test]
fn refuses_a_transfer_sealed_for_another_key() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let mut fake = browser(&transfer, &jwt(NOW + 86_400));
    fake.wrong_key = true;
    assert_eq!(run(&server, &fake), Err("unreadable_token".to_owned()));
}

#[test]
fn gives_up_after_ten_polls_that_find_no_token() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(Transfer::default(), 404));
    let outcome = run(&server, &browser(&transfer, "unused"));
    assert_eq!(outcome, Err("transfer_failed".to_owned()));
    let polls = server
        .seen()
        .iter()
        .filter(|seen| seen.target.starts_with("/transfer/"))
        .count();
    assert_eq!(polls, 10);
}

#[test]
fn stops_at_the_first_server_error_from_the_transfer_service() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(Transfer::default(), 502));
    let outcome = run(&server, &browser(&transfer, "unused"));
    assert_eq!(outcome, Err("transfer_failed".to_owned()));
    let polls = server
        .seen()
        .iter()
        .filter(|seen| seen.target.starts_with("/transfer/"))
        .count();
    assert_eq!(polls, 1);
}

#[test]
fn opens_no_browser_when_the_platform_is_not_behind_access() {
    let transfer = Transfer::default();
    let server = MockServer::start(|_| Answer::new(200, "ok"));
    let outcome = run(&server, &browser(&transfer, "unused"));
    assert_eq!(outcome, Err("no_access_app".to_owned()));
    assert!(transfer.opened.lock().expect("opened").is_empty());
}

#[test]
fn hands_off_the_transferred_token_as_the_access_cookie_of_the_access_app_host() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let token = jwt(NOW + 86_400);
    let jar = FakeJar::default();
    run_hand_off(&server, &browser(&transfer, &token), &jar).expect("handed off");
    let kept = jar.kept();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].name(), "CF_Authorization");
    assert_eq!(kept[0].value(), token);
    assert_eq!(kept[0].domain(), Some("127.0.0.1"));
    assert_ne!(kept[0].domain(), Some("localhost"));
}

#[test]
fn a_failed_transfer_sets_no_cookie() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let jar = FakeJar::default();
    let outcome = run_hand_off(&server, &browser(&transfer, &jwt(NOW - 10)), &jar);
    assert_eq!(outcome, Err("unreadable_token".to_owned()));
    assert!(jar.kept().is_empty());
}

#[test]
fn a_cookie_the_webview_refuses_fails_the_hand_off_with_its_reason() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let jar = FakeJar {
        refuses: true,
        ..FakeJar::default()
    };
    let outcome = run_hand_off(&server, &browser(&transfer, &jwt(NOW + 86_400)), &jar);
    assert_eq!(outcome, Err("keychain".to_owned()));
}

#[test]
fn the_access_cookie_is_secure_http_only_lax_for_the_whole_platform_host() {
    let cookie = access_cookie(&platform(), "a.b.c").expect("cookie");
    assert_eq!(cookie.name(), "CF_Authorization");
    assert_eq!(cookie.value(), "a.b.c");
    assert_eq!(cookie.domain(), Some("example.org"));
    assert_eq!(cookie.path(), Some("/"));
    assert_eq!(cookie.secure(), Some(true));
    assert_eq!(cookie.http_only(), Some(true));
    assert_eq!(cookie.same_site(), Some(SameSite::Lax));
}

#[test]
fn refuses_a_token_that_would_break_the_cookie() {
    for bad in ["", "a b", "a;b", "a\nb", "a,b"] {
        assert!(access_cookie(&platform(), bad).is_none(), "{bad:?}");
    }
}

#[test]
fn the_shell_points_the_hand_off_at_the_platform_and_the_transfer_service_apart() {
    let platform = Platform::parse("https://platform.example.org").expect("platform");
    let endpoints = shell_endpoints(&platform).expect("endpoints");
    assert_eq!(&endpoints.app, platform.base());
    assert_eq!(endpoints.transfer.as_str(), TRANSFER_SERVICE);
    let cookie = access_cookie(&endpoints.app, "a.b.c").expect("cookie");
    assert_eq!(cookie.domain(), Some("platform.example.org"));
}
