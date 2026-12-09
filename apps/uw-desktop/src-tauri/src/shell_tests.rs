use super::{device_label, replica_file};

#[test]
fn names_the_replica_file_after_the_origin_alone() {
    assert_eq!(
        replica_file("https://uw-platform-staging.unfoldingword.workers.dev"),
        "https---uw-platform-staging-unfoldingword-workers-dev.sqlite3"
    );
    assert_eq!(
        replica_file("http://127.0.0.1:8787"),
        "http---127-0-0-1-8787.sqlite3"
    );
}

#[test]
fn gives_the_device_name_the_person_sees_and_never_an_empty_one() {
    assert_eq!(device_label(" ana-laptop.local \n"), "ana-laptop.local");
    assert_eq!(device_label("   "), "this computer");
    assert_eq!(device_label(&"x".repeat(200)).len(), 64);
}
