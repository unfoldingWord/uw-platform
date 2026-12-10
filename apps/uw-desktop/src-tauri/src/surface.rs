use url::Url;

use crate::nav::path_of;
use crate::origin::Platform;
use crate::probe::Reach;

mod screens;
mod signals;

pub use signals::{Effect, Event, HistoryStep, LocalEvent, Shown};

pub const SIGNING_IN_PATH: &str = "/desktop/signing-in";
const BACKOFF: [u64; 5] = [2, 4, 8, 16, 30];
const HEARTBEAT: u64 = 60;
const RATE_LIMIT: u64 = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Why {
    Copy,
    Screen,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum BackTo {
    Live,
    Copy(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Pending {
    Launch { finished: bool },
    Nav { probing: bool },
    Draw { path: String, why: Why },
    Reveal { any: bool, finished: bool },
}

pub struct Surface {
    platform: Platform,
    shown: Option<Shown>,
    why: Why,
    live_url: Url,
    local_path: String,
    back: Option<BackTo>,
    reach: Reach,
    dirty: bool,
    pending: Option<Pending>,
    backoff_step: usize,
    last_up_at: Option<u64>,
    handing_off: bool,
    handed_off: bool,
}

impl Surface {
    pub fn new(platform: Platform, last_path: &str) -> Self {
        let live_url = platform
            .join(last_path)
            .unwrap_or_else(|_| platform.base().clone());
        Self {
            local_path: path_of(&live_url),
            live_url,
            platform,
            shown: None,
            why: Why::Copy,
            back: None,
            reach: Reach::Unknown,
            dirty: false,
            pending: Some(Pending::Launch { finished: false }),
            backoff_step: 0,
            last_up_at: None,
            handing_off: false,
            handed_off: false,
        }
    }

    pub fn shown(&self) -> Option<Shown> {
        self.shown
    }

    pub fn live_url(&self) -> &Url {
        &self.live_url
    }

    pub fn local_path(&self) -> &str {
        &self.local_path
    }

    pub fn reach(&self) -> Reach {
        self.reach
    }

    pub fn step(&mut self, event: Event, now: u64) -> Vec<Effect> {
        match event {
            Event::Launch | Event::ProbeNow => vec![Effect::StartProbe],
            Event::LiveNavStarted(url) => self.live_nav(url, now),
            Event::LiveFinished(url) => self.live_finished(&url),
            Event::LocalReady(path) => self.local_ready(path),
            Event::Probe(reach) => self.probed(reach, now),
            Event::HostOffline => self.host_offline(),
            Event::Dirty(dirty) => self.dirtied(dirty),
            Event::Reserved(path) => self.reserved(path),
            Event::Menu(action) => self.menu(action),
            Event::Back => self.back(),
            Event::SignOutDone => self.signed_out(),
            Event::Tick => vec![Effect::EmitLocal(LocalEvent::Tick)],
            Event::OpenLive(url) => self.open_live(url),
            Event::OpenLocal(path) => self.open_local(path),
            Event::HandOff => self.hand_off(),
            Event::HandOffDone(ok) => self.hand_off_done(ok),
        }
    }

    fn on_copy(&self) -> bool {
        self.shown == Some(Shown::Local) && self.why == Why::Copy
    }

    fn live_idle(&self) -> bool {
        self.shown == Some(Shown::Live) && self.pending.is_none()
    }

    fn recently_up(&self, now: u64) -> bool {
        self.reach == Reach::Up
            && self
                .last_up_at
                .is_some_and(|at| now.saturating_sub(at) < RATE_LIMIT)
    }

    fn next_probe(&mut self) -> u64 {
        if !self.on_copy() || self.reach == Reach::Up {
            return HEARTBEAT;
        }
        let wait = BACKOFF[self.backoff_step.min(BACKOFF.len() - 1)];
        self.backoff_step = self.backoff_step.saturating_add(1);
        wait
    }

    fn live_status(&self) -> Vec<Effect> {
        vec![Effect::EvalStatus {
            offline: self.reach == Reach::Down,
        }]
    }

    fn show_live(&mut self) -> Vec<Effect> {
        self.shown = Some(Shown::Live);
        self.pending = None;
        self.back = None;
        let mut effects = vec![Effect::ShowLive];
        effects.extend(self.live_status());
        effects.push(Effect::ScheduleProbe(HEARTBEAT));
        effects
    }

    fn show_local(&mut self, path: String, why: Why) -> Vec<Effect> {
        self.shown = Some(Shown::Local);
        self.why = why;
        self.local_path = path;
        self.backoff_step = 0;
        vec![Effect::ShowLocal, Effect::ScheduleProbe(self.next_probe())]
    }

    fn draw(&mut self, path: String, why: Why) -> Vec<Effect> {
        self.pending = Some(Pending::Draw {
            path: path.clone(),
            why,
        });
        vec![Effect::EmitLocal(LocalEvent::Draw(path))]
    }

    fn reveal(&mut self, url: Url, any: bool) -> Vec<Effect> {
        self.pending = Some(Pending::Reveal {
            any,
            finished: false,
        });
        vec![Effect::NavigateLive(url)]
    }

    fn fall_back(&mut self) -> Vec<Effect> {
        let mut effects = self.draw(path_of(&self.live_url), Why::Copy);
        effects.push(Effect::EmitLocal(LocalEvent::Sync));
        effects
    }

    fn live_nav(&mut self, url: Url, now: u64) -> Vec<Effect> {
        if !self.platform.owns(&url) {
            return Vec::new();
        }
        let mut effects = vec![Effect::SaveLastPath(path_of(&url))];
        self.live_url = url;
        let navigating = matches!(self.pending, None | Some(Pending::Nav { .. }));
        if self.shown == Some(Shown::Live) && navigating {
            let probing = !self.recently_up(now);
            self.pending = Some(Pending::Nav { probing });
            if probing {
                effects.push(Effect::StartProbe);
            }
        }
        effects
    }

    fn finish_reveal(&mut self, waiting: Pending) -> Vec<Effect> {
        if self.reach == Reach::Up {
            self.show_live()
        } else {
            self.pending = Some(waiting);
            Vec::new()
        }
    }

    fn live_finished(&mut self, url: &Url) -> Vec<Effect> {
        let platform_page = self.platform.owns(url);
        if platform_page {
            self.handed_off = false;
        }
        match self.pending.take() {
            Some(Pending::Launch { .. }) => self.finish_reveal(Pending::Launch { finished: true }),
            Some(Pending::Reveal { any, .. }) if any || platform_page => {
                self.finish_reveal(Pending::Reveal {
                    any,
                    finished: true,
                })
            }
            Some(Pending::Nav { probing }) => {
                self.pending = Some(Pending::Nav { probing: true });
                let mut effects = self.live_status();
                if !probing {
                    effects.push(Effect::StartProbe);
                }
                effects
            }
            None if self.shown == Some(Shown::Live) => self.live_status(),
            other => {
                self.pending = other;
                Vec::new()
            }
        }
    }

    fn local_ready(&mut self, path: String) -> Vec<Effect> {
        match self.pending.take() {
            Some(Pending::Draw { path: wanted, why }) if wanted == path => {
                self.show_local(path, why)
            }
            other => {
                self.pending = other;
                if self.shown == Some(Shown::Local) && self.pending.is_none() {
                    self.local_path = path;
                }
                Vec::new()
            }
        }
    }

    fn probed(&mut self, reach: Reach, now: u64) -> Vec<Effect> {
        let before = self.reach;
        self.reach = reach;
        let mut effects = if reach == Reach::Up {
            self.last_up_at = Some(now);
            self.backoff_step = 0;
            self.came_up(before)
        } else {
            self.went_down()
        };
        let drawing = matches!(self.pending, Some(Pending::Draw { .. }));
        let scheduled = effects
            .iter()
            .any(|effect| matches!(effect, Effect::ScheduleProbe(_)));
        if self.shown.is_some() && !drawing && !scheduled {
            effects.push(Effect::ScheduleProbe(self.next_probe()));
        }
        effects
    }

    fn went_down(&mut self) -> Vec<Effect> {
        match self.pending.take() {
            Some(Pending::Launch { .. } | Pending::Nav { .. }) => self.fall_back(),
            Some(Pending::Reveal { .. }) => Vec::new(),
            other => {
                self.pending = other;
                if self.live_idle() {
                    vec![Effect::EvalStatus { offline: true }]
                } else {
                    Vec::new()
                }
            }
        }
    }

    fn came_up(&mut self, before: Reach) -> Vec<Effect> {
        let mut effects = Vec::new();
        if self.on_copy() && before != Reach::Up {
            effects.push(Effect::EmitLocal(LocalEvent::Reachable));
            effects.push(Effect::EmitLocal(LocalEvent::Sync));
        }
        match self.pending.take() {
            Some(Pending::Launch { finished: true } | Pending::Reveal { finished: true, .. }) => {
                effects.extend(self.show_live());
            }
            Some(Pending::Nav { .. }) => {}
            other => {
                self.pending = other;
                effects.extend(self.after_up(before));
            }
        }
        effects
    }

    fn after_up(&mut self, before: Reach) -> Vec<Effect> {
        if self.on_copy() {
            self.try_return()
        } else if self.live_idle() && before == Reach::Down {
            vec![Effect::EvalStatus { offline: false }]
        } else {
            Vec::new()
        }
    }

    fn try_return(&mut self) -> Vec<Effect> {
        if self.dirty || self.pending.is_some() {
            return Vec::new();
        }
        match self.platform.join(&self.local_path) {
            Ok(url) => self.reveal(url, false),
            Err(_) => Vec::new(),
        }
    }

    fn host_offline(&mut self) -> Vec<Effect> {
        if matches!(self.pending, Some(Pending::Nav { .. })) {
            self.reach = Reach::Down;
            return self.fall_back();
        }
        if !self.live_idle() {
            return Vec::new();
        }
        self.reach = Reach::Down;
        vec![Effect::EvalStatus { offline: true }]
    }

    fn dirtied(&mut self, dirty: bool) -> Vec<Effect> {
        self.dirty = dirty;
        let returning = matches!(self.pending, Some(Pending::Reveal { any: false, .. }));
        if dirty && returning {
            self.pending = None;
        }
        if !dirty && self.on_copy() && self.reach == Reach::Up {
            self.try_return()
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod testing;

#[cfg(test)]
#[path = "surface_tests.rs"]
mod tests;
