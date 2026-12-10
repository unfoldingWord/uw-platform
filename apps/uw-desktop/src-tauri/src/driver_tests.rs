use std::cell::RefCell;

use url::Url;

use super::{Driver, Hands, Msg};
use crate::copy_scripts::{
    COVER_SCRIPT, DIRTY_UNWATCH_SCRIPT, DIRTY_WATCH_SCRIPT, SYNC_SCRIPT, UNCOVER_SCRIPT,
};
use crate::desktop_state::DesktopState;
use crate::menu::MenuAction;
use crate::nav::ReservedPath;
use crate::origin::Platform;
use crate::probe::Reach;
use crate::status::{StatusView, status_script};
use crate::surface::{Event, LocalEvent, SIGNING_IN_PATH, Shown, Surface};

const ORIGIN: &str = "https://example.org";
const NOW_MS: u64 = 1_000_000;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Call {
    Show(Shown),
    Navigate(String),
    Emit(LocalEvent),
    DrawLocal(String),
    Eval(Shown, String),
    Status(String),
    StartProbe,
    Schedule(u64),
    Save(String, bool),
    AllowLogoutOnce,
    DeleteCookies,
    StartHandOff,
}

#[derive(Default)]
struct Recorder {
    calls: RefCell<Vec<Call>>,
}

impl Recorder {
    fn push(&self, call: Call) {
        self.calls.borrow_mut().push(call);
    }
}

impl Hands for Recorder {
    fn show(&self, shown: Shown) {
        self.push(Call::Show(shown));
    }
    fn navigate_live(&self, url: &Url) {
        self.push(Call::Navigate(url.to_string()));
    }
    fn emit_local(&self, event: &LocalEvent) {
        self.push(Call::Emit(event.clone()));
    }
    fn draw_local(&self, path: &str) {
        self.push(Call::DrawLocal(path.to_owned()));
    }
    fn eval(&self, on: Shown, script: &str) {
        self.push(Call::Eval(on, script.to_owned()));
    }
    fn show_status(&self, script: &str) {
        self.push(Call::Status(script.to_owned()));
    }
    fn start_probe(&self) {
        self.push(Call::StartProbe);
    }
    fn schedule_probe(&self, secs: u64) {
        self.push(Call::Schedule(secs));
    }
    fn save_state(&self, state: &DesktopState) {
        self.push(Call::Save(
            state.last_path().to_owned(),
            state.idp_in_window(),
        ));
    }
    fn allow_logout_once(&self) {
        self.push(Call::AllowLogoutOnce);
    }
    fn delete_access_cookies(&self) {
        self.push(Call::DeleteCookies);
    }
    fn start_hand_off(&self) {
        self.push(Call::StartHandOff);
    }
}

fn page(path: &str) -> Url {
    Url::parse(ORIGIN)
        .expect("origin")
        .join(path)
        .expect("path")
}

fn driver() -> Driver<Recorder> {
    let platform = Platform::parse(ORIGIN).expect("platform");
    Driver::new(
        Surface::new(platform, "/pages/a"),
        DesktopState::fresh(ORIGIN),
        Recorder::default(),
    )
}

fn feed(driver: &mut Driver<Recorder>, event: Event) {
    driver.handle(Msg::Event(event), NOW_MS);
}

fn taken(driver: &Driver<Recorder>) -> Vec<Call> {
    driver.hands().calls.borrow_mut().drain(..).collect()
}

fn waiting_view() -> StatusView {
    serde_json::from_value(
        serde_json::json!({"kind": "waiting", "at": 5, "count": 2, "action": "none"}),
    )
    .expect("view")
}

fn launched_live() -> Driver<Recorder> {
    let mut driver = driver();
    driver.handle(Msg::Listening, NOW_MS);
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Up));
    feed(&mut driver, Event::LiveFinished(page("/pages/a")));
    taken(&driver);
    driver
}

#[test]
fn probes_at_launch() {
    let mut driver = driver();
    feed(&mut driver, Event::Launch);
    assert_eq!(taken(&driver), vec![Call::StartProbe]);
}

