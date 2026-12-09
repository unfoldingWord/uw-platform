use std::fs;

use super::{Folder, MARKER, area_ok, choose, name_ok, save_setting, saved_setting};
use crate::temp_dir::TempDir;

fn chosen(dir: &TempDir) -> Folder {
    Folder::new(choose(dir.path().to_str().expect("utf-8")).expect("an empty folder is accepted"))
}

#[test]
fn knows_an_area_folder_and_never_a_sensitive_one() {
    for area in ["00-09", "10-19", "90-99"] {
        assert!(area_ok(area), "{area}");
    }
    for area in ["60-69", "70-79", "10-20", "1-19", "..", "10-19 ", "a0-a9"] {
        assert!(!area_ok(area), "{area}");
    }
}

#[test]
fn reads_only_plain_markdown_file_names() {
    for name in ["page-1.md", "Trip Report.md"] {
        assert!(name_ok(name), "{name}");
    }
    let long = format!("{}.md", "x".repeat(300));
    for name in [
        ".hidden.md",
        "a/b.md",
        "a\\b.md",
        "x.txt",
        ".md",
        "a:b.md",
        long.as_str(),
    ] {
        assert!(!name_ok(name), "{name}");
    }
}

#[test]
fn takes_an_empty_folder_or_its_own_and_refuses_others() {
    assert_eq!(choose("notes").err().as_deref(), Some("not_absolute"));
    let dir = TempDir::new();
    let missing = dir.path().join("missing");
    assert_eq!(
        choose(missing.to_str().expect("utf-8")).err().as_deref(),
        Some("not_a_folder")
    );
    let busy = dir.path().join("busy");
    fs::create_dir_all(&busy).expect("made");
    fs::write(busy.join("taxes.md"), "mine").expect("written");
    assert_eq!(
        choose(busy.to_str().expect("utf-8")).err().as_deref(),
        Some("not_empty")
    );
    let root = TempDir::new();
    let folder = chosen(&root);
    assert!(root.path().join(MARKER).is_file());
    folder.write("10-19/a.md", "text").expect("written");
    assert!(choose(root.path().to_str().expect("utf-8")).is_ok());
}

#[test]
fn writes_reads_lists_and_removes_page_files() {
    let dir = TempDir::new();
    let folder = chosen(&dir);
    folder.write("10-19/a.md", "one").expect("written");
    folder.write("20-29/b.md", "two").expect("written");
    assert_eq!(
        folder.read("10-19/a.md").expect("read").as_deref(),
        Some("one")
    );
    assert_eq!(folder.read("10-19/none.md").expect("read"), None);
    assert_eq!(
        folder.list().expect("listed"),
        vec!["10-19/a.md", "20-29/b.md"]
    );
    folder.remove("20-29/b.md").expect("removed");
    folder.remove("20-29/b.md").expect("removing twice is fine");
    assert!(!dir.path().join("20-29").exists());
    assert_eq!(folder.list().expect("listed"), vec!["10-19/a.md"]);
}

#[test]
fn lists_only_page_files_of_ordinary_areas() {
    let dir = TempDir::new();
    let folder = chosen(&dir);
    for (area, name) in [
        ("60-69", "s.md"),
        ("notes", "n.md"),
        ("10-19", ".a.md.uw-tmp"),
    ] {
        fs::create_dir_all(dir.path().join(area)).expect("made");
        fs::write(dir.path().join(area).join(name), "x").expect("written");
    }
    fs::write(dir.path().join("10-19").join("todo.txt"), "x").expect("written");
    fs::write(dir.path().join("loose.md"), "x").expect("written");
    assert!(folder.list().expect("listed").is_empty());
}

#[test]
fn refuses_paths_outside_ordinary_area_folders() {
    let dir = TempDir::new();
    let folder = chosen(&dir);
    for path in [
        "../x.md",
        "10-19/../../x.md",
        "60-69/s.md",
        "70-79/s.md",
        "x.md",
        "10-19/a/b.md",
    ] {
        assert_eq!(
            folder.write(path, "x").err().as_deref(),
            Some("not_allowed"),
            "{path}"
        );
        assert_eq!(
            folder.read(path).err().as_deref(),
            Some("not_allowed"),
            "{path}"
        );
    }
    assert!(!dir.path().join("60-69").exists());
}

#[cfg(unix)]
#[test]
fn never_follows_a_link_out_of_the_folder() {
    let dir = TempDir::new();
    let outside = TempDir::new();
    fs::write(outside.path().join("secret.md"), "secret").expect("written");
    let folder = chosen(&dir);
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    std::os::unix::fs::symlink(
        outside.path().join("secret.md"),
        dir.path().join("10-19").join("link.md"),
    )
    .expect("linked");
    std::os::unix::fs::symlink(outside.path(), dir.path().join("20-29")).expect("linked");
    assert_eq!(
        folder.read("10-19/link.md").err().as_deref(),
        Some("not_allowed")
    );
    assert_eq!(
        folder.write("20-29/x.md", "x").err().as_deref(),
        Some("not_allowed")
    );
    assert!(folder.list().expect("listed").is_empty());
    assert!(!outside.path().join("x.md").exists());
}

#[test]
fn remembers_the_folder_only_while_it_is_still_the_app_folder() {
    let dir = TempDir::new();
    let setting = dir.path().join("settings").join("folder.txt");
    let root = TempDir::new();
    let folder = choose(root.path().to_str().expect("utf-8")).expect("chosen");
    save_setting(&setting, Some(&folder)).expect("saved");
    assert_eq!(saved_setting(&setting), Some(folder.clone()));
    fs::remove_file(folder.join(MARKER)).expect("removed");
    assert_eq!(saved_setting(&setting), None);
    save_setting(&setting, None).expect("forgotten");
    save_setting(&setting, None).expect("forgetting twice is fine");
    assert!(!setting.exists());
}
