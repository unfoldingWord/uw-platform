use super::{FolderSlot, setting_file};
use crate::temp_dir::TempDir;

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
    assert_eq!(again.current().expect("read").as_deref(), Some(path));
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
