use url::Url;

use crate::menu::MenuAction;
use crate::nav::ReservedPath;
use crate::probe::Reach;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shown {
    Live,
    Local,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HistoryStep {
    Back,
    Forward,
    Reload,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LocalEvent {
    Draw(String),
    Reachable,
    Tick,
    Sync,
    SignInFailed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    ShowLive,
    ShowLocal,
    NavigateLive(Url),
    EmitLocal(LocalEvent),
    EvalStatus { offline: bool },
    StartProbe,
    ScheduleProbe(u64),
    SaveLastPath(String),
    SetAllowLogoutOnce,
    DeleteAccessCookies,
    History(Shown, HistoryStep),
    RememberHandOff,
    StartHandOff,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Launch,
    LiveNavStarted(Url),
    LiveFinished(Url),
    LocalReady(String),
    Probe(Reach),
    HostOffline,
    Dirty(bool),
    Reserved(ReservedPath),
    Menu(MenuAction),
    Back,
    ProbeNow,
    SignOutDone,
    Tick,
    OpenLive(Url),
    OpenLocal(String),
    HandOff,
    HandOffDone(bool),
}
