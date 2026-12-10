use reqwest::Client;
use tauri::webview::Cookie;
use tauri::{AppHandle, Runtime, Webview};

use crate::credential::Credential;
use crate::handoff::{self, Jar};
use crate::origin::Platform;
use crate::shell::{SystemBrowser, endpoints};
use crate::token::now;

struct LiveJar<'a, R: Runtime> {
    live: &'a Webview<R>,
}

impl<R: Runtime> Jar for LiveJar<'_, R> {
    fn set(&self, cookie: Cookie<'static>) -> Result<(), String> {
        self.live
            .set_cookie(cookie)
            .map_err(|_| "keychain".to_owned())
    }
}

pub fn sign_in_word(credential: &Credential) -> &'static str {
    match credential {
        Credential::Dev => "dev",
        Credential::Session(_) => "signed_in",
        Credential::Missing | Credential::Expired => "signed_out",
    }
}

pub async fn hand_off<R: Runtime>(
    app: AppHandle<R>,
    client: &Client,
    platform: &Platform,
    live: &Webview<R>,
) -> Result<(), String> {
    let browser = SystemBrowser { app };
    let jar = LiveJar { live };
    let endpoints = endpoints(platform)?;
    handoff::hand_off(client, &endpoints, &browser, &jar, now()).await
}

#[cfg(test)]
#[path = "access_session_tests.rs"]
mod tests;
