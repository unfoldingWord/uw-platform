use tauri::{AppHandle, Runtime, Url, Webview, Window};

use super::{Hooks, Panes, add_pane, window_builder};
use crate::nav::Label;
use crate::surface::Shown;

const MAIN: &str = "main";

pub struct OneWindow<R: Runtime> {
    window: Window<R>,
    live: Webview<R>,
    local: Webview<R>,
}

impl<R: Runtime> Panes<R> for OneWindow<R> {
    fn show(&self, shown: Shown) -> tauri::Result<()> {
        self.window.show()?;
        match shown {
            Shown::Live => self.live.show()?,
            Shown::Local => self.live.hide()?,
        }
        self.webview(shown).set_focus()
    }

    fn webview(&self, shown: Shown) -> Webview<R> {
        match shown {
            Shown::Live => self.live.clone(),
            Shown::Local => self.local.clone(),
        }
    }
}

pub fn build<R: Runtime>(
    app: &AppHandle<R>,
    live_url: &Url,
    hooks: &Hooks,
) -> tauri::Result<Box<dyn Panes<R>>> {
    let window = window_builder(app, MAIN).build()?;
    let local = add_pane(&window, Label::Local, live_url, hooks)?;
    let live = add_pane(&window, Label::Live, live_url, hooks)?;
    Ok(Box::new(OneWindow {
        window,
        live,
        local,
    }))
}
