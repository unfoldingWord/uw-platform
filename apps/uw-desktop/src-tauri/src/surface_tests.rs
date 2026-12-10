use url::Url;

use super::testing::{
    LATER, NOW, TEAM_PAGE, at, draw, launched_live, launching, on_copy, shows_live,
};
use super::{Effect, Event, LocalEvent, Shown};
use crate::probe::Reach;

#[test]
fn launch_loads_the_last_path_and_starts_a_probe_with_the_window_hidden() {
    let mut surface = launching("/pages/a?x=1");
    assert_eq!(surface.live_url(), &at("/pages/a?x=1"));
    assert_eq!(surface.step(Event::Launch, NOW), [Effect::StartProbe]);
    assert_eq!(surface.shown(), None);
}

#[test]
fn launch_falls_back_to_the_home_page_for_a_path_that_is_not_the_platform() {
    for path in ["", "pages/a", "//evil.test/x", "https://evil.test/"] {
        assert_eq!(launching(path).live_url(), &at("/"), "{path}");
    }
}

#[test]
fn launch_shows_live_when_the_page_finished_and_the_probe_is_up_in_either_order() {
    let mut first = launching("/pages/a");
    first.step(Event::Launch, NOW);
    assert_eq!(first.step(Event::LiveFinished(at("/pages/a")), NOW), []);
    assert_eq!(first.shown(), None);
    assert_eq!(first.step(Event::Probe(Reach::Up), NOW), shows_live());
    let mut second = launching("/pages/a");
    second.step(Event::Launch, NOW);
    assert_eq!(second.step(Event::Probe(Reach::Up), NOW), []);
    assert_eq!(
        second.step(Event::LiveFinished(at("/pages/a")), NOW),
        shows_live()
    );
}

#[test]
fn launch_shows_the_sign_in_page_inside_the_window() {
    let mut surface = launching("/");
    surface.step(Event::Launch, NOW);
    surface.step(Event::Probe(Reach::Up), NOW);
    let google = Url::parse("https://accounts.google.com/o/oauth2/auth").expect("url");
    assert_eq!(surface.step(Event::LiveFinished(google), NOW), shows_live());
}

#[test]
fn launch_draws_the_copy_at_the_same_path_when_the_platform_is_down() {
    let mut surface = launching("/pages/a");
    surface.step(Event::Launch, NOW);
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), NOW),
        [draw("/pages/a"), Effect::EmitLocal(LocalEvent::Sync)]
    );
    assert_eq!(surface.shown(), None);
    assert_eq!(surface.step(Event::LiveFinished(at("/pages/a")), NOW), []);
    assert_eq!(
        surface.step(Event::LocalReady("/pages/a".to_owned()), NOW),
        [Effect::ShowLocal, Effect::ScheduleProbe(2)]
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
}

#[test]
fn a_live_navigation_saves_its_path_and_probes() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::LiveNavStarted(at("/pages/b?as=text")), LATER),
        [
            Effect::SaveLastPath("/pages/b?as=text".to_owned()),
            Effect::StartProbe
        ]
    );
}

#[test]
fn probe_rate_limit_skips_the_probe_within_ten_seconds_of_the_last_up() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::LiveNavStarted(at("/pages/b")), NOW + 9),
        [Effect::SaveLastPath("/pages/b".to_owned())]
    );
}

#[test]
fn a_navigation_that_skipped_the_probe_probes_when_it_finishes_and_falls_back_when_down() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), NOW + 9);
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), NOW + 9),
        [Effect::EvalStatus { offline: false }, Effect::StartProbe]
    );
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), NOW + 9),
        [draw("/pages/b"), Effect::EmitLocal(LocalEvent::Sync)]
    );
    assert_eq!(
        surface.step(Event::LocalReady("/pages/b".to_owned()), NOW + 9),
        [Effect::ShowLocal, Effect::ScheduleProbe(2)]
    );
}

#[test]
fn a_navigation_that_skipped_the_probe_stays_live_when_the_late_probe_is_up() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), NOW + 9);
    surface.step(Event::LiveFinished(at("/pages/b")), NOW + 9);
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), NOW + 9),
        [Effect::ScheduleProbe(60)]
    );
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), NOW + 70),
        [
            Effect::EvalStatus { offline: true },
            Effect::ScheduleProbe(60)
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
}

#[test]
fn ignores_a_navigation_off_the_platform() {
    let mut surface = launched_live();
    let team = Url::parse(TEAM_PAGE).expect("url");
    assert_eq!(surface.step(Event::LiveNavStarted(team), LATER), []);
}

