use std::fs;
use std::thread::sleep;
use std::time::{Duration, Instant};

use super::{Changes, Debouncer, watch};
use crate::temp_dir::TempDir;

const QUIET: Duration = Duration::from_millis(300);

fn changes(settled: &[&str], waiting: &[&str]) -> Changes {
    Changes {
        settled: settled.iter().map(|path| (*path).to_owned()).collect(),
        waiting: waiting.iter().map(|path| (*path).to_owned()).collect(),
    }
}

#[test]
fn settles_a_path_once_it_has_been_quiet_for_the_whole_wait() {
    let start = Instant::now();
    let mut debouncer = Debouncer::new(Duration::from_secs(1));
    debouncer.record("10-19/a.md".to_owned(), start);
    debouncer.record("10-19/b.md".to_owned(), start);
    let half = start + Duration::from_millis(500);
    debouncer.record("10-19/b.md".to_owned(), half);
    assert_eq!(
        debouncer.drain(half),
        changes(&[], &["10-19/a.md", "10-19/b.md"])
    );
    let later = start + Duration::from_secs(1);
    assert_eq!(
        debouncer.drain(later),
        changes(&["10-19/a.md"], &["10-19/b.md"])
    );
    let end = half + Duration::from_secs(1);
    assert_eq!(debouncer.drain(end), changes(&["10-19/b.md"], &[]));
    assert_eq!(debouncer.drain(end), changes(&[], &[]));
}

fn settled_within(watched: &super::FolderWatch, wait: Duration) -> Vec<String> {
    let until = Instant::now() + wait;
    let mut seen = Vec::new();
    while Instant::now() < until {
        seen.extend(watched.changes(Instant::now()).settled);
        sleep(Duration::from_millis(50));
    }
    seen.sort();
    seen.dedup();
    seen
}

#[test]
fn reports_a_saved_page_file_once_its_writes_stop() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    let watched = watch(dir.path(), QUIET).expect("watching");
    let file = dir.path().join("10-19").join("a.md");
    for n in 0..6 {
        fs::write(&file, format!("draft {n}")).expect("written");
        sleep(Duration::from_millis(100));
        assert!(
            watched.changes(Instant::now()).settled.is_empty(),
            "write {n}"
        );
    }
    assert_eq!(
        settled_within(&watched, Duration::from_secs(3)),
        vec!["10-19/a.md"]
    );
}

#[test]
fn reports_a_new_area_folder_file_and_a_deleted_file() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    fs::write(dir.path().join("10-19").join("old.md"), "x").expect("written");
    let watched = watch(dir.path(), QUIET).expect("watching");
    fs::remove_file(dir.path().join("10-19").join("old.md")).expect("removed");
    fs::create_dir_all(dir.path().join("20-29")).expect("made");
    sleep(Duration::from_millis(100));
    fs::write(dir.path().join("20-29").join("new.md"), "x").expect("written");
    assert_eq!(
        settled_within(&watched, Duration::from_secs(3)),
        vec!["10-19/old.md", "20-29/new.md"]
    );
}

#[test]
fn ignores_sensitive_areas_temporary_files_and_other_files() {
    let dir = TempDir::new();
    for area in ["10-19", "60-69", "notes"] {
        fs::create_dir_all(dir.path().join(area)).expect("made");
    }
    let watched = watch(dir.path(), QUIET).expect("watching");
    fs::write(dir.path().join("60-69").join("s.md"), "x").expect("written");
    fs::write(dir.path().join("notes").join("n.md"), "x").expect("written");
    fs::write(dir.path().join("10-19").join(".a.md.uw-tmp"), "x").expect("written");
    fs::write(dir.path().join("10-19").join("todo.txt"), "x").expect("written");
    assert!(settled_within(&watched, Duration::from_secs(2)).is_empty());
}

#[test]
fn does_not_report_a_page_file_that_was_only_read() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    let file = dir.path().join("10-19").join("a.md");
    fs::write(&file, "page").expect("written");
    let watched = watch(dir.path(), QUIET).expect("watching");
    for _ in 0..3 {
        assert_eq!(fs::read_to_string(&file).expect("read"), "page");
        sleep(Duration::from_millis(100));
    }
    assert!(settled_within(&watched, Duration::from_secs(2)).is_empty());
}

const LONG_AFTER: Duration = Duration::from_secs(60);

fn late_event(watched: &super::FolderWatch, relative: &str) {
    watched.heard(&[relative]);
}

fn settled_long_after(watched: &super::FolderWatch) -> Vec<String> {
    watched.changes(Instant::now() + LONG_AFTER).settled
}

#[test]
fn does_not_report_a_late_event_for_a_file_whose_content_is_unchanged() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    fs::write(dir.path().join("10-19").join("a.md"), "page").expect("written");
    let watched = watch(dir.path(), QUIET).expect("watching");
    late_event(&watched, "10-19/a.md");
    assert!(settled_long_after(&watched).is_empty());
}

#[test]
fn does_not_report_the_apps_own_write_or_removal_when_its_event_comes_late() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    fs::write(dir.path().join("10-19").join("gone.md"), "old").expect("written");
    let watched = watch(dir.path(), QUIET).expect("watching");
    fs::write(dir.path().join("10-19").join("a.md"), "mine").expect("written");
    watched.wrote("10-19/a.md", "mine");
    fs::remove_file(dir.path().join("10-19").join("gone.md")).expect("removed");
    watched.removed("10-19/gone.md");
    late_event(&watched, "10-19/a.md");
    late_event(&watched, "10-19/gone.md");
    assert!(settled_long_after(&watched).is_empty());
}

#[test]
fn reports_a_file_once_for_each_change_from_the_content_last_known() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.path().join("10-19")).expect("made");
    let file = dir.path().join("10-19").join("a.md");
    fs::write(&file, "page").expect("written");
    let watched = watch(dir.path(), QUIET).expect("watching");
    fs::write(&file, "edited").expect("written");
    late_event(&watched, "10-19/a.md");
    assert_eq!(settled_long_after(&watched), vec!["10-19/a.md"]);
    late_event(&watched, "10-19/a.md");
    assert!(settled_long_after(&watched).is_empty());
    fs::remove_file(&file).expect("removed");
    late_event(&watched, "10-19/a.md");
    assert_eq!(settled_long_after(&watched), vec!["10-19/a.md"]);
}
