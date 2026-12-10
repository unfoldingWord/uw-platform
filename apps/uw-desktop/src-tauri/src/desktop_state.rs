use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub const STATE_FILE: &str = "desktop-state.json";
const HOME: &str = "/";
const ACCESS_PATHS: &str = "/cdn-cgi/";

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopState {
    origin: String,
    last_path: String,
    idp_in_window: bool,
}

fn is_platform_path(path: &str) -> bool {
    path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains('\\')
        && !path.starts_with(ACCESS_PATHS)
}

fn without_query(path: &str) -> &str {
    path.split(['?', '#']).next().unwrap_or(HOME)
}

impl DesktopState {
    pub fn fresh(origin: &str) -> Self {
        Self {
            origin: origin.to_owned(),
            last_path: HOME.to_owned(),
            idp_in_window: true,
        }
    }

    pub fn load(file: &Path, origin: &str) -> Self {
        let saved = fs::read(file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Self>(&bytes).ok());
        let Some(saved) = saved else {
            return Self::fresh(origin);
        };
        let mut state = Self {
            idp_in_window: saved.idp_in_window,
            ..Self::fresh(origin)
        };
        if saved.origin == origin {
            state.set_last_path(&saved.last_path);
        }
        state
    }

    pub fn save(&self, file: &Path) -> Result<(), String> {
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder).map_err(|_| "state_not_saved".to_owned())?;
        }
        let text = serde_json::to_vec(self).map_err(|_| "state_not_saved".to_owned())?;
        fs::write(file, text).map_err(|_| "state_not_saved".to_owned())
    }

    pub fn last_path(&self) -> &str {
        &self.last_path
    }

    pub fn idp_in_window(&self) -> bool {
        self.idp_in_window
    }

    pub fn set_last_path(&mut self, path: &str) {
        let path = without_query(path);
        self.last_path = if is_platform_path(path) {
            path.to_owned()
        } else {
            HOME.to_owned()
        };
    }

    pub fn hand_off_sign_in(&mut self) {
        self.idp_in_window = false;
    }
}

#[cfg(test)]
#[path = "desktop_state_tests.rs"]
mod tests;
