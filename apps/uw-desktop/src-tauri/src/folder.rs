use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

pub const MARKER: &str = ".uw-desktop-folder";
const MARKER_TEXT: &str = "The unfoldingWord desktop app keeps pages here as markdown files, and deletes them when the copy is erased.\n";
const SENSITIVE: [&str; 2] = ["60-69", "70-79"];
const NAME_LIMIT: usize = 200;
const FILE_LIMIT: u64 = 2_000_000;
const REFUSED_CHARS: [char; 9] = ['/', '\\', ':', '<', '>', '"', '|', '?', '*'];
const SYSTEM_FILES: [&str; 3] = [".DS_Store", "Thumbs.db", "desktop.ini"];
const SYSTEM_PREFIX: &str = "._";

fn not_allowed() -> String {
    "not_allowed".to_owned()
}

pub fn area_ok(area: &str) -> bool {
    let b = area.as_bytes();
    b.len() == 5
        && b[0].is_ascii_digit()
        && b[1] == b'0'
        && b[2] == b'-'
        && b[3] == b[0]
        && b[4] == b'9'
        && !SENSITIVE.contains(&area)
}

pub fn name_ok(name: &str) -> bool {
    name.len() > ".md".len()
        && name.len() <= NAME_LIMIT
        && name.ends_with(".md")
        && !name.starts_with('.')
        && !name
            .chars()
            .any(|c| c.is_control() || REFUSED_CHARS.contains(&c))
}

fn split(relative: &str) -> Option<(&str, &str)> {
    let (area, name) = relative.split_once('/')?;
    (area_ok(area) && name_ok(name)).then_some((area, name))
}

pub fn relative_of(root: &Path, path: &Path) -> Option<String> {
    let parts: Vec<&str> = path
        .strip_prefix(root)
        .ok()?
        .components()
        .map(|part| match part {
            Component::Normal(text) => text.to_str(),
            _ => None,
        })
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        [area, name] if area_ok(area) && name_ok(name) => Some(format!("{area}/{name}")),
        _ => None,
    }
}

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink())
}

fn is_system_file(name: &str) -> bool {
    name.starts_with(SYSTEM_PREFIX)
        || SYSTEM_FILES
            .iter()
            .any(|known| known.eq_ignore_ascii_case(name))
}

fn system_files_only(dir: &Path) -> Option<Vec<PathBuf>> {
    fs::read_dir(dir)
        .ok()?
        .map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name();
            let plain = entry.file_type().ok()?.is_file();
            (plain && is_system_file(&name.to_string_lossy())).then(|| entry.path())
        })
        .collect()
}

fn remove_area_dir(dir: &Path) {
    for file in system_files_only(dir).unwrap_or_default() {
        let _ = fs::remove_file(file);
    }
    let _ = fs::remove_dir(dir);
}

pub fn unix_separator(c: char) -> bool {
    c == '/'
}

pub fn windows_separator(c: char) -> bool {
    c == '/' || c == '\\'
}

pub fn expand_on(path: &str, home: Option<&Path>, separator: fn(char) -> bool) -> PathBuf {
    let (Some(rest), Some(home)) = (path.strip_prefix('~'), home) else {
        return PathBuf::from(path);
    };
    let mut chars = rest.chars();
    match chars.next() {
        None => home.to_path_buf(),
        Some(first) if separator(first) => home.join(chars.as_str()),
        Some(_) => PathBuf::from(path),
    }
}

pub fn expand(path: &str, home: Option<&Path>) -> PathBuf {
    let separator = if cfg!(windows) {
        windows_separator
    } else {
        unix_separator
    };
    expand_on(path, home, separator)
}

