use reqwest::Client;
use tauri::webview::Cookie;
use tauri::{AppHandle, Runtime, Webview};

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
