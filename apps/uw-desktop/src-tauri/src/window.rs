use std::path::PathBuf;
use std::sync::Arc;

use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, PageLoadPayload};
use tauri::window::WindowBuilder;
use tauri::{
    LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview, WebviewBuilder, WebviewUrl,
    Window,
};

use crate::nav::Label;
use crate::surface::Shown;

pub const LIVE: &str = "live";
pub const LOCAL: &str = "local";
const TITLE: &str = "unfoldingWord";
const WIDTH: f64 = 1200.0;
const HEIGHT: f64 = 800.0;
const MIN_WIDTH: f64 = 360.0;
const MIN_HEIGHT: f64 = 480.0;
const LOCAL_PAGE: &str = "index.html";

type Navigation = dyn Fn(Label, &Url) -> bool + Send + Sync;
type Started = dyn Fn(Label) + Send + Sync;
type Finished = dyn Fn(Label, Url) + Send + Sync;
type NewWindow = dyn Fn(Url) + Send + Sync;
type Download = dyn Fn(Label, &Url, &mut PathBuf) -> bool + Send + Sync;

#[derive(Clone)]
pub struct Hooks {
    pub navigation: Arc<Navigation>,
    pub started: Arc<Started>,
    pub finished: Arc<Finished>,
    pub new_window: Arc<NewWindow>,
    pub download: Arc<Download>,
}

pub trait Panes<R: Runtime>: Send + Sync {
    fn show(&self, shown: Shown) -> tauri::Result<()>;
    fn webview(&self, shown: Shown) -> Webview<R>;
}

fn url_of(label: Label, live_url: &Url) -> WebviewUrl {
    match label {
        Label::Live => WebviewUrl::External(live_url.clone()),
        Label::Local => WebviewUrl::App(LOCAL_PAGE.into()),
    }
}

fn name_of(label: Label) -> &'static str {
    match label {
        Label::Live => LIVE,
        Label::Local => LOCAL,
    }
}

fn loaded(hooks: &Hooks, label: Label) -> impl Fn(PageLoadPayload<'_>) + use<> {
    let started = Arc::clone(&hooks.started);
    let finished = Arc::clone(&hooks.finished);
    move |payload| match payload.event() {
        PageLoadEvent::Started => started(label),
        PageLoadEvent::Finished => finished(label, payload.url().clone()),
    }
}

fn downloading(hooks: &Hooks, label: Label) -> impl Fn(DownloadEvent<'_>) -> bool + use<> {
    let download = Arc::clone(&hooks.download);
    move |event| match event {
        DownloadEvent::Requested { url, destination } => download(label, &url, destination),
        _ => true,
    }
}

fn window_builder<'a, R: Runtime, M: Manager<R>>(
    app: &'a M,
    name: &'a str,
) -> WindowBuilder<'a, R, M> {
    WindowBuilder::new(app, name)
        .title(TITLE)
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .visible(false)
}

fn add_pane<R: Runtime>(
    window: &Window<R>,
    label: Label,
    live_url: &Url,
    hooks: &Hooks,
) -> tauri::Result<Webview<R>> {
    let builder = pane(label, live_url, hooks).auto_resize();
    window.add_child(
        builder,
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(WIDTH, HEIGHT),
    )
}

fn pane<R: Runtime>(label: Label, live_url: &Url, hooks: &Hooks) -> WebviewBuilder<R> {
    let navigation = Arc::clone(&hooks.navigation);
    let new_window = Arc::clone(&hooks.new_window);
    let loaded = loaded(hooks, label);
    let download = downloading(hooks, label);
    WebviewBuilder::new(name_of(label), url_of(label, live_url))
        .on_navigation(move |url| navigation(label, url))
        .on_page_load(move |_, payload| loaded(payload))
        .on_new_window(move |url, _| {
            new_window(url);
            NewWindowResponse::Deny
        })
        .on_download(move |_, event| download(event))
}

#[cfg(any(test, feature = "e2e-windows"))]
mod geometry;
#[cfg(not(feature = "e2e-windows"))]
mod one_window;
#[cfg(feature = "e2e-windows")]
mod two_windows;

#[cfg(not(feature = "e2e-windows"))]
pub use one_window::build;
#[cfg(feature = "e2e-windows")]
pub use two_windows::build;
