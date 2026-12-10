use std::fs;

use std::path::Path;

use super::{
    Folder, MARKER, area_ok, choose, expand, expand_on, name_ok, save_setting, saved_setting,
    unix_separator, windows_separator,
};
use crate::temp_dir::TempDir;

fn chosen(dir: &TempDir) -> Folder {
    Folder::new(
        choose(dir.path().to_str().expect("utf-8"), None).expect("an empty folder is accepted"),
    )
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
    assert_eq!(choose("notes", None).err().as_deref(), Some("not_absolute"));
    let dir = TempDir::new();
    let missing = dir.path().join("missing");
    assert_eq!(
        choose(missing.to_str().expect("utf-8"), None)
            .err()
            .as_deref(),
        Some("not_a_folder")
    );
    let busy = dir.path().join("busy");
    fs::create_dir_all(&busy).expect("made");
    fs::write(busy.join("taxes.md"), "mine").expect("written");
    assert_eq!(
        choose(busy.to_str().expect("utf-8"), None).err().as_deref(),
        Some("not_empty")
    );
    let root = TempDir::new();
    let folder = chosen(&root);
    assert!(root.path().join(MARKER).is_file());
    folder.write("10-19/a.md", "text").expect("written");
    assert!(choose(root.path().to_str().expect("utf-8"), None).is_ok());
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
    let folder = choose(root.path().to_str().expect("utf-8"), None).expect("chosen");
    save_setting(&setting, Some(&folder)).expect("saved");
    assert_eq!(saved_setting(&setting), Some(folder.clone()));
    fs::remove_file(folder.join(MARKER)).expect("removed");
    assert_eq!(saved_setting(&setting), None);
    save_setting(&setting, None).expect("forgotten");
    save_setting(&setting, None).expect("forgetting twice is fine");
    assert!(!setting.exists());
}

const JUNK: [&str; 4] = [".DS_Store", "._trip.md", "Thumbs.db", "desktop.ini"];

fn holding(dir: &Path, names: &[&str]) {
    fs::create_dir_all(dir).expect("made");
    for name in names {
        fs::write(dir.join(name), "x").expect("written");
    }
}

#[test]
fn takes_a_folder_that_holds_only_files_the_system_left_there() {
    let dir = TempDir::new();
    holding(dir.path(), &JUNK);
    assert!(choose(dir.path().to_str().expect("utf-8"), None).is_ok());
}

#[test]
fn still_refuses_a_folder_with_anything_else_beside_the_system_files() {
    for other in ["taxes.md", ".hidden", "notes"] {
        let dir = TempDir::new();
        holding(dir.path(), &[".DS_Store", other]);
        assert_eq!(
            choose(dir.path().to_str().expect("utf-8"), None)
                .err()
                .as_deref(),
            Some("not_empty"),
            "{other}"
        );
    }
}

#[test]
fn deletes_system_files_with_the_last_page_of_an_area() {
    let dir = TempDir::new();
    let folder = chosen(&dir);
    folder.write("10-19/a.md", "one").expect("written");
    holding(&dir.path().join("10-19"), &JUNK);
    folder.remove("10-19/a.md").expect("removed");
    assert!(!dir.path().join("10-19").exists());
}

#[test]
fn keeps_an_area_folder_and_its_system_files_while_other_files_remain() {
    let dir = TempDir::new();
    let folder = chosen(&dir);
    folder.write("10-19/a.md", "one").expect("written");
    holding(&dir.path().join("10-19"), &[".DS_Store", "todo.txt"]);
    folder.remove("10-19/a.md").expect("removed");
    assert!(dir.path().join("10-19").join(".DS_Store").is_file());
    assert!(dir.path().join("10-19").join("todo.txt").is_file());
}

#[test]
fn expands_a_leading_tilde_to_the_home_folder() {
    let home = Path::new("/home/ana");
    assert_eq!(expand("~/uw-pages", Some(home)), home.join("uw-pages"));
    assert_eq!(expand("~", Some(home)), home.to_path_buf());
    for kept in ["~ana/x", "/srv/~/x", "notes"] {
        assert_eq!(expand(kept, Some(home)), Path::new(kept), "{kept}");
    }
    assert_eq!(expand("~/x", None), Path::new("~/x"));
}

#[test]
fn expands_a_tilde_before_a_backslash_on_windows() {
    let home = Path::new("C:\\Users\\ana");
    assert_eq!(
        expand_on("~\\uw-pages", Some(home), windows_separator),
        home.join("uw-pages")
    );
    assert_eq!(
        expand_on("~/uw-pages", Some(home), windows_separator),
        home.join("uw-pages")
    );
    assert_eq!(
        expand_on("~\\uw-pages", Some(home), unix_separator),
        Path::new("~\\uw-pages")
    );
}

#[test]
fn chooses_a_folder_named_from_the_home_folder() {
    let home = TempDir::new();
    fs::create_dir_all(home.path().join("uw-pages")).expect("made");
    let root = choose("~/uw-pages", Some(home.path())).expect("chosen");
    assert_eq!(
        root,
        home.path().join("uw-pages").canonicalize().expect("real")
    );
    assert_eq!(
        choose("~/uw-pages", None).err().as_deref(),
        Some("not_absolute")
    );
}
