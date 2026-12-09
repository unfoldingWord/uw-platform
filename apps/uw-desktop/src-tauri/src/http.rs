use std::time::Duration;

use reqwest::{Client, ClientBuilder, Method, redirect};
use serde::{Deserialize, Serialize};

use crate::keychain::TokenStore;
use crate::origin::Platform;
use crate::token::is_live;

const FIXED_ROUTES: &[(&str, &str)] = &[
    ("POST", "/api/sync/replicas"),
    ("GET", "/api/sync/replicas"),
    ("POST", "/api/sync/pull"),
    ("POST", "/api/sync/commands/request_replica_hold"),
    ("POST", "/api/sync/commands/revoke_replica_hold"),
];

const COMMAND_PREFIXES: &[&str] = &["/api/pages/commands/", "/api/collections/commands/"];

#[derive(Clone, Debug, Deserialize)]
pub struct PlatformRequest {
    pub method: String,
    pub path: String,
    pub body: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PlatformReply {
    pub status: u16,
    pub body: String,
}

enum Credential {
    Dev,
    Token(String),
    Missing,
}

fn is_command_name(name: &str) -> bool {
    let mut letters = name.chars();
    let starts = letters
        .next()
        .is_some_and(|first| first.is_ascii_lowercase());
    starts && name.len() <= 64 && letters.all(|c| c.is_ascii_lowercase() || c == '_')
}

pub fn allowed(method: &str, path: &str) -> bool {
    if FIXED_ROUTES.contains(&(method, path)) {
        return true;
    }
    method == "POST"
        && COMMAND_PREFIXES
            .iter()
            .filter_map(|prefix| path.strip_prefix(prefix))
            .any(is_command_name)
}

pub fn client_builder() -> ClientBuilder {
    Client::builder()
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
}

fn credential(
    platform: &Platform,
    tokens: &dyn TokenStore,
    now: u64,
) -> Result<Credential, String> {
    if platform.is_dev() {
        return Ok(Credential::Dev);
    }
    Ok(match tokens.read()? {
        Some(token) if is_live(&token, now) => Credential::Token(token),
        _ => Credential::Missing,
    })
}

fn signed_out() -> PlatformReply {
    PlatformReply {
        status: 401,
        body: String::new(),
    }
}

fn refused_sign_in(status: u16) -> bool {
    status == 401 || (300..400).contains(&status)
}

async fn deliver(
    client: &Client,
    platform: &Platform,
    request: &PlatformRequest,
    token: Option<&str>,
) -> Result<PlatformReply, String> {
    let url = platform.join(&request.path)?;
    let method = Method::from_bytes(request.method.as_bytes()).map_err(|_| "not_allowed")?;
    let mut builder = client
        .request(method, url)
        .header("accept", "application/json");
    if let Some(body) = &request.body {
        builder = builder
            .header("content-type", "application/json")
            .body(body.clone());
    }
    if let Some(token) = token {
        builder = builder.header("cf-access-token", token);
    }
    let response = builder.send().await.map_err(|_| "network".to_owned())?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|_| "network".to_owned())?;
    Ok(PlatformReply { status, body })
}

pub async fn send(
    client: &Client,
    platform: &Platform,
    tokens: &dyn TokenStore,
    request: &PlatformRequest,
    now: u64,
) -> Result<PlatformReply, String> {
    if !allowed(&request.method, &request.path) {
        return Err("not_allowed".to_owned());
    }
    let token = match credential(platform, tokens, now)? {
        Credential::Missing => return Ok(signed_out()),
        Credential::Dev => None,
        Credential::Token(token) => Some(token),
    };
    let reply = deliver(client, platform, request, token.as_deref()).await?;
    if token.is_some() && refused_sign_in(reply.status) {
        let _ = tokens.erase();
    }
    Ok(reply)
}

pub fn signed_in(
    platform: &Platform,
    tokens: &dyn TokenStore,
    now: u64,
) -> Result<&'static str, String> {
    Ok(match credential(platform, tokens, now)? {
        Credential::Dev => "dev",
        Credential::Token(_) => "signed_in",
        Credential::Missing => "signed_out",
    })
}

#[cfg(test)]
#[path = "http_tests.rs"]
mod tests;
