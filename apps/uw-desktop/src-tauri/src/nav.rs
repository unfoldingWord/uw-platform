use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Webview};
use tauri_plugin_opener::OpenerExt;
use url::{Host, Url};

use crate::origin::{Platform, SignInHosts};

const REFUSAL: &str = "disallowed_useragent";
const LOGOUT_PATH: &str = "/cdn-cgi/access/logout";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Label {
    Live,
    Local,
}

impl Label {
    pub fn of(label: &str) -> Option<Self> {
        match label {
            "live" => Some(Self::Live),
            "local" => Some(Self::Local),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReservedPath {
    Settings,
    SignOut,
    Review,
    Sync,
}

impl ReservedPath {
    pub fn of(path: &str) -> Option<Self> {
        match path {
            "/desktop" | "/desktop/settings" => Some(Self::Settings),
            LOGOUT_PATH | "/desktop/sign-out" => Some(Self::SignOut),
            "/offline/reconnect" => Some(Self::Review),
            "/desktop/sync" => Some(Self::Sync),
            _ => None,
        }
    }

    pub fn local_path(self) -> &'static str {
        match self {
            Self::Settings => "/desktop/settings",
            Self::SignOut => "/desktop/sign-out",
            Self::Review => "/offline/reconnect",
            Self::Sync => "/desktop/sync",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    Stay,
    Reserved(ReservedPath),
    Local(String),
    ShowLive(Url),
    Browser,
    HandOff,
    Block,
}

pub struct Policy {
    platform: Platform,
    hosts: SignInHosts,
    idp_in_window: bool,
    allow_logout_once: bool,
    signing_in: bool,
}

impl Policy {
    pub fn new(platform: Platform, hosts: SignInHosts, idp_in_window: bool) -> Self {
        Self {
            platform,
            hosts,
            idp_in_window,
            allow_logout_once: false,
            signing_in: false,
        }
    }

    pub fn idp_in_window(&self) -> bool {
        self.idp_in_window
    }

    pub fn allow_logout_once(&mut self) {
        self.allow_logout_once = true;
    }

    pub fn page_refused(&mut self, url: &Url, text: &str) -> bool {
        let refused = self.signing_in && self.hosts.is_idp(url) && page_refuses(text);
        if refused {
            self.idp_in_window = false;
        }
        refused
    }
}

#[cfg(windows)]
const LOCAL: (&str, &str) = ("http", "tauri.localhost");
#[cfg(not(windows))]
const LOCAL: (&str, &str) = ("tauri", "localhost");

pub fn is_local(url: &Url) -> bool {
    url.scheme() == LOCAL.0 && url.host_str() == Some(LOCAL.1) && url.port().is_none()
}

pub fn path_of(url: &Url) -> String {
    match url.query() {
        Some(query) => format!("{}?{query}", url.path()),
        None => url.path().to_owned(),
    }
}

fn decodes_to_refusal(value: &str) -> bool {
    let trimmed = value.trim_end_matches('=');
    [
        URL_SAFE_NO_PAD.decode(trimmed),
        STANDARD_NO_PAD.decode(trimmed),
    ]
    .into_iter()
    .flatten()
    .any(|bytes| page_refuses(&String::from_utf8_lossy(&bytes)))
}

pub fn refuses_embedded(url: &Url) -> bool {
    page_refuses(url.path())
        || url
            .query_pairs()
            .any(|(_, value)| page_refuses(&value) || decodes_to_refusal(&value))
}

pub fn page_refuses(text: &str) -> bool {
    text.contains(REFUSAL)
}

fn platform_route(policy: &mut Policy, url: &Url) -> Route {
    let path = url.path();
    match ReservedPath::of(path) {
        Some(ReservedPath::SignOut) if path == LOGOUT_PATH && policy.allow_logout_once => {
            policy.allow_logout_once = false;
            Route::Stay
        }
        Some(reserved) => Route::Reserved(reserved),
        None if path.starts_with("/desktop/") => Route::Block,
        None if path.starts_with("/offline/") => Route::Local(path_of(url)),
        None => Route::Stay,
    }
}

fn idp_route(policy: &mut Policy, url: &Url) -> Route {
    if refuses_embedded(url) {
        policy.idp_in_window = false;
    }
    if policy.idp_in_window {
        Route::Stay
    } else {
        Route::HandOff
    }
}

fn on_this_computer(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_unspecified(),
        Some(Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unspecified(),
        None => true,
    }
}

fn outside(url: &Url) -> Route {
    if url.scheme() == "https" && !on_this_computer(url) {
        Route::Browser
    } else {
        Route::Block
    }
}

fn live_route(policy: &mut Policy, url: &Url) -> Route {
    if policy.platform.owns(url) {
        policy.signing_in = false;
        platform_route(policy, url)
    } else if policy.hosts.is_team(url) {
        policy.signing_in = true;
        Route::Stay
    } else if policy.hosts.is_idp(url) && policy.signing_in {
        idp_route(policy, url)
    } else {
        outside(url)
    }
}

fn local_route(policy: &Policy, url: &Url) -> Route {
    if is_local(url) {
        Route::Stay
    } else if policy.platform.owns(url) {
        Route::ShowLive(url.clone())
    } else {
        outside(url)
    }
}

pub fn route(policy: &mut Policy, label: Label, url: &Url) -> Route {
    match label {
        Label::Live => live_route(policy, url),
        Label::Local => local_route(policy, url),
    }
}

pub fn interim(route: Route) -> Route {
    match route {
        Route::Stay => Route::Stay,
        Route::ShowLive(_) => Route::Browser,
        _ => Route::Block,
    }
}

pub fn open_outside<R: Runtime>(webview: &Webview<R>, url: &Url) {
    let _ = webview.opener().open_url(url.as_str(), None::<&str>);
}

pub fn plugin<R: Runtime>(platform: Platform) -> TauriPlugin<R> {
    let policy = Mutex::new(Policy::new(platform, SignInHosts::default(), true));
    Builder::new("navigation-lock")
        .on_navigation(move |webview, url| {
            let found = match policy.lock() {
                Ok(mut policy) => interim(route(&mut policy, Label::Local, url)),
                Err(_) => Route::Block,
            };
            match found {
                Route::Stay => true,
                Route::Browser => {
                    open_outside(webview, url);
                    false
                }
                _ => false,
            }
        })
        .build()
}

#[cfg(test)]
#[path = "nav_tests.rs"]
mod tests;
