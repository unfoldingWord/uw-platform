use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE};
use crypto_box::aead::{Aead, OsRng};
use crypto_box::{Nonce, PublicKey, SalsaBox, SecretKey};
use reqwest::{Client, StatusCode, header};
use serde::Deserialize;
use url::Url;

use crate::keychain::TokenStore;
use crate::token::is_live;

pub const TRANSFER_SERVICE: &str = "https://login.cloudflareaccess.org/";
const LOGIN_PATH: &str = "/cdn-cgi/access/login";
const CLI_PATH: &str = "/cdn-cgi/access/cli";
const POLL_ATTEMPTS: usize = 10;
const REDIRECT_HOPS: usize = 4;
const NONCE_BYTES: usize = 24;

pub trait Browser: Send + Sync {
    fn open(&self, url: &Url) -> Result<(), String>;
}

pub struct Endpoints {
    pub app: Url,
    pub transfer: Url,
}

#[derive(Deserialize)]
struct Transferred {
    app_token: String,
}

fn fail(reason: &str) -> String {
    reason.to_owned()
}

fn login_audience(location: &Url) -> Option<String> {
    location
        .path()
        .starts_with(LOGIN_PATH)
        .then(|| location.query_pairs().find(|(key, _)| key == "kid"))
        .flatten()
        .map(|(_, aud)| aud.into_owned())
        .filter(|aud| !aud.is_empty())
}

async fn next_hop(client: &Client, url: &Url) -> Option<Url> {
    let response = client.head(url.clone()).send().await.ok()?;
    if !response.status().is_redirection() {
        return None;
    }
    let location = response.headers().get(header::LOCATION)?.to_str().ok()?;
    url.join(location).ok()
}

async fn app_audience(client: &Client, app: &Url) -> Result<String, String> {
    let mut at = app.clone();
    for _ in 0..REDIRECT_HOPS {
        at = next_hop(client, &at)
            .await
            .ok_or_else(|| fail("no_access_app"))?;
        if let Some(aud) = login_audience(&at) {
            return Ok(aud);
        }
    }
    Err(fail("no_access_app"))
}

pub fn cli_url(app: &Url, aud: &str, public_key: &str) -> Url {
    let mut back = app.clone();
    back.query_pairs_mut()
        .append_pair("token", public_key)
        .append_pair("aud", aud);
    let mut cli = back.clone();
    cli.set_path(CLI_PATH);
    cli.query_pairs_mut()
        .append_pair("redirect_url", back.as_str())
        .append_pair("send_org_token", "true")
        .append_pair("edge_token_transfer", "true");
    cli
}

enum Poll {
    Waiting,
    Sealed(String, String),
}

async fn poll_once(client: &Client, url: &Url) -> Result<Poll, String> {
    let response = client
        .get(url.clone())
        .send()
        .await
        .map_err(|_| fail("transfer_failed"))?;
    let status = response.status();
    if status.is_server_error() {
        return Err(fail("transfer_failed"));
    }
    if status != StatusCode::OK {
        return Ok(Poll::Waiting);
    }
    let sender = response
        .headers()
        .get("service-public-key")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or_else(|| fail("unreadable_token"))?;
    let body = response.text().await.map_err(|_| fail("transfer_failed"))?;
    Ok(Poll::Sealed(body, sender))
}

async fn poll_transfer(client: &Client, url: &Url) -> Result<(String, String), String> {
    for _ in 0..POLL_ATTEMPTS {
        if let Poll::Sealed(body, sender) = poll_once(client, url).await? {
            return Ok((body, sender));
        }
    }
    Err(fail("transfer_failed"))
}

pub fn open_sealed(secret: &SecretKey, sender: &str, body: &str) -> Result<Vec<u8>, String> {
    let unreadable = |_| fail("unreadable_token");
    let sender: [u8; 32] = URL_SAFE
        .decode(sender.trim())
        .map_err(|_| fail("unreadable_token"))?
        .try_into()
        .map_err(|_| fail("unreadable_token"))?;
    let sealed = STANDARD
        .decode(body.trim())
        .map_err(|_| fail("unreadable_token"))?;
    if sealed.len() <= NONCE_BYTES {
        return Err(fail("unreadable_token"));
    }
    let (nonce, message) = sealed.split_at(NONCE_BYTES);
    SalsaBox::new(&PublicKey::from(sender), secret)
        .decrypt(Nonce::from_slice(nonce), message)
        .map_err(unreadable)
}

pub fn app_token(plain: &[u8], now: u64) -> Result<String, String> {
    let token = serde_json::from_slice::<Transferred>(plain)
        .map(|transferred| transferred.app_token)
        .or_else(|_| String::from_utf8(plain.to_vec()).map(|text| text.trim().to_owned()))
        .map_err(|_| fail("unreadable_token"))?;
    if is_live(&token, now) {
        Ok(token)
    } else {
        Err(fail("unreadable_token"))
    }
}

pub async fn sign_in(
    client: &Client,
    endpoints: &Endpoints,
    browser: &dyn Browser,
    tokens: &dyn TokenStore,
    now: u64,
) -> Result<(), String> {
    let aud = app_audience(client, &endpoints.app).await?;
    let secret = SecretKey::generate(&mut OsRng);
    let public_key = URL_SAFE.encode(secret.public_key().as_bytes());
    browser.open(&cli_url(&endpoints.app, &aud, &public_key))?;
    let transfer = endpoints
        .transfer
        .join(&format!("transfer/{public_key}"))
        .map_err(|_| fail("transfer_failed"))?;
    let (body, sender) = poll_transfer(client, &transfer).await?;
    let token = app_token(&open_sealed(&secret, &sender, &body)?, now)?;
    tokens.write(&token)
}

#[cfg(test)]
#[path = "login_tests.rs"]
mod tests;
