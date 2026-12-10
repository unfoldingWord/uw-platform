use std::future::Future;

use tauri::{Runtime, Webview};
use url::Url;

use crate::origin::Platform;
use crate::token::is_live;

pub const ACCESS_COOKIE: &str = "CF_Authorization";
pub const BINDING_COOKIE: &str = "CF_Binding";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Credential {
    Dev,
    Session(String),
    Missing,
    Expired,
}

pub trait CookieSource {
    fn cookies(&self) -> impl Future<Output = Vec<(String, String)>> + Send;
}

pub fn is_access_cookie(name: &str) -> bool {
    name == ACCESS_COOKIE || name == BINDING_COOKIE
}

fn named<'a>(cookies: &'a [(String, String)], name: &'a str) -> impl Iterator<Item = &'a str> {
    cookies
        .iter()
        .filter(move |(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

pub fn pick(cookies: &[(String, String)], now: u64) -> Credential {
    let mut sessions = named(cookies, ACCESS_COOKIE).peekable();
    if sessions.peek().is_none() {
        return Credential::Missing;
    }
    let Some(session) = sessions.find(|token| is_live(token, now)) else {
        return Credential::Expired;
    };
    let header = match named(cookies, BINDING_COOKIE).next() {
        Some(binding) => format!("{ACCESS_COOKIE}={session}; {BINDING_COOKIE}={binding}"),
        None => format!("{ACCESS_COOKIE}={session}"),
    };
    Credential::Session(header)
}

pub async fn current(platform: &Platform, source: &impl CookieSource, now: u64) -> Credential {
    if platform.is_dev() {
        return Credential::Dev;
    }
    pick(&source.cookies().await, now)
}

pub struct LiveCookies<R: Runtime> {
    webview: Webview<R>,
    origin: Url,
}

impl<R: Runtime> LiveCookies<R> {
    pub fn new(webview: Webview<R>, platform: &Platform) -> Self {
        Self {
            webview,
            origin: platform.base().clone(),
        }
    }

    pub fn forget(&self) {
        let found = self.webview.cookies_for_url(self.origin.clone());
        for cookie in found.unwrap_or_default() {
            if is_access_cookie(cookie.name()) {
                let _ = self.webview.delete_cookie(cookie);
            }
        }
    }
}

impl<R: Runtime> CookieSource for LiveCookies<R> {
    fn cookies(&self) -> impl Future<Output = Vec<(String, String)>> + Send {
        let found = self.webview.cookies_for_url(self.origin.clone());
        let pairs: Vec<(String, String)> = found
            .unwrap_or_default()
            .iter()
            .filter(|cookie| is_access_cookie(cookie.name()))
            .map(|cookie| (cookie.name().to_owned(), cookie.value().to_owned()))
            .collect();
        async move { pairs }
    }
}

#[cfg(test)]
#[path = "credential_tests.rs"]
mod tests;
