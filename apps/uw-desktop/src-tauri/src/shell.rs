use std::path::PathBuf;
use std::time::Duration;

use reqwest::Client;
use tauri::{AppHandle, Manager, Runtime, Url, Webview};
use tauri_plugin_opener::OpenerExt;

use crate::folder_commands::{FolderSlot, setting_file};
use crate::handoff::{Browser, Endpoints, TRANSFER_SERVICE};
use crate::http::client_builder;
use crate::nav::is_local;
use crate::origin::Platform;
use crate::sql::Db;
use crate::window::LOCAL;

const LOGIN_WAIT: Duration = Duration::from_secs(60);
const LABEL_LIMIT: usize = 64;
const LOCAL_SUFFIX: &str = ".local";

pub struct Shell {
    pub platform: Platform,
    pub db: Db,
    pub client: Client,
    pub login_client: Client,
    pub folder: FolderSlot,
}

pub fn replica_file(origin: &str) -> String {
    let safe: String = origin
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    format!("{safe}.sqlite3")
}

fn without_local_suffix(name: &str) -> &str {
    let cut = name.len().saturating_sub(LOCAL_SUFFIX.len());
    match name.get(cut..) {
        Some(tail) if tail.eq_ignore_ascii_case(LOCAL_SUFFIX) => &name[..cut],
        _ => name,
    }
}

pub fn device_label(hostname: &str) -> String {
    let name = without_local_suffix(hostname.trim()).trim();
    let trimmed: String = name.chars().take(LABEL_LIMIT).collect();
    if trimmed.is_empty() {
        "this computer".to_owned()
    } else {
        trimmed
    }
}

fn replicas_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|_| "no_data_folder".to_owned())?;
    Ok(folder.join("replicas"))
}

fn client(wait: Option<Duration>) -> Result<Client, String> {
    let builder = client_builder();
    let builder = match wait {
        Some(wait) => builder.timeout(wait),
        None => builder,
    };
    builder.build().map_err(|_| "no_http_client".to_owned())
}

pub fn open_shell<R: Runtime>(app: &AppHandle<R>, platform: Platform) -> Result<Shell, String> {
    let replicas = replicas_dir(app)?;
    let file = replica_file(&platform.origin());
    let db = Db::open(&replicas.join(&file))?;
    let folder = FolderSlot::load(replicas.join(setting_file(&file)));
    Ok(Shell {
        platform,
        db,
        client: client(None)?,
        login_client: client(Some(LOGIN_WAIT))?,
        folder,
    })
}

pub fn sync_host_allowed(label: &str, url: Option<&Url>) -> bool {
    label == LOCAL && url.is_some_and(is_local)
}

pub fn ensure_sync_host<R: Runtime>(webview: &Webview<R>) -> Result<(), String> {
    let url = webview.url().ok();
    if sync_host_allowed(webview.label(), url.as_ref()) {
        Ok(())
    } else {
        Err("not_sync_host".to_owned())
    }
}

pub fn endpoints(platform: &Platform) -> Result<Endpoints, String> {
    let transfer = Url::parse(TRANSFER_SERVICE).map_err(|_| "transfer_failed".to_owned())?;
    Ok(Endpoints {
        app: platform.base().clone(),
        transfer,
    })
}

pub struct SystemBrowser<R: Runtime> {
    pub app: AppHandle<R>,
}

impl<R: Runtime> Browser for SystemBrowser<R> {
    fn open(&self, url: &Url) -> Result<(), String> {
        if url.scheme() != "https" {
            return Err("browser".to_owned());
        }
        self.app
            .opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|_| "browser".to_owned())
    }
}

#[cfg(test)]
#[path = "shell_tests.rs"]
mod tests;
