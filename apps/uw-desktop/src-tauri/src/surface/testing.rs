use url::Url;

use super::{Effect, Event, HistoryStep, LocalEvent, Shown, Surface};
use crate::origin::Platform;
use crate::probe::Reach;

pub const NOW: u64 = 1_000;
pub const LATER: u64 = NOW + 20;
pub const TEAM_PAGE: &str = "https://team.cloudflareaccess.com/cdn-cgi/access/login";

pub fn at(path: &str) -> Url {
    Url::parse("https://example.org")
        .expect("origin")
        .join(path)
        .expect("path")
}

pub fn draw(path: &str) -> Effect {
    Effect::EmitLocal(LocalEvent::Draw(path.to_owned()))
}

pub fn shows_live() -> Vec<Effect> {
    vec![
        Effect::ShowLive,
        Effect::EvalStatus { offline: false },
        Effect::ScheduleProbe(60),
    ]
}

pub fn back_to_fresh_live() -> Vec<Effect> {
    let mut effects = shows_live();
    effects.push(Effect::History(Shown::Live, HistoryStep::Reload));
    effects
}

pub fn launching(path: &str) -> Surface {
    let platform = Platform::parse("https://example.org").expect("platform");
    Surface::new(platform, path)
}

pub fn launched_live() -> Surface {
    let mut surface = launching("/pages/a");
    surface.step(Event::Launch, NOW);
    surface.step(Event::Probe(Reach::Up), NOW);
    surface.step(Event::LiveFinished(at("/pages/a")), NOW);
    assert_eq!(surface.shown(), Some(Shown::Live));
    surface
}

pub fn on_copy() -> Surface {
    let mut surface = launched_live();
    surface.step(Event::LiveNavStarted(at("/pages/b")), LATER);
    surface.step(Event::Probe(Reach::Down), LATER);
    surface.step(Event::LocalReady("/pages/b".to_owned()), LATER);
    assert_eq!(surface.shown(), Some(Shown::Local));
    surface
}
