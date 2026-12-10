use std::path::{Path, PathBuf};

use url::Url;

use crate::driver::Msg;
use crate::nav::{Label, Route, is_local, path_of};
use crate::origin::Platform;
use crate::surface::Event;

const DOWNLOAD_NAME: &str = "download";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NavOutcome {
    pub allow: bool,
    pub send: Option<Event>,
    pub outside: bool,
}

fn refused(send: Option<Event>) -> NavOutcome {
    NavOutcome {
        allow: false,
        send,
        outside: false,
    }
}

fn routed(route: Route) -> NavOutcome {
    match route {
        Route::Reserved(path) => refused(Some(Event::Reserved(path))),
        Route::Local(path) => refused(Some(Event::OpenLocal(path))),
        Route::ShowLive(url) => refused(Some(Event::OpenLive(url))),
        Route::HandOff => refused(Some(Event::HandOff)),
        Route::Browser => NavOutcome {
            outside: true,
            ..refused(None)
        },
        Route::Stay | Route::Block => refused(None),
    }
}

pub fn on_route(platform: &Platform, label: Label, url: &Url, route: Route) -> NavOutcome {
    if route != Route::Stay {
        return routed(route);
    }
    let started = label == Label::Live && platform.owns(url);
    NavOutcome {
        allow: true,
        send: started.then(|| Event::LiveNavStarted(url.clone())),
        outside: false,
    }
}

pub fn new_window(route: Route) -> NavOutcome {
    routed(route)
}

pub fn page_started(label: Label) -> Option<Msg> {
    (label == Label::Local).then_some(Msg::LocalLoading)
}

pub fn page_finished(label: Label, url: &Url) -> Msg {
    match label {
        Label::Live => Msg::Event(Event::LiveFinished(url.clone())),
        Label::Local => Msg::LocalLoaded(path_of(url)),
    }
}

pub fn copy_page(base: &Url, path: &str) -> Option<Url> {
    let page = base.join(path).ok()?;
    let same = page.scheme() == base.scheme()
        && page.host_str() == base.host_str()
        && page.port_or_known_default() == base.port_or_known_default();
    same.then_some(page)
}

pub fn status_reaches(platform: &Platform, url: Option<&Url>) -> bool {
    url.is_some_and(|url| platform.owns(url))
}

pub fn checks_body(platform: &Platform, url: &Url) -> bool {
    url.scheme() == "https" && !platform.owns(url) && !is_local(url)
}

fn last_segment(url: &Url) -> Option<String> {
    url.path_segments()?
        .rfind(|segment| !segment.is_empty())
        .map(str::to_owned)
}

fn file_name(text: &str) -> Option<String> {
    let name = text.rsplit(['/', '\\']).next()?;
    let usable = !name.is_empty() && name != "." && name != "..";
    usable.then(|| name.to_owned())
}

pub fn download_target(
    platform: &Platform,
    url: &Url,
    suggested: &Path,
    downloads: &Path,
) -> Option<PathBuf> {
    if !platform.owns(url) {
        return None;
    }
    let name = file_name(&suggested.to_string_lossy())
        .or_else(|| last_segment(url).and_then(|segment| file_name(&segment)))
        .unwrap_or_else(|| DOWNLOAD_NAME.to_owned());
    Some(downloads.join(name))
}

#[cfg(test)]
#[path = "wiring_tests.rs"]
mod tests;
