use std::future::Future;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Instant;

use serde::Serialize;
use tauri::{State, Webview};
use url::Url;

use crate::folder::{Folder, MARKER, choose, save_setting, saved_setting, setting_root};
use crate::shell::{Shell, ensure_sync_host, sync_host_allowed};
use crate::watch::{Changes, FolderWatch, QUIET, watch};

const PICK_TITLE: &str = "Choose an empty folder for your pages";

struct Open {
    folder: Folder,
    watch: FolderWatch,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Current {
    pub path: String,
    pub available: bool,
}

impl Current {
    pub fn at(path: &str, available: bool) -> Self {
        Self {
            path: path.to_owned(),
            available,
        }
    }
}

pub struct FolderSlot {
    setting: PathBuf,
    open: Mutex<Option<Open>>,
}

fn opened(root: PathBuf) -> Result<Open, String> {
    let watch = watch(&root, QUIET)?;
    Ok(Open {
        folder: Folder::new(root),
        watch,
    })
}

pub fn setting_file(origin_file: &str) -> String {
    format!("{}.folder", origin_file.trim_end_matches(".sqlite3"))
}

impl FolderSlot {
    pub fn load(setting: PathBuf) -> Self {
        let open = saved_setting(&setting).and_then(|root| opened(root).ok());
        Self {
            setting,
            open: Mutex::new(open),
        }
    }

    fn with<T>(
        &self,
        work: impl FnOnce(&mut Option<Open>) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut open = self.open.lock().map_err(|_| "busy".to_owned())?;
        if open
            .as_ref()
            .is_some_and(|open| !open.folder.root().join(MARKER).is_file())
        {
            *open = None;
        }
        work(&mut open)
    }

    fn open<T>(&self, work: impl FnOnce(&Open) -> Result<T, String>) -> Result<T, String> {
        self.with(|open| match open {
            Some(open) => work(open),
            None => Err("no_folder".to_owned()),
        })
    }

    fn folder<T>(&self, work: impl FnOnce(&Folder) -> Result<T, String>) -> Result<T, String> {
        self.open(|open| work(&open.folder))
    }

    pub fn current(&self) -> Result<Option<Current>, String> {
        self.with(|open| {
            Ok(match open {
                Some(open) => Some(Current::at(&open.folder.root().to_string_lossy(), true)),
                None => setting_root(&self.setting)
                    .map(|root| Current::at(&root.to_string_lossy(), false)),
            })
        })
    }

    pub fn choose(&self, path: &str) -> Result<String, String> {
        self.with(|open| {
            if open.is_some() {
                return Err("in_use".to_owned());
            }
            let root = choose(path, std::env::home_dir().as_deref())?;
            let next = opened(root.clone())?;
            save_setting(&self.setting, Some(&root))?;
            *open = Some(next);
            Ok(root.to_string_lossy().into_owned())
        })
    }

    fn in_use(&self) -> Result<bool, String> {
        self.with(|open| Ok(open.is_some()))
    }

    pub fn forget(&self) -> Result<(), String> {
        self.with(|open| {
            save_setting(&self.setting, None)?;
            *open = None;
            Ok(())
        })
    }

    pub fn write(&self, relative: &str, text: &str) -> Result<(), String> {
        self.open(|open| {
            open.folder.write(relative, text)?;
            open.watch.wrote(relative, text);
            Ok(())
        })
    }

    pub fn remove(&self, relative: &str) -> Result<(), String> {
        self.open(|open| {
            open.folder.remove(relative)?;
            open.watch.removed(relative);
            Ok(())
        })
    }

    pub fn changes(&self) -> Result<Changes, String> {
        self.with(|open| {
            Ok(open
                .as_ref()
                .map(|open| open.watch.changes(Instant::now()))
                .unwrap_or_default())
        })
    }
}

#[tauri::command]
pub async fn folder_current(
    webview: Webview,
    shell: State<'_, Shell>,
) -> Result<Option<Current>, String> {
    ensure_sync_host(&webview)?;
    shell.folder.current()
}

#[tauri::command]
pub async fn folder_choose(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<String, String> {
    ensure_sync_host(&webview)?;
    shell.folder.choose(&path)
}

#[tauri::command]
pub async fn folder_forget(webview: Webview, shell: State<'_, Shell>) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    shell.folder.forget()
}

#[tauri::command]
pub async fn folder_changes(webview: Webview, shell: State<'_, Shell>) -> Result<Changes, String> {
    ensure_sync_host(&webview)?;
    shell.folder.changes()
}

#[tauri::command]
pub async fn folder_list(webview: Webview, shell: State<'_, Shell>) -> Result<Vec<String>, String> {
    ensure_sync_host(&webview)?;
    shell.folder.folder(Folder::list)
}

#[tauri::command]
pub async fn folder_read(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<Option<String>, String> {
    ensure_sync_host(&webview)?;
    shell.folder.folder(|folder| folder.read(&path))
}

#[tauri::command]
pub async fn folder_write(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
    text: String,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    shell.folder.write(&path, &text)
}

#[tauri::command]
pub async fn folder_remove(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    shell.folder.remove(&path)
}

pub async fn pick_into<D, F>(
    slot: &FolderSlot,
    label: &str,
    url: Option<&Url>,
    dialog: D,
) -> Result<String, String>
where
    D: FnOnce() -> F,
    F: Future<Output = Option<PathBuf>>,
{
    if !sync_host_allowed(label, url) {
        return Err("not_sync_host".to_owned());
    }
    if slot.in_use()? {
        return Err("in_use".to_owned());
    }
    let picked = dialog().await.ok_or_else(|| "cancelled".to_owned())?;
    slot.choose(picked.to_str().ok_or_else(|| "not_allowed".to_owned())?)
}

#[tauri::command]
pub async fn folder_pick(webview: Webview, shell: State<'_, Shell>) -> Result<String, String> {
    let url = webview.url().ok();
    let dialog = rfd::AsyncFileDialog::new()
        .set_title(PICK_TITLE)
        .set_parent(&webview.window());
    pick_into(
        &shell.folder,
        webview.label(),
        url.as_ref(),
        move || async move {
            let picked = dialog.pick_folder().await?;
            Some(picked.path().to_path_buf())
        },
    )
    .await
}

#[cfg(test)]
#[path = "folder_commands_tests.rs"]
mod tests;