#[test]
fn shows_live_once_it_drew_and_sends_it_the_status_the_copy_published() {
    let mut driver = driver();
    driver.handle(Msg::Publish(waiting_view()), NOW_MS);
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Up));
    taken(&driver);
    feed(&mut driver, Event::LiveFinished(page("/pages/a")));
    assert_eq!(
        taken(&driver),
        vec![
            Call::Show(Shown::Live),
            Call::Eval(Shown::Local, COVER_SCRIPT.to_owned()),
            Call::Status(status_script(&waiting_view())),
            Call::Schedule(60),
        ]
    );
}

#[test]
fn sends_no_status_to_the_live_page_before_the_copy_published_one() {
    let mut driver = driver();
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Up));
    taken(&driver);
    feed(&mut driver, Event::LiveFinished(page("/pages/a")));
    assert_eq!(
        taken(&driver),
        vec![
            Call::Show(Shown::Live),
            Call::Eval(Shown::Local, COVER_SCRIPT.to_owned()),
            Call::Schedule(60),
        ]
    );
}

#[test]
fn tells_a_drawn_live_page_it_is_offline_and_keeps_it_shown() {
    let mut driver = launched_live();
    feed(&mut driver, Event::Probe(Reach::Down));
    assert_eq!(
        taken(&driver),
        vec![
            Call::Status(status_script(&StatusView::offline(NOW_MS))),
            Call::Schedule(60),
        ]
    );
}

#[test]
fn sends_each_published_status_to_the_live_page_unless_it_is_offline() {
    let mut driver = launched_live();
    driver.handle(Msg::Publish(waiting_view()), NOW_MS);
    assert_eq!(
        taken(&driver),
        vec![Call::Status(status_script(&waiting_view()))]
    );
    feed(&mut driver, Event::Probe(Reach::Down));
    taken(&driver);
    driver.handle(Msg::Publish(waiting_view()), NOW_MS);
    assert_eq!(taken(&driver), Vec::new());
}

#[test]
fn opens_the_copy_page_at_the_path_while_the_copy_does_not_listen() {
    let mut driver = driver();
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Down));
    assert_eq!(
        taken(&driver),
        vec![
            Call::StartProbe,
            Call::DrawLocal("/pages/a".to_owned()),
            Call::Eval(Shown::Local, SYNC_SCRIPT.to_owned()),
        ]
    );
}

#[test]
fn shows_the_copy_once_its_page_loaded_and_watches_its_fields_for_unsaved_text() {
    let mut driver = driver();
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Down));
    taken(&driver);
    driver.handle(Msg::LocalLoaded("/pages/a".to_owned()), NOW_MS);
    assert_eq!(
        taken(&driver),
        vec![
            Call::Eval(Shown::Local, DIRTY_WATCH_SCRIPT.to_owned()),
            Call::Show(Shown::Local),
            Call::Eval(Shown::Local, UNCOVER_SCRIPT.to_owned()),
            Call::Schedule(2),
        ]
    );
}

#[test]
fn asks_a_copy_that_does_not_listen_to_sync_through_its_online_event() {
    let mut driver = driver();
    feed(&mut driver, Event::Menu(MenuAction::SyncNow));
    assert_eq!(
        taken(&driver),
        vec![Call::Eval(Shown::Local, SYNC_SCRIPT.to_owned())]
    );
}

#[test]
fn holds_one_of_each_other_message_until_the_copy_listens_then_stops_the_watch() {
    let mut driver = driver();
    feed(&mut driver, Event::Tick);
    feed(&mut driver, Event::Tick);
    assert_eq!(taken(&driver), Vec::new());
    driver.handle(Msg::Listening, NOW_MS);
    assert_eq!(
        taken(&driver),
        vec![
            Call::Eval(Shown::Local, DIRTY_UNWATCH_SCRIPT.to_owned()),
            Call::Emit(LocalEvent::Tick),
        ]
    );
    feed(&mut driver, Event::Tick);
    assert_eq!(taken(&driver), vec![Call::Emit(LocalEvent::Tick)]);
}

#[test]
fn opens_the_copy_page_again_once_a_reloaded_copy_stopped_listening() {
    let mut driver = driver();
    driver.handle(Msg::Listening, NOW_MS);
    driver.handle(Msg::LocalLoading, NOW_MS);
    taken(&driver);
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Down));
    assert_eq!(
        taken(&driver),
        vec![
            Call::StartProbe,
            Call::DrawLocal("/pages/a".to_owned()),
            Call::Eval(Shown::Local, SYNC_SCRIPT.to_owned()),
        ]
    );
}

