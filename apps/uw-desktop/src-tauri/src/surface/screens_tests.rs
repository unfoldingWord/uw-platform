use super::super::testing::{
    LATER, NOW, at, back_to_fresh_live, draw, launched_live, on_copy, shows_live,
};
use crate::menu::MenuAction;
use crate::nav::ReservedPath;
use crate::probe::Reach;
use crate::surface::{Effect, Event, HistoryStep, LocalEvent, Shown};

#[test]
fn settings_draws_locally_never_returns_by_itself_and_back_reloads_the_live_page_it_covered() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::Reserved(ReservedPath::Settings), LATER),
        [draw("/desktop/settings")]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(
        surface.step(Event::LocalReady("/desktop/settings".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(60)]
    );
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 60),
        [Effect::ScheduleProbe(60)]
    );
    assert_eq!(surface.step(Event::Back, LATER + 61), back_to_fresh_live());
    assert_eq!(surface.live_url(), &at("/pages/a"));
}

#[test]
fn review_draws_the_reconnect_screen_locally() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::Reserved(ReservedPath::Review), LATER),
        [draw("/offline/reconnect")]
    );
}

#[test]
fn back_from_reconnect_review_reloads_the_live_page_so_a_saved_version_shows() {
    let mut surface = launched_live();
    surface.step(Event::Reserved(ReservedPath::Review), LATER);
    surface.step(Event::LocalReady("/offline/reconnect".to_owned()), LATER);
    assert_eq!(surface.step(Event::Back, LATER), back_to_fresh_live());
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(surface.live_url(), &at("/pages/a"));
}

#[test]
fn the_sync_path_only_asks_the_sync_host_to_sync() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::Reserved(ReservedPath::Sync), LATER),
        [Effect::EmitLocal(LocalEvent::Sync)]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
}

#[test]
fn sign_out_draws_the_confirm_screen_and_keep_working_goes_back() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::Reserved(ReservedPath::SignOut), LATER),
        [draw("/desktop/sign-out")]
    );
    surface.step(Event::LocalReady("/desktop/sign-out".to_owned()), LATER);
    assert_eq!(surface.shown(), Some(Shown::Local));
    assert_eq!(surface.step(Event::Back, LATER), back_to_fresh_live());
}

