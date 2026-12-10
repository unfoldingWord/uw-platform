use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use reqwest::Client;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, Url};

use crate::access_session::hand_off;
use crate::credential::LiveCookies;
use crate::desktop_state::{DesktopState, STATE_FILE};
use crate::driver::{Driver, Hands, Msg};
use crate::hooks::hooks;
use crate::nav::Policy;
use crate::origin::{Platform, SignInHosts, build_access_team, build_idp_hosts};
use crate::probe::probe;
use crate::shell::Shell;
use crate::status::local_message;
use crate::surface::{Event, LocalEvent, Shown, Surface};
use crate::token::now;
use crate::window::{LOCAL, Panes, build};
use crate::wiring::{copy_page, status_reaches};

pub const SURFACE_EVENT: &str = "uw-surface";
const TICK: Duration = Duration::from_secs(60);

pub struct Inbox(Mutex<Sender<Msg>>);

impl Inbox {
    pub fn send(&self, msg: Msg) {
        if let Ok(inbox) = self.0.lock() {
            let _ = inbox.send(msg);
        }
    }
}

pub fn now_ms() -> u64 {
    now().saturating_mul(1_000)
}

struct TauriHands<R: Runtime> {
    app: AppHandle<R>,
    panes: Arc<dyn Panes<R>>,
    platform: Platform,
    client: Client,
    login_client: Client,
    state_file: PathBuf,
    policy: Arc<Mutex<Policy>>,
    inbox: Sender<Msg>,
    probes: Arc<AtomicU64>,
}

fn probe_into(client: Client, platform: Platform, inbox: Sender<Msg>) {
    tauri::async_runtime::spawn(async move {
        let reach = probe(&client, &platform).await;
        let _ = inbox.send(Msg::Event(Event::Probe(reach)));
    });
}

impl<R: Runtime> TauriHands<R> {
    fn hand_off(&self) {
        let (app, platform, client) = (
            self.app.clone(),
            self.platform.clone(),
            self.login_client.clone(),
        );
        let (live, inbox) = (self.panes.webview(Shown::Live), self.inbox.clone());
        tauri::async_runtime::spawn(async move {
            let ok = hand_off(app, &client, &platform, &live).await.is_ok();
            let _ = inbox.send(Msg::Event(Event::HandOffDone(ok)));
        });
    }
}

impl<R: Runtime> Hands for TauriHands<R> {
    fn show(&self, shown: Shown) {
        let _ = self.panes.show(shown);
    }

    fn navigate_live(&self, url: &Url) {
        let _ = self.panes.webview(Shown::Live).navigate(url.clone());
    }

    fn emit_local(&self, event: &LocalEvent) {
        let target = EventTarget::webview(LOCAL);
        let _ = self
            .app
            .emit_to(target, SURFACE_EVENT, local_message(event));
    }

    fn draw_local(&self, path: &str) {
        let local = self.panes.webview(Shown::Local);
        let page = local.url().ok().and_then(|base| copy_page(&base, path));
        if let Some(page) = page {
            let _ = local.navigate(page);
        }
    }

    fn eval(&self, on: Shown, script: &str) {
        let _ = self.panes.webview(on).eval(script);
    }

    fn show_status(&self, script: &str) {
        let live = self.panes.webview(Shown::Live);
        if status_reaches(&self.platform, live.url().ok().as_ref()) {
            let _ = live.eval(script);
        }
    }

    fn start_probe(&self) {
        probe_into(
            self.client.clone(),
            self.platform.clone(),
            self.inbox.clone(),
        );
    }

    fn schedule_probe(&self, secs: u64) {
        let turn = self.probes.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        let (probes, client) = (Arc::clone(&self.probes), self.client.clone());
        let (platform, inbox) = (self.platform.clone(), self.inbox.clone());
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(secs));
            if probes.load(Ordering::SeqCst) == turn {
                probe_into(client, platform, inbox);
            }
        });
    }

    fn save_state(&self, state: &DesktopState) {
        let _ = state.save(&self.state_file);
    }

    fn allow_logout_once(&self) {
        if let Ok(mut policy) = self.policy.lock() {
            policy.allow_logout_once();
        }
    }

    fn delete_access_cookies(&self) {
        LiveCookies::new(self.panes.webview(Shown::Live), &self.platform).forget();
    }

    fn start_hand_off(&self) {
        self.hand_off();
    }
}

fn drive<R: Runtime>(mut driver: Driver<TauriHands<R>>, inbox: Receiver<Msg>) {
    thread::spawn(move || {
        for msg in inbox {
            driver.handle(msg, now_ms());
        }
    });
}

fn tick(inbox: Sender<Msg>) {
    thread::spawn(move || {
        loop {
            thread::sleep(TICK);
            if inbox.send(Msg::Event(Event::Tick)).is_err() {
                return;
            }
        }
    });
}

fn policy_of(platform: &Platform, state: &DesktopState) -> Result<Policy, String> {
    let hosts = SignInHosts::parse(platform, build_access_team(), build_idp_hosts())?;
    Ok(Policy::new(platform.clone(), hosts, state.idp_in_window()))
}

fn state_file<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|_| "no_data_folder".to_owned())?;
    Ok(folder.join(STATE_FILE))
}

pub fn start<R: Runtime>(app: &AppHandle<R>, shell: &Shell) -> Result<Inbox, String> {
    let platform = shell.platform.clone();
    let file = state_file(app)?;
    let state = DesktopState::load(&file, &platform.origin());
    let policy = Arc::new(Mutex::new(policy_of(&platform, &state)?));
    let (sender, receiver) = channel();
    let surface = Surface::new(platform.clone(), state.last_path());
    let wiring = hooks(app, &platform, &policy, &sender);
    let panes = build(app, surface.live_url(), &wiring).map_err(|_| "no_window".to_owned())?;
    let hands = TauriHands {
        app: app.clone(),
        panes: Arc::from(panes),
        platform,
        client: shell.client.clone(),
        login_client: shell.login_client.clone(),
        state_file: file,
        policy,
        inbox: sender.clone(),
        probes: Arc::new(AtomicU64::new(0)),
    };
    drive(Driver::new(surface, state, hands), receiver);
    tick(sender.clone());
    let _ = sender.send(Msg::Event(Event::Launch));
    Ok(Inbox(Mutex::new(sender)))
}