#[test]
fn leaves_a_desktop_screen_with_the_back_menu_and_reloads_the_live_page() {
    let mut driver = launched_live();
    feed(&mut driver, Event::Reserved(ReservedPath::Settings));
    feed(
        &mut driver,
        Event::LocalReady("/desktop/settings".to_owned()),
    );
    taken(&driver);
    feed(&mut driver, Event::Menu(MenuAction::Back));
    assert_eq!(
        taken(&driver),
        vec![
            Call::Show(Shown::Live),
            Call::Eval(Shown::Local, COVER_SCRIPT.to_owned()),
            Call::Schedule(60),
            Call::Eval(Shown::Live, "location.reload()".to_owned()),
        ]
    );
}

#[test]
fn shows_the_copy_only_after_it_drew_the_page() {
    let mut driver = driver();
    driver.handle(Msg::Listening, NOW_MS);
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Down));
    assert!(taken(&driver).contains(&Call::Emit(LocalEvent::Draw("/pages/a".to_owned()))));
    feed(&mut driver, Event::LocalReady("/pages/a".to_owned()));
    assert_eq!(
        taken(&driver),
        vec![
            Call::Show(Shown::Local),
            Call::Eval(Shown::Local, UNCOVER_SCRIPT.to_owned()),
            Call::Schedule(2),
        ]
    );
}

#[test]
fn saves_the_last_path_of_each_live_navigation() {
    let mut driver = launched_live();
    feed(&mut driver, Event::LiveNavStarted(page("/wiki?q=1")));
    assert_eq!(taken(&driver), vec![Call::Save("/wiki".to_owned(), true)]);
}

#[test]
fn remembers_the_hand_off_for_this_install_and_starts_it_from_the_signing_in_screen() {
    let mut driver = launched_live();
    feed(&mut driver, Event::HandOff);
    assert_eq!(
        taken(&driver),
        vec![
            Call::Save("/".to_owned(), false),
            Call::Emit(LocalEvent::Draw(SIGNING_IN_PATH.to_owned())),
            Call::StartHandOff,
        ]
    );
}

#[test]
fn forgets_the_session_and_allows_the_logout_page_once_after_sign_out() {
    let mut driver = launched_live();
    feed(&mut driver, Event::SignOutDone);
    assert_eq!(
        taken(&driver),
        vec![
            Call::DeleteCookies,
            Call::AllowLogoutOnce,
            Call::Save("/".to_owned(), true),
            Call::Navigate(format!("{ORIGIN}/cdn-cgi/access/logout")),
            Call::Show(Shown::Live),
            Call::Eval(Shown::Local, COVER_SCRIPT.to_owned()),
        ]
    );
}

#[test]
fn moves_back_in_the_shown_page_with_a_fixed_script() {
    let mut driver = launched_live();
    feed(&mut driver, Event::Menu(MenuAction::Back));
    assert_eq!(
        taken(&driver),
        vec![Call::Eval(Shown::Live, "history.back()".to_owned())]
    );
}

#[test]
fn covers_a_copy_page_that_loads_again_behind_the_live_page() {
    let mut driver = launched_live();
    driver.handle(Msg::LocalLoading, NOW_MS);
    driver.handle(Msg::LocalLoaded("/pages/a".to_owned()), NOW_MS);
    let calls = taken(&driver);
    assert!(
        calls.contains(&Call::Eval(Shown::Local, COVER_SCRIPT.to_owned())),
        "{calls:?}"
    );
}

#[test]
fn leaves_a_copy_page_that_loads_while_shown_uncovered() {
    let mut driver = driver();
    feed(&mut driver, Event::Launch);
    feed(&mut driver, Event::Probe(Reach::Down));
    driver.handle(Msg::LocalLoaded("/pages/a".to_owned()), NOW_MS);
    taken(&driver);
    driver.handle(Msg::LocalLoading, NOW_MS);
    driver.handle(Msg::LocalLoaded("/pages/a".to_owned()), NOW_MS);
    let calls = taken(&driver);
    assert!(
        !calls.contains(&Call::Eval(Shown::Local, COVER_SCRIPT.to_owned())),
        "{calls:?}"
    );
}