pub fn choose(path: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    let expanded = expand(path, home);
    let given = expanded.as_path();
    if !given.is_absolute() {
        return Err("not_absolute".to_owned());
    }
    let root = given
        .canonicalize()
        .map_err(|_| "not_a_folder".to_owned())?;
    if !root.is_dir() {
        return Err("not_a_folder".to_owned());
    }
    if !root.join(MARKER).is_file() {
        fs::read_dir(&root).map_err(|_| "not_a_folder".to_owned())?;
        system_files_only(&root).ok_or_else(|| "not_empty".to_owned())?;
    }
    fs::write(root.join(MARKER), MARKER_TEXT).map_err(|_| "write_failed".to_owned())?;
    Ok(root)
}

pub fn setting_root(setting: &Path) -> Option<PathBuf> {
    Some(PathBuf::from(fs::read_to_string(setting).ok()?.trim()))
}

pub fn saved_setting(setting: &Path) -> Option<PathBuf> {
    let root = setting_root(setting)?;
    root.join(MARKER).is_file().then_some(root)
}

pub fn save_setting(setting: &Path, root: Option<&Path>) -> Result<(), String> {
    let failed = |_| "write_failed".to_owned();
    match root {
        Some(root) => {
            if let Some(parent) = setting.parent() {
                fs::create_dir_all(parent).map_err(failed)?;
            }
            let text = root.to_str().ok_or_else(not_allowed)?;
            fs::write(setting, text).map_err(failed)
        }
        None => match fs::remove_file(setting) {
            Err(error) if error.kind() != ErrorKind::NotFound => Err(failed(error)),
            _ => Ok(()),
        },
    }
}

pub struct Folder {
    root: PathBuf,
}

impl Folder {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn file(&self, relative: &str) -> Result<(PathBuf, PathBuf), String> {
        let (area, name) = split(relative).ok_or_else(not_allowed)?;
        let dir = self.root.join(area);
        let file = dir.join(name);
        if is_link(&dir) || is_link(&file) {
            return Err(not_allowed());
        }
        Ok((dir, file))
    }

    pub fn list(&self) -> Result<Vec<String>, String> {
        let unreadable = |_| "unreadable".to_owned();
        let mut found = Vec::new();
        for area in fs::read_dir(&self.root).map_err(unreadable)?.flatten() {
            let area_name = area.file_name().to_string_lossy().into_owned();
            if !area_ok(&area_name) || !area.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            for file in fs::read_dir(area.path()).map_err(unreadable)?.flatten() {
                let name = file.file_name().to_string_lossy().into_owned();
                if name_ok(&name) && file.file_type().is_ok_and(|kind| kind.is_file()) {
                    found.push(format!("{area_name}/{name}"));
                }
            }
        }
        found.sort();
        Ok(found)
    }

    pub fn read(&self, relative: &str) -> Result<Option<String>, String> {
        let (_, file) = self.file(relative)?;
        let meta = match fs::metadata(&file) {
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("unreadable".to_owned()),
            Ok(meta) => meta,
        };
        if meta.len() > FILE_LIMIT {
            return Err("too_large".to_owned());
        }
        fs::read_to_string(&file)
            .map(Some)
            .map_err(|_| "unreadable".to_owned())
    }

    pub fn write(&self, relative: &str, text: &str) -> Result<(), String> {
        let (dir, file) = self.file(relative)?;
        let failed = |_| "write_failed".to_owned();
        fs::create_dir_all(&dir).map_err(failed)?;
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(not_allowed)?;
        let temporary = dir.join(format!(".{name}.uw-tmp"));
        fs::write(&temporary, text).map_err(failed)?;
        fs::rename(&temporary, &file).map_err(failed)
    }

    pub fn remove(&self, relative: &str) -> Result<(), String> {
        let (dir, file) = self.file(relative)?;
        match fs::remove_file(&file) {
            Err(error) if error.kind() != ErrorKind::NotFound => Err("write_failed".to_owned()),
            _ => {
                remove_area_dir(&dir);
                Ok(())
            }
        }
    }
}

#[cfg(test)]
#[path = "folder_tests.rs"]
mod tests;