#[test]
fn sign_out_done_forgets_the_session_and_shows_the_access_logout() {
    let mut surface = launched_live();
    surface.step(Event::Reserved(ReservedPath::SignOut), LATER);
    surface.step(Event::LocalReady("/desktop/sign-out".to_owned()), LATER);
    assert_eq!(
        surface.step(Event::SignOutDone, LATER),
        [
            Effect::DeleteAccessCookies,
            Effect::SetAllowLogoutOnce,
            Effect::SaveLastPath("/".to_owned()),
            Effect::NavigateLive(at("/cdn-cgi/access/logout")),
            Effect::ShowLive,
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
}

#[test]
fn settings_opened_from_the_copy_goes_back_to_the_copy() {
    let mut surface = on_copy();
    assert_eq!(
        surface.step(Event::Menu(MenuAction::Settings), LATER),
        [draw("/desktop/settings")]
    );
    assert_eq!(
        surface.step(Event::LocalReady("/desktop/settings".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(60)]
    );
    assert_eq!(surface.step(Event::Back, LATER), [draw("/pages/b")]);
    assert_eq!(
        surface.step(Event::LocalReady("/pages/b".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(2)]
    );
}

#[test]
fn the_menu_opens_a_new_page_live_or_in_the_copy() {
    let mut live = launched_live();
    assert_eq!(
        live.step(Event::Menu(MenuAction::NewPage), LATER),
        [Effect::NavigateLive(at("/wiki/new"))]
    );
    let mut copy = on_copy();
    assert_eq!(
        copy.step(Event::Menu(MenuAction::NewPage), LATER),
        [draw("/wiki/new")]
    );
    assert_eq!(
        copy.step(Event::LocalReady("/wiki/new".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(2)]
    );
}

#[test]
fn the_menu_syncs_reloads_and_moves_through_history_on_the_shown_surface() {
    let mut live = launched_live();
    assert_eq!(
        live.step(Event::Menu(MenuAction::SyncNow), LATER),
        [Effect::EmitLocal(LocalEvent::Sync)]
    );
    assert_eq!(
        live.step(Event::Menu(MenuAction::Reload), LATER),
        [
            Effect::StartProbe,
            Effect::History(Shown::Live, HistoryStep::Reload)
        ]
    );
    assert_eq!(
        live.step(Event::Menu(MenuAction::Back), LATER),
        [Effect::History(Shown::Live, HistoryStep::Back)]
    );
    let mut copy = on_copy();
    assert_eq!(
        copy.step(Event::Menu(MenuAction::Reload), LATER),
        [Effect::StartProbe, draw("/pages/b")]
    );
    assert_eq!(
        copy.step(Event::Menu(MenuAction::Forward), LATER),
        [Effect::History(Shown::Local, HistoryStep::Forward)]
    );
}

#[test]
fn the_hand_off_draws_signing_in_runs_once_and_returns_to_the_page_asked_for() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), NOW + 1);
    assert_eq!(
        surface.step(Event::HandOff, NOW + 2),
        [
            Effect::RememberHandOff,
            draw("/desktop/signing-in"),
            Effect::StartHandOff,
        ]
    );
    assert_eq!(surface.step(Event::HandOff, NOW + 2), []);
    assert_eq!(
        surface.step(Event::LocalReady("/desktop/signing-in".to_owned()), NOW + 2),
        [Effect::ShowLocal, Effect::ScheduleProbe(60)]
    );
    assert_eq!(
        surface.step(Event::HandOffDone(true), NOW + 30),
        [Effect::NavigateLive(at("/pages/b"))]
    );
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), NOW + 31),
        shows_live()
    );
}

#[test]
fn a_failed_hand_off_stays_on_the_signing_in_screen_and_says_so() {
    let mut surface = launched_live();
    surface.step(Event::HandOff, LATER);
    surface.step(Event::LocalReady("/desktop/signing-in".to_owned()), LATER);
    assert_eq!(
        surface.step(Event::HandOffDone(false), LATER),
        [Effect::EmitLocal(LocalEvent::SignInFailed)]
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
}

#[test]
fn no_hand_off_loop_when_the_platform_refuses_the_handed_over_session() {
    let mut surface = launched_live();
    surface.step(Event::HandOff, LATER);
    surface.step(Event::LocalReady("/desktop/signing-in".to_owned()), LATER);
    surface.step(Event::HandOffDone(true), LATER);
    assert_eq!(
        surface.step(Event::HandOff, LATER + 1),
        [Effect::EmitLocal(LocalEvent::SignInFailed)]
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
}

#[test]
fn an_offline_path_from_a_live_link_draws_locally_and_never_returns_by_itself() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::OpenLocal("/offline/outbox".to_owned()), LATER),
        [draw("/offline/outbox")]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(
        surface.step(Event::LocalReady("/offline/outbox".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(60)]
    );
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 60),
        [Effect::ScheduleProbe(60)]
    );
    assert_eq!(surface.step(Event::Back, LATER + 61), back_to_fresh_live());
}

#[test]
fn back_reaches_the_live_page_after_the_copy_moved_to_sign_out_and_back() {
    let mut surface = launched_live();
    surface.step(Event::Reserved(ReservedPath::Review), LATER);
    surface.step(Event::LocalReady("/offline/reconnect".to_owned()), LATER);
    surface.step(Event::LocalReady("/desktop/sign-out".to_owned()), LATER);
    surface.step(Event::LocalReady("/offline/reconnect".to_owned()), LATER);
    assert_eq!(surface.step(Event::Back, LATER), back_to_fresh_live());
}
