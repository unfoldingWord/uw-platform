use url::Url;

use super::{BackTo, Effect, HistoryStep, LocalEvent, SIGNING_IN_PATH, Shown, Surface, Why};
use crate::menu::MenuAction;
use crate::nav::ReservedPath;
use crate::probe::Reach;

const NEW_PAGE_PATH: &str = "/wiki/new";
const LOGOUT_PATH: &str = "/cdn-cgi/access/logout";

impl Surface {
    fn remember_back(&mut self) {
        match (self.shown, self.why) {
            (Some(Shown::Local), Why::Screen) => {}
            (Some(Shown::Local), Why::Copy) => {
                self.back = Some(BackTo::Copy(self.local_path.clone()));
            }
            _ => self.back = Some(BackTo::Live),
        }
    }

    fn open_screen(&mut self, path: &str) -> Vec<Effect> {
        self.remember_back();
        self.draw(path.to_owned(), Why::Screen)
    }

    pub(super) fn reserved(&mut self, path: ReservedPath) -> Vec<Effect> {
        if path == ReservedPath::Sync {
            return vec![Effect::EmitLocal(LocalEvent::Sync)];
        }
        self.open_screen(path.local_path())
    }

    pub(super) fn open_local(&mut self, path: String) -> Vec<Effect> {
        self.open_screen(&path)
    }

    pub(super) fn back(&mut self) -> Vec<Effect> {
        let on_screen = self.shown == Some(Shown::Local) && self.why == Why::Screen;
        if !on_screen || self.handing_off {
            return Vec::new();
        }
        match self.back.take() {
            Some(BackTo::Copy(path)) => self.draw(path, Why::Copy),
            Some(BackTo::Live) | None => self.back_to_live(),
        }
    }

    fn back_to_live(&mut self) -> Vec<Effect> {
        let mut effects = self.show_live();
        effects.push(Effect::History(Shown::Live, HistoryStep::Reload));
        effects
    }

    pub(super) fn menu(&mut self, action: MenuAction) -> Vec<Effect> {
        match action {
            MenuAction::Settings => self.reserved(ReservedPath::Settings),
            MenuAction::NewPage => self.open_path(NEW_PAGE_PATH),
            MenuAction::SyncNow => vec![Effect::EmitLocal(LocalEvent::Sync)],
            MenuAction::Reload => self.reload(),
            MenuAction::Back => self.history(HistoryStep::Back),
            MenuAction::Forward => self.history(HistoryStep::Forward),
        }
    }

    fn history(&self, step: HistoryStep) -> Vec<Effect> {
        self.shown
            .map(|shown| vec![Effect::History(shown, step)])
            .unwrap_or_default()
    }

    fn reload(&mut self) -> Vec<Effect> {
        let mut effects = vec![Effect::StartProbe];
        match self.shown {
            Some(Shown::Live) => effects.push(Effect::History(Shown::Live, HistoryStep::Reload)),
            Some(Shown::Local) => effects.extend(self.draw(self.local_path.clone(), self.why)),
            None => {}
        }
        effects
    }

    fn open_path(&mut self, path: &str) -> Vec<Effect> {
        let Ok(url) = self.platform.join(path) else {
            return Vec::new();
        };
        if self.shown == Some(Shown::Live) {
            vec![Effect::NavigateLive(url)]
        } else if self.reach == Reach::Up {
            self.reveal(url, false)
        } else {
            self.draw(path.to_owned(), Why::Copy)
        }
    }

    pub(super) fn open_live(&mut self, url: Url) -> Vec<Effect> {
        if !self.platform.owns(&url) {
            return Vec::new();
        }
        let mut effects = vec![Effect::StartProbe];
        effects.extend(self.reveal(url, true));
        effects
    }

    pub(super) fn signed_out(&mut self) -> Vec<Effect> {
        let home = self.platform.base().clone();
        let logout = self.platform.join(LOGOUT_PATH).unwrap_or(home.clone());
        self.live_url = home;
        self.local_path = "/".to_owned();
        self.shown = Some(Shown::Live);
        self.pending = None;
        self.back = None;
        self.handing_off = false;
        self.handed_off = false;
        vec![
            Effect::DeleteAccessCookies,
            Effect::SetAllowLogoutOnce,
            Effect::SaveLastPath("/".to_owned()),
            Effect::NavigateLive(logout),
            Effect::ShowLive,
        ]
    }

    pub(super) fn hand_off(&mut self) -> Vec<Effect> {
        if self.handing_off {
            return Vec::new();
        }
        if self.handed_off {
            self.handed_off = false;
            self.pending = None;
            return vec![Effect::EmitLocal(LocalEvent::SignInFailed)];
        }
        self.handing_off = true;
        let mut effects = vec![Effect::RememberHandOff];
        effects.extend(self.open_screen(SIGNING_IN_PATH));
        effects.push(Effect::StartHandOff);
        effects
    }

    pub(super) fn hand_off_done(&mut self, ok: bool) -> Vec<Effect> {
        if !self.handing_off {
            return Vec::new();
        }
        self.handing_off = false;
        if !ok {
            return vec![Effect::EmitLocal(LocalEvent::SignInFailed)];
        }
        self.handed_off = true;
        let target = self.live_url.clone();
        self.reveal(target, true)
    }
}

#[cfg(test)]
#[path = "screens_tests.rs"]
mod tests;