#[test]
fn a_failed_navigation_draws_the_copy_and_shows_it_only_after_local_ready() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), LATER);
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), LATER),
        [draw("/pages/b"), Effect::EmitLocal(LocalEvent::Sync)]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(
        surface.step(Event::LocalReady("/pages/c".to_owned()), LATER),
        []
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(
        surface.step(Event::LocalReady("/pages/b".to_owned()), LATER),
        [Effect::ShowLocal, Effect::ScheduleProbe(2)]
    );
    assert_eq!(surface.local_path(), "/pages/b");
}

#[test]
fn a_navigation_that_finished_before_its_probe_failed_still_falls_back() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), LATER);
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), LATER),
        [Effect::EvalStatus { offline: false }]
    );
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), LATER),
        [draw("/pages/b"), Effect::EmitLocal(LocalEvent::Sync)]
    );
}

#[test]
fn a_navigation_whose_probe_is_up_stays_live() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), LATER);
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER),
        [Effect::ScheduleProbe(60)]
    );
    surface.step(Event::LiveFinished(at("/pages/b")), LATER);
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), LATER + 60),
        [
            Effect::EvalStatus { offline: true },
            Effect::ScheduleProbe(60)
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
}

#[test]
fn probe_down_while_idle_does_not_swap_a_drawn_live_page() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), LATER),
        [
            Effect::EvalStatus { offline: true },
            Effect::ScheduleProbe(60)
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
    assert_eq!(surface.reach(), Reach::Down);
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 60),
        [
            Effect::EvalStatus { offline: false },
            Effect::ScheduleProbe(60)
        ]
    );
}

#[test]
fn host_offline_while_idle_only_marks_the_live_page() {
    let mut surface = launched_live();
    assert_eq!(
        surface.step(Event::HostOffline, LATER),
        [Effect::EvalStatus { offline: true }]
    );
    assert_eq!(surface.shown(), Some(Shown::Live));
}

#[test]
fn a_fallback_asks_the_copy_to_sync_so_its_line_says_offline() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/wiki")), LATER);
    let effects = surface.step(Event::Probe(Reach::Down), LATER);
    assert_eq!(effects.first(), Some(&draw("/wiki")));
    assert!(effects.contains(&Effect::EmitLocal(LocalEvent::Sync)));
    let mut launch = launching("/wiki");
    launch.step(Event::Launch, NOW);
    let effects = launch.step(Event::Probe(Reach::Down), NOW);
    assert!(effects.contains(&Effect::EmitLocal(LocalEvent::Sync)));
}

#[test]
fn host_offline_during_a_navigation_falls_back_to_the_copy() {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), LATER);
    assert_eq!(
        surface.step(Event::HostOffline, LATER),
        [draw("/pages/b"), Effect::EmitLocal(LocalEvent::Sync)]
    );
}

#[test]
fn the_copy_probes_on_a_backoff_that_stops_growing_at_thirty_seconds() {
    let mut surface = on_copy();
    let mut waits = Vec::new();
    for _ in 0..6 {
        waits.extend(surface.step(Event::Probe(Reach::Down), LATER));
    }
    let expected: Vec<Effect> = [4, 8, 16, 30, 30, 30]
        .into_iter()
        .map(Effect::ScheduleProbe)
        .collect();
    assert_eq!(waits, expected);
}

#[test]
fn return_preloads_the_live_page_and_shows_it_once_it_finished() {
    let mut surface = on_copy();
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 2),
        [
            Effect::EmitLocal(LocalEvent::Reachable),
            Effect::EmitLocal(LocalEvent::Sync),
            Effect::NavigateLive(at("/pages/b")),
            Effect::ScheduleProbe(60),
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
    assert_eq!(
        surface.step(Event::LiveNavStarted(at("/pages/b")), LATER + 2),
        [Effect::SaveLastPath("/pages/b".to_owned())]
    );
    let team = Url::parse(TEAM_PAGE).expect("url");
    assert_eq!(surface.step(Event::LiveFinished(team), LATER + 2), []);
    assert_eq!(surface.shown(), Some(Shown::Local));
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), LATER + 3),
        shows_live()
    );
}

