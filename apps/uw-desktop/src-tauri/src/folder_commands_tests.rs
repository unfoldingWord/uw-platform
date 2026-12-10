use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use url::Url;

use super::{Current, FolderSlot, pick_into, setting_file};
use crate::folder::MARKER;
use crate::temp_dir::TempDir;
use crate::testing::block_on;

fn bundled() -> Url {
    Url::parse(if cfg!(windows) {
        "http://tauri.localhost/index.html"
    } else {
        "tauri://localhost/index.html"
    })
    .expect("bundled page")
}

fn picking(
    slot: &FolderSlot,
    label: &str,
    url: Option<&Url>,
    answer: Option<&Path>,
) -> (Result<String, String>, bool) {
    let asked = Cell::new(false);
    let picked = block_on(pick_into(slot, label, url, || {
        asked.set(true);
        std::future::ready(answer.map(Path::to_path_buf))
    }));
    (picked, asked.get())
}

#[test]
fn keeps_the_folder_setting_beside_the_replica_file() {
    assert_eq!(
        setting_file("http---127-0-0-1-8787.sqlite3"),
        "http---127-0-0-1-8787.folder"
    );
}

#[test]
fn chooses_one_folder_at_a_time_and_remembers_it_across_launches() {
    let data = TempDir::new();
    let root = TempDir::new();
    let setting = data.path().join("origin.folder");
    let slot = FolderSlot::load(setting.clone());
    assert_eq!(slot.current().expect("read"), None);
    assert_eq!(slot.folder(|_| Ok(())).err().as_deref(), Some("no_folder"));
    let path = root.path().to_str().expect("utf-8");
    assert_eq!(slot.choose(path).expect("chosen"), path);
    assert_eq!(slot.choose(path).err().as_deref(), Some("in_use"));
    slot.folder(|folder| folder.write("10-19/a.md", "x"))
        .expect("written");
    let again = FolderSlot::load(setting.clone());
    assert_eq!(
        again.current().expect("read"),
        Some(Current::at(path, true))
    );
    again.forget().expect("forgotten");
    assert_eq!(again.current().expect("read"), None);
    assert_eq!(FolderSlot::load(setting).current().expect("read"), None);
    assert!(root.path().join("10-19").join("a.md").is_file());
}

#[test]
fn answers_no_changes_with_no_folder() {
    let data = TempDir::new();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    let changes = slot.changes().expect("read");
    assert!(changes.settled.is_empty() && changes.waiting.is_empty());
}

#[test]
fn names_a_saved_folder_it_cannot_open_as_unavailable() {
    let data = TempDir::new();
    let root = TempDir::new();
    let setting = data.path().join("origin.folder");
    let path = root.path().to_str().expect("utf-8");
    FolderSlot::load(setting.clone())
        .choose(path)
        .expect("chosen");
    std::fs::remove_file(root.path().join(MARKER)).expect("unplugged");
    let away = FolderSlot::load(setting.clone());
    assert_eq!(
        away.current().expect("read"),
        Some(Current::at(path, false))
    );
    assert_eq!(away.folder(|_| Ok(())).err().as_deref(), Some("no_folder"));
    assert_eq!(away.choose(path).expect("chosen again"), path);
    assert_eq!(away.current().expect("read"), Some(Current::at(path, true)));
    away.forget().expect("forgotten");
    assert_eq!(FolderSlot::load(setting).current().expect("read"), None);
}

#[test]
fn refuses_to_delete_in_a_folder_unplugged_while_open() {
    let data = TempDir::new();
    let root = TempDir::new();
    let setting = data.path().join("origin.folder");
    let path = root.path().to_str().expect("utf-8");
    let slot = FolderSlot::load(setting);
    slot.choose(path).expect("chosen");
    slot.folder(|folder| folder.write("10-19/a.md", "x"))
        .expect("written");
    let unplugged = data.path().join("unplugged");
    std::fs::rename(root.path(), &unplugged).expect("unplugged");
    assert_eq!(
        slot.current().expect("read"),
        Some(Current::at(path, false))
    );
    let removed = slot.folder(|folder| folder.remove("10-19/a.md"));
    assert_eq!(removed.err().as_deref(), Some("no_folder"));
    std::fs::rename(&unplugged, root.path()).expect("plugged in again");
    assert_eq!(slot.choose(path).expect("chosen again"), path);
    slot.folder(|folder| folder.remove("10-19/a.md"))
        .expect("removed");
    assert!(!root.path().join("10-19").join("a.md").exists());
}

#[test]
fn opens_no_folder_dialog_for_a_webview_that_is_not_the_sync_host() {
    let data = TempDir::new();
    let root = TempDir::new();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    let remote = Url::parse("https://example.org/").expect("remote");
    for (label, url) in [
        ("live", Some(bundled())),
        ("local", Some(remote)),
        ("local", None),
    ] {
        let (picked, asked) = picking(&slot, label, url.as_ref(), Some(root.path()));
        assert_eq!(picked.err().as_deref(), Some("not_sync_host"), "{label}");
        assert!(!asked, "{label}");
    }
    assert_eq!(slot.current().expect("read"), None);
}

#[test]
fn uses_the_folder_the_person_picked() {
    let data = TempDir::new();
    let root = TempDir::new();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    let (picked, asked) = picking(&slot, "local", Some(&bundled()), Some(root.path()));
    let path = root.path().to_str().expect("utf-8");
    assert!(asked);
    assert_eq!(picked.as_deref(), Ok(path));
    assert_eq!(slot.current().expect("read"), Some(Current::at(path, true)));
}

#[test]
fn changes_nothing_when_the_person_closes_the_dialog() {
    let data = TempDir::new();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    let (picked, asked) = picking(&slot, "local", Some(&bundled()), None);
    assert!(asked);
    assert_eq!(picked.err().as_deref(), Some("cancelled"));
    assert_eq!(slot.current().expect("read"), None);
}

#[test]
fn opens_no_dialog_while_a_folder_is_in_use() {
    let data = TempDir::new();
    let root = TempDir::new();
    let other: PathBuf = TempDir::new().path().to_path_buf();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    slot.choose(root.path().to_str().expect("utf-8"))
        .expect("chosen");
    let (picked, asked) = picking(&slot, "local", Some(&bundled()), Some(&other));
    assert_eq!(picked.err().as_deref(), Some("in_use"));
    assert!(!asked);
}

fn settled_long_after_late_events(slot: &FolderSlot, relatives: &[&str]) -> Vec<String> {
    slot.with(|open| {
        let open = open.as_ref().ok_or_else(|| "no_folder".to_owned())?;
        open.watch.heard(relatives);
        Ok(open
            .watch
            .changes(Instant::now() + Duration::from_secs(60))
            .settled)
    })
    .expect("drained")
}

#[test]
fn does_not_take_its_own_writes_and_removals_for_edits_when_their_events_come_late() {
    let data = TempDir::new();
    let root = TempDir::new();
    let slot = FolderSlot::load(data.path().join("origin.folder"));
    slot.choose(root.path().to_str().expect("utf-8"))
        .expect("chosen");
    slot.write("10-19/a.md", "first").expect("written");
    slot.write("10-19/gone.md", "old").expect("written");
    slot.remove("10-19/gone.md").expect("removed");
    slot.write("10-19/a.md", "second").expect("written");
    let late = settled_long_after_late_events(&slot, &["10-19/a.md", "10-19/gone.md"]);
    assert!(late.is_empty(), "{late:?}");
}
