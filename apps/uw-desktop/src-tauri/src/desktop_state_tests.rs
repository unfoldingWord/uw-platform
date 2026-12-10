use super::DesktopState;
use crate::temp_dir::TempDir;

const ORIGIN: &str = "https://example.org";

#[test]
fn starts_at_home_with_sign_in_inside_the_window_when_nothing_was_saved() {
    let dir = TempDir::new();
    let state = DesktopState::load(&dir.path().join("desktop-state.json"), ORIGIN);
    assert_eq!(state, DesktopState::fresh(ORIGIN));
    assert_eq!(state.last_path(), "/");
    assert!(state.idp_in_window());
}

#[test]
fn restores_the_last_path_and_the_sign_in_choice_after_a_restart() {
    let dir = TempDir::new();
    let file = dir.path().join("desktop-state.json");
    let mut state = DesktopState::fresh(ORIGIN);
    state.set_last_path("/pages/a?tab=history");
    state.hand_off_sign_in();
    state.save(&file).expect("saved");
    let again = DesktopState::load(&file, ORIGIN);
    assert_eq!(again.last_path(), "/pages/a");
    assert!(!again.idp_in_window());
}

#[test]
fn forgets_the_last_path_of_another_platform_but_keeps_the_sign_in_choice() {
    let dir = TempDir::new();
    let file = dir.path().join("desktop-state.json");
    let mut state = DesktopState::fresh("https://other.example");
    state.set_last_path("/pages/b");
    state.hand_off_sign_in();
    state.save(&file).expect("saved");
    let again = DesktopState::load(&file, ORIGIN);
    assert_eq!(again.last_path(), "/");
    assert!(!again.idp_in_window());
}

#[test]
fn ignores_a_saved_path_that_is_not_a_platform_path() {
    let dir = TempDir::new();
    let file = dir.path().join("desktop-state.json");
    for bad in ["https://evil.test/", "//evil.test/x", "pages/a", ""] {
        let mut state = DesktopState::fresh(ORIGIN);
        state.set_last_path(bad);
        assert_eq!(state.last_path(), "/", "{bad}");
        std::fs::write(
            &file,
            format!(r#"{{"origin":"{ORIGIN}","lastPath":"{bad}","idpInWindow":true}}"#),
        )
        .expect("written");
        assert_eq!(DesktopState::load(&file, ORIGIN).last_path(), "/", "{bad}");
    }
}

#[test]
fn starts_fresh_from_a_damaged_file() {
    let dir = TempDir::new();
    let file = dir.path().join("desktop-state.json");
    std::fs::write(&file, "{not json").expect("written");
    assert_eq!(
        DesktopState::load(&file, ORIGIN),
        DesktopState::fresh(ORIGIN)
    );
}

#[test]
fn creates_the_folder_it_saves_into() {
    let dir = TempDir::new();
    let file = dir.path().join("new").join("desktop-state.json");
    DesktopState::fresh(ORIGIN).save(&file).expect("saved");
    assert!(file.exists());
}

#[test]
fn keeps_no_query_and_no_access_path_as_the_last_path() {
    let mut state = DesktopState::fresh(ORIGIN);
    state.set_last_path("/wiki?q=private");
    assert_eq!(state.last_path(), "/wiki");
    state.set_last_path("/cdn-cgi/access/authorized?token=secret");
    assert_eq!(state.last_path(), "/");
}
