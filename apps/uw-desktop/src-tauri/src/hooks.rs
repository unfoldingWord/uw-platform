use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager, Runtime, Url};
use tauri_plugin_opener::OpenerExt;

use crate::driver::Msg;
use crate::nav::{Label, Policy, Route, route};
use crate::origin::Platform;
use crate::surface::Event;
use crate::window::{Hooks, LIVE};
use crate::wiring::{
    NavOutcome, checks_body, download_target, new_window, on_route, page_finished, page_started,
};

const BODY_TEXT: &str = "document.body ? document.body.innerText : ''";

struct Wires<R: Runtime> {
    app: AppHandle<R>,
    platform: Platform,
    policy: Arc<Mutex<Policy>>,
    inbox: Arc<Mutex<Sender<Msg>>>,
}

impl<R: Runtime> Clone for Wires<R> {
    fn clone(&self) -> Self {
        Self {
            app: self.app.clone(),
            platform: self.platform.clone(),
            policy: Arc::clone(&self.policy),
            inbox: Arc::clone(&self.inbox),
        }
    }
}

impl<R: Runtime> Wires<R> {
    fn send(&self, event: Event) {
        self.post(Msg::Event(event));
    }

    fn post(&self, msg: Msg) {
        if let Ok(inbox) = self.inbox.lock() {
            let _ = inbox.send(msg);
        }
    }

    fn route(&self, label: Label, url: &Url) -> Route {
        match self.policy.lock() {
            Ok(mut policy) => route(&mut policy, label, url),
            Err(_) => Route::Block,
        }
    }

    fn act(&self, url: &Url, outcome: NavOutcome) -> bool {
        if let Some(event) = outcome.send {
            self.send(event);
        }
        if outcome.outside {
            let _ = self.app.opener().open_url(url.as_str(), None::<&str>);
        }
        outcome.allow
    }

    fn navigation(&self, label: Label, url: &Url) -> bool {
        let found = self.route(label, url);
        self.act(url, on_route(&self.platform, label, url, found))
    }

    fn new_window(&self, url: &Url) {
        let found = self.route(Label::Local, url);
        self.act(url, new_window(found));
    }

    fn check_body(&self, url: Url) {
        let Some(live) = self.app.get_webview(LIVE) else {
            return;
        };
        let wires = self.clone();
        let _ = live.eval_with_callback(BODY_TEXT, move |text| {
            let refused = wires
                .policy
                .lock()
                .is_ok_and(|mut policy| policy.page_refused(&url, &text));
            if refused {
                wires.send(Event::HandOff);
            }
        });
    }

    fn finished(&self, label: Label, url: Url) {
        if label == Label::Live && checks_body(&self.platform, &url) {
            self.check_body(url.clone());
        }
        self.post(page_finished(label, &url));
    }

    fn started(&self, label: Label) {
        if let Some(msg) = page_started(label) {
            self.post(msg);
        }
    }

    fn download(&self, label: Label, url: &Url, destination: &mut PathBuf) -> bool {
        let Ok(downloads) = self.app.path().download_dir() else {
            return false;
        };
        let target = (label == Label::Live)
            .then(|| download_target(&self.platform, url, destination, &downloads))
            .flatten();
        match target {
            Some(path) => {
                *destination = path;
                true
            }
            None => false,
        }
    }
}

pub fn hooks<R: Runtime>(
    app: &AppHandle<R>,
    platform: &Platform,
    policy: &Arc<Mutex<Policy>>,
    inbox: &Sender<Msg>,
) -> Hooks {
    let wires = Wires {
        app: app.clone(),
        platform: platform.clone(),
        policy: Arc::clone(policy),
        inbox: Arc::new(Mutex::new(inbox.clone())),
    };
    let (navigation, finished) = (wires.clone(), wires.clone());
    let (opened, downloaded, started) = (wires.clone(), wires.clone(), wires);
    Hooks {
        navigation: Arc::new(move |label, url| navigation.navigation(label, url)),
        started: Arc::new(move |label| started.started(label)),
        finished: Arc::new(move |label, url| finished.finished(label, url)),
        new_window: Arc::new(move |url| opened.new_window(&url)),
        download: Arc::new(move |label, url, destination| {
            downloaded.download(label, url, destination)
        }),
    }
}
