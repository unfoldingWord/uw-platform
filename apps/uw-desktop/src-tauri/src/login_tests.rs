use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE};
use crypto_box::aead::{Aead, AeadCore, OsRng};
use crypto_box::{PublicKey, SalsaBox, SecretKey};
use url::Url;

use super::{Browser, Endpoints, sign_in};
use crate::testing::{Answer, MemoryTokens, MockServer, Seen, block_on, jwt, test_client};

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

fn run(server: &MockServer, browser: &FakeBrowser, tokens: &MemoryTokens) -> Result<(), String> {
    let endpoints = Endpoints {
        app: server.origin.clone(),
        transfer: server.origin.clone(),
    };
    block_on(sign_in(&test_client(), &endpoints, browser, tokens, NOW))
}

fn browser(transfer: &Transfer, reply: &str) -> FakeBrowser {
    FakeBrowser {
        transfer: transfer.clone(),
        reply: reply.as_bytes().to_vec(),
        wrong_key: false,
    }
}

#[test]
fn signs_in_through_the_system_browser_and_keeps_the_app_token_in_the_keychain() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let token = jwt(NOW + 86_400);
    let reply = format!(r#"{{"app_token":"{token}","org_token":"org"}}"#);
    let tokens = MemoryTokens::default();
    run(&server, &browser(&transfer, &reply), &tokens).expect("signed in");
    assert_eq!(tokens.current(), Some(token));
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
    let tokens = MemoryTokens::default();
    run(&server, &browser(&transfer, &token), &tokens).expect("signed in");
    assert_eq!(tokens.current(), Some(token));
}

#[test]
fn refuses_a_token_that_has_already_expired_and_keeps_nothing() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let tokens = MemoryTokens::default();
    let outcome = run(&server, &browser(&transfer, &jwt(NOW - 10)), &tokens);
    assert_eq!(outcome, Err("unreadable_token".to_owned()));
    assert_eq!(tokens.current(), None);
}

#[test]
fn refuses_a_transfer_sealed_for_another_key() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(transfer.clone(), 404));
    let tokens = MemoryTokens::default();
    let mut fake = browser(&transfer, &jwt(NOW + 86_400));
    fake.wrong_key = true;
    assert_eq!(
        run(&server, &fake, &tokens),
        Err("unreadable_token".to_owned())
    );
    assert_eq!(tokens.current(), None);
}

#[test]
fn gives_up_after_ten_polls_that_find_no_token() {
    let transfer = Transfer::default();
    let server = MockServer::start(access_like(Transfer::default(), 404));
    let tokens = MemoryTokens::default();
    let outcome = run(&server, &browser(&transfer, "unused"), &tokens);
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
    let outcome = run(
        &server,
        &browser(&transfer, "unused"),
        &MemoryTokens::default(),
    );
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
    let outcome = run(
        &server,
        &browser(&transfer, "unused"),
        &MemoryTokens::default(),
    );
    assert_eq!(outcome, Err("no_access_app".to_owned()));
    assert!(transfer.opened.lock().expect("opened").is_empty());
}
