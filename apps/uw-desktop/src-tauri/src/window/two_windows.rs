use tauri::{AppHandle, PhysicalPosition, PhysicalSize, Runtime, Url, Webview, Window};

use super::geometry::{Geometry, Step, follow};
use super::{Hooks, Panes, add_pane, window_builder};
use crate::nav::Label;
use crate::surface::Shown;

const LIVE_WINDOW: &str = "live-window";
const LOCAL_WINDOW: &str = "local-window";

struct Side<R: Runtime> {
    window: Window<R>,
    webview: Webview<R>,
}

pub struct TwoWindows<R: Runtime> {
    live: Side<R>,
    local: Side<R>,
}

fn geometry<R: Runtime>(window: &Window<R>) -> tauri::Result<Geometry> {
    let place = window.outer_position()?;
    let size = window.inner_size()?;
    Ok(Geometry {
        x: place.x,
        y: place.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized()?,
        fullscreen: window.is_fullscreen()?,
    })
}

fn apply<R: Runtime>(window: &Window<R>, step: Step) -> tauri::Result<()> {
    match step {
        Step::Fullscreen(on) => window.set_fullscreen(on),
        Step::Maximized(true) => window.maximize(),
        Step::Maximized(false) => window.unmaximize(),
        Step::Place {
            x,
            y,
            width,
            height,
        } => {
            window.set_position(PhysicalPosition::new(x, y))?;
            window.set_size(PhysicalSize::new(width, height))
        }
    }
}

impl<R: Runtime> TwoWindows<R> {
    fn sides(&self, shown: Shown) -> (&Side<R>, &Side<R>) {
        match shown {
            Shown::Live => (&self.live, &self.local),
            Shown::Local => (&self.local, &self.live),
        }
    }
}

impl<R: Runtime> Panes<R> for TwoWindows<R> {
    fn show(&self, shown: Shown) -> tauri::Result<()> {
        let (target, other) = self.sides(shown);
        if other.window.is_visible()? {
            let steps = follow(&geometry(&other.window)?, &geometry(&target.window)?);
            for step in steps {
                apply(&target.window, step)?;
            }
        }
        target.window.show()?;
        target.window.set_focus()?;
        other.window.hide()
    }

    fn webview(&self, shown: Shown) -> Webview<R> {
        self.sides(shown).0.webview.clone()
    }
}

fn side<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
    label: Label,
    live_url: &Url,
    hooks: &Hooks,
) -> tauri::Result<Side<R>> {
    let window = window_builder(app, name).build()?;
    let webview = add_pane(&window, label, live_url, hooks)?;
    Ok(Side { window, webview })
}

pub fn build<R: Runtime>(
    app: &AppHandle<R>,
    live_url: &Url,
    hooks: &Hooks,
) -> tauri::Result<Box<dyn Panes<R>>> {
    let local = side(app, LOCAL_WINDOW, Label::Local, live_url, hooks)?;
    let live = side(app, LIVE_WINDOW, Label::Live, live_url, hooks)?;
    Ok(Box::new(TwoWindows { live, local }))
}
