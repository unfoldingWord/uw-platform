use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Webview};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::origin::Platform;

#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    Stay,
    Browser,
    Block,
}

#[cfg(windows)]
const LOCAL: (&str, &str) = ("http", "tauri.localhost");
#[cfg(not(windows))]
const LOCAL: (&str, &str) = ("tauri", "localhost");

pub fn is_local(url: &Url) -> bool {
    url.scheme() == LOCAL.0 && url.host_str() == Some(LOCAL.1) && url.port().is_none()
}

pub fn route(platform: &Platform, url: &Url) -> Route {
    if is_local(url) {
        Route::Stay
    } else if platform.owns(url) {
        Route::Browser
    } else {
        Route::Block
    }
}

pub fn open_outside<R: Runtime>(webview: &Webview<R>, url: &Url) {
    let _ = webview.opener().open_url(url.as_str(), None::<&str>);
}

pub fn plugin<R: Runtime>(platform: Platform) -> TauriPlugin<R> {
    Builder::new("navigation-lock")
        .on_navigation(move |webview, url| match route(&platform, url) {
            Route::Stay => true,
            Route::Browser => {
                open_outside(webview, url);
                false
            }
            Route::Block => false,
        })
        .build()
}

#[cfg(test)]
#[path = "nav_tests.rs"]
mod tests;
