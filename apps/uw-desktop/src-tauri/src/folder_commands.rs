use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Instant;

use serde::Serialize;
use tauri::{State, Webview};

use crate::folder::{Folder, MARKER, choose, save_setting, saved_setting, setting_root};
use crate::shell::{Shell, ensure_local};
use crate::watch::{Changes, FolderWatch, QUIET, watch};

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

    fn folder<T>(&self, work: impl FnOnce(&Folder) -> Result<T, String>) -> Result<T, String> {
        self.with(|open| match open {
            Some(open) => work(&open.folder),
            None => Err("no_folder".to_owned()),
        })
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
            let root = choose(path)?;
            let next = opened(root.clone())?;
            save_setting(&self.setting, Some(&root))?;
            *open = Some(next);
            Ok(root.to_string_lossy().into_owned())
        })
    }

    pub fn forget(&self) -> Result<(), String> {
        self.with(|open| {
            save_setting(&self.setting, None)?;
            *open = None;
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
    ensure_local(&webview)?;
    shell.folder.current()
}

#[tauri::command]
pub async fn folder_choose(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<String, String> {
    ensure_local(&webview)?;
    shell.folder.choose(&path)
}

#[tauri::command]
pub async fn folder_forget(webview: Webview, shell: State<'_, Shell>) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.folder.forget()
}

#[tauri::command]
pub async fn folder_changes(webview: Webview, shell: State<'_, Shell>) -> Result<Changes, String> {
    ensure_local(&webview)?;
    shell.folder.changes()
}

#[tauri::command]
pub async fn folder_list(webview: Webview, shell: State<'_, Shell>) -> Result<Vec<String>, String> {
    ensure_local(&webview)?;
    shell.folder.folder(Folder::list)
}

#[tauri::command]
pub async fn folder_read(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<Option<String>, String> {
    ensure_local(&webview)?;
    shell.folder.folder(|folder| folder.read(&path))
}

#[tauri::command]
pub async fn folder_write(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
    text: String,
) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.folder.folder(|folder| folder.write(&path, &text))
}

#[tauri::command]
pub async fn folder_remove(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.folder.folder(|folder| folder.remove(&path))
}

#[cfg(test)]
#[path = "folder_commands_tests.rs"]
mod tests;
