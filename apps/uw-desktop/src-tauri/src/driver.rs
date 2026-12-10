use url::Url;

use crate::copy_scripts::{
    COVER_SCRIPT, DIRTY_UNWATCH_SCRIPT, DIRTY_WATCH_SCRIPT, SYNC_SCRIPT, UNCOVER_SCRIPT,
};
use crate::desktop_state::DesktopState;
use crate::menu::MenuAction;
use crate::probe::Reach;
use crate::status::{StatusView, history_script, status_script};
use crate::surface::{Effect, Event, LocalEvent, Shown, Surface};

pub trait Hands {
    fn show(&self, shown: Shown);
    fn navigate_live(&self, url: &Url);
    fn emit_local(&self, event: &LocalEvent);
    fn draw_local(&self, path: &str);
    fn eval(&self, on: Shown, script: &str);
    fn show_status(&self, script: &str);
    fn start_probe(&self);
    fn schedule_probe(&self, secs: u64);
    fn save_state(&self, state: &DesktopState);
    fn allow_logout_once(&self);
    fn delete_access_cookies(&self);
    fn start_hand_off(&self);
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Msg {
    Event(Event),
    Publish(StatusView),
    Listening,
    LocalLoading,
    LocalLoaded(String),
}

pub struct Driver<H: Hands> {
    surface: Surface,
    state: DesktopState,
    status: Option<StatusView>,
    listening: bool,
    covered: bool,
    held: Vec<LocalEvent>,
    hands: H,
}

impl<H: Hands> Driver<H> {
    pub fn new(surface: Surface, state: DesktopState, hands: H) -> Self {
        Self {
            surface,
            state,
            status: None,
            listening: false,
            covered: false,
            held: Vec::new(),
            hands,
        }
    }

    #[cfg(test)]
    pub fn hands(&self) -> &H {
        &self.hands
    }

    pub fn handle(&mut self, msg: Msg, now_ms: u64) {
        match msg {
            Msg::Event(Event::Menu(MenuAction::Back)) => self.menu_back(now_ms),
            Msg::Event(event) => self.step(event, now_ms),
            Msg::Publish(view) => self.publish(view),
            Msg::Listening => self.listen(),
            Msg::LocalLoading => self.listening = false,
            Msg::LocalLoaded(path) => self.local_loaded(path, now_ms),
        }
    }

    fn step(&mut self, event: Event, now_ms: u64) {
        let effects = self.surface.step(event, now_ms / 1_000);
        self.run_all(effects, now_ms);
    }

    fn run_all(&mut self, effects: Vec<Effect>, now_ms: u64) {
        for effect in effects {
            self.run(effect, now_ms);
        }
    }

    fn menu_back(&mut self, now_ms: u64) {
        let left_screen = self.surface.step(Event::Back, now_ms / 1_000);
        if left_screen.is_empty() {
            self.step(Event::Menu(MenuAction::Back), now_ms);
        } else {
            self.run_all(left_screen, now_ms);
        }
    }

    fn local_loaded(&mut self, path: String, now_ms: u64) {
        if !self.listening {
            self.hands.eval(Shown::Local, DIRTY_WATCH_SCRIPT);
        }
        if self.covered {
            self.hands.eval(Shown::Local, COVER_SCRIPT);
        }
        self.step(Event::LocalReady(path), now_ms);
    }

    fn publish(&mut self, view: StatusView) {
        if self.surface.reach() != Reach::Down {
            self.hands.show_status(&status_script(&view));
        }
        self.status = Some(view);
    }

    fn listen(&mut self) {
        self.listening = true;
        self.hands.eval(Shown::Local, DIRTY_UNWATCH_SCRIPT);
        for event in std::mem::take(&mut self.held) {
            self.hands.emit_local(&event);
        }
    }

    fn emit(&mut self, event: LocalEvent) {
        if self.listening {
            self.hands.emit_local(&event);
            return;
        }
        match event {
            LocalEvent::Draw(path) => self.hands.draw_local(&path),
            LocalEvent::Sync => self.hands.eval(Shown::Local, SYNC_SCRIPT),
            other if self.held.contains(&other) => {}
            other => self.held.push(other),
        }
    }

    fn eval_status(&self, offline: bool, now_ms: u64) {
        let view = if offline {
            Some(StatusView::offline(now_ms))
        } else {
            self.status.clone()
        };
        if let Some(view) = view {
            self.hands.show_status(&status_script(&view));
        }
    }

    fn show(&mut self, shown: Shown) {
        self.hands.show(shown);
        self.covered = shown == Shown::Live;
        let script = if self.covered {
            COVER_SCRIPT
        } else {
            UNCOVER_SCRIPT
        };
        self.hands.eval(Shown::Local, script);
    }

    fn save_path(&mut self, path: &str) {
        self.state.set_last_path(path);
        self.hands.save_state(&self.state);
    }

    fn remember_hand_off(&mut self) {
        self.state.hand_off_sign_in();
        self.hands.save_state(&self.state);
    }

    fn run(&mut self, effect: Effect, now_ms: u64) {
        match effect {
            Effect::ShowLive => self.show(Shown::Live),
            Effect::ShowLocal => self.show(Shown::Local),
            Effect::NavigateLive(url) => self.hands.navigate_live(&url),
            Effect::EmitLocal(event) => self.emit(event),
            Effect::EvalStatus { offline } => self.eval_status(offline, now_ms),
            Effect::StartProbe => self.hands.start_probe(),
            Effect::ScheduleProbe(secs) => self.hands.schedule_probe(secs),
            Effect::SaveLastPath(path) => self.save_path(&path),
            Effect::SetAllowLogoutOnce => self.hands.allow_logout_once(),
            Effect::DeleteAccessCookies => self.hands.delete_access_cookies(),
            Effect::History(on, step) => self.hands.eval(on, history_script(step)),
            Effect::RememberHandOff => self.remember_hand_off(),
            Effect::StartHandOff => self.hands.start_hand_off(),
        }
    }
}

#[cfg(test)]
#[path = "driver_tests.rs"]
mod tests;