#[test]
fn return_follows_the_copy_to_the_page_the_person_moved_to() {
    let mut surface = on_copy();
    assert_eq!(
        surface.step(Event::LocalReady("/wiki".to_owned()), LATER),
        []
    );
    let effects = surface.step(Event::Probe(Reach::Up), LATER + 2);
    assert!(effects.contains(&Effect::NavigateLive(at("/wiki"))));
}

#[test]
fn a_dirty_copy_does_not_auto_return_until_it_is_clean() {
    let mut surface = on_copy();
    assert_eq!(surface.step(Event::Dirty(true), LATER), []);
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 2),
        [
            Effect::EmitLocal(LocalEvent::Reachable),
            Effect::EmitLocal(LocalEvent::Sync),
            Effect::ScheduleProbe(60),
        ]
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
    assert_eq!(
        surface.step(Event::Probe(Reach::Up), LATER + 62),
        [Effect::ScheduleProbe(60)]
    );
    assert_eq!(
        surface.step(Event::Dirty(false), LATER + 70),
        [Effect::NavigateLive(at("/pages/b"))]
    );
}

#[test]
fn a_copy_dirtied_while_the_live_page_loads_is_not_swapped_away() {
    let mut surface = on_copy();
    let effects = surface.step(Event::Probe(Reach::Up), LATER + 2);
    assert!(effects.contains(&Effect::NavigateLive(at("/pages/b"))));
    assert_eq!(surface.step(Event::Dirty(true), LATER + 3), []);
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), LATER + 4),
        []
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
    assert_eq!(
        surface.step(Event::Dirty(false), LATER + 5),
        [Effect::NavigateLive(at("/pages/b"))]
    );
    assert_eq!(
        surface.step(Event::LiveFinished(at("/pages/b")), LATER + 6),
        shows_live()
    );
}

#[test]
fn going_clean_while_still_offline_does_not_navigate() {
    let mut surface = on_copy();
    surface.step(Event::Dirty(true), LATER);
    assert_eq!(surface.step(Event::Dirty(false), LATER), []);
}

#[test]
fn opening_the_live_page_from_the_copy_waits_for_both_the_page_and_the_probe() {
    let mut surface = on_copy();
    assert_eq!(
        surface.step(Event::OpenLive(at("/pages/c")), LATER),
        [Effect::StartProbe, Effect::NavigateLive(at("/pages/c"))]
    );
    assert_eq!(surface.step(Event::LiveFinished(at("/pages/c")), LATER), []);
    assert_eq!(surface.shown(), Some(Shown::Local));
    let mut expected = vec![
        Effect::EmitLocal(LocalEvent::Reachable),
        Effect::EmitLocal(LocalEvent::Sync),
    ];
    expected.extend(shows_live());
    assert_eq!(surface.step(Event::Probe(Reach::Up), LATER), expected);
}

#[test]
fn opening_the_live_page_is_dropped_when_the_probe_is_down() {
    let mut surface = on_copy();
    surface.step(Event::OpenLive(at("/pages/c")), LATER);
    assert_eq!(
        surface.step(Event::Probe(Reach::Down), LATER),
        [Effect::ScheduleProbe(4)]
    );
    assert_eq!(surface.step(Event::LiveFinished(at("/pages/c")), LATER), []);
    assert_eq!(surface.shown(), Some(Shown::Local));
}

#[test]
fn try_now_probes_at_once_even_within_the_rate_limit() {
    let mut surface = launched_live();
    assert_eq!(surface.step(Event::ProbeNow, NOW + 1), [Effect::StartProbe]);
}

#[test]
fn the_tick_reaches_the_sync_host() {
    let mut surface = on_copy();
    assert_eq!(
        surface.step(Event::Tick, LATER),
        [Effect::EmitLocal(LocalEvent::Tick)]
    );
}

#[test]
fn no_loop_the_copy_only_leaves_on_a_probe_up_or_a_click() {
    let mut surface = on_copy();
    let mut effects = Vec::new();
    for second in 0..20 {
        effects.extend(surface.step(Event::Probe(Reach::Down), LATER + second));
        effects.extend(surface.step(Event::LocalReady("/wiki".to_owned()), LATER + second));
        effects.extend(surface.step(Event::Tick, LATER + second));
        effects.extend(surface.step(Event::HostOffline, LATER + second));
        effects.extend(surface.step(Event::Back, LATER + second));
    }
    assert!(
        !effects
            .iter()
            .any(|effect| matches!(effect, Effect::ShowLive | Effect::NavigateLive(_))),
        "{effects:?}"
    );
    assert_eq!(surface.shown(), Some(Shown::Local));
}
