use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::event::{AccessKind, AccessMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

use crate::folder::relative_of;

pub const QUIET: Duration = Duration::from_secs(1);

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Changes {
    pub settled: Vec<String>,
    pub waiting: Vec<String>,
}

pub struct Debouncer {
    quiet: Duration,
    seen: BTreeMap<String, Instant>,
}

impl Debouncer {
    pub fn new(quiet: Duration) -> Self {
        Self {
            quiet,
            seen: BTreeMap::new(),
        }
    }

    pub fn record(&mut self, path: String, at: Instant) {
        self.seen.insert(path, at);
    }

    pub fn drain(&mut self, now: Instant) -> Changes {
        let quiet = self.quiet;
        let mut changes = Changes::default();
        self.seen.retain(|path, at| {
            let settled = now.saturating_duration_since(*at) >= quiet;
            if settled {
                changes.settled.push(path.clone());
            } else {
                changes.waiting.push(path.clone());
            }
            !settled
        });
        changes
    }
}

type Shared = Arc<Mutex<Debouncer>>;

pub struct FolderWatch {
    _watcher: RecommendedWatcher,
    pending: Shared,
}

impl FolderWatch {
    pub fn changes(&self, now: Instant) -> Changes {
        self.pending
            .lock()
            .map(|mut pending| pending.drain(now))
            .unwrap_or_default()
    }
}

fn only_read(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Access(
            AccessKind::Open(_) | AccessKind::Read | AccessKind::Close(AccessMode::Read)
        )
    )
}

fn record(pending: &Shared, root: &Path, paths: &[PathBuf]) {
    let Ok(mut pending) = pending.lock() else {
        return;
    };
    let at = Instant::now();
    for path in paths {
        if let Some(relative) = relative_of(root, path) {
            pending.record(relative, at);
        }
    }
}

pub fn watch(root: &Path, quiet: Duration) -> Result<FolderWatch, String> {
    let pending: Shared = Arc::new(Mutex::new(Debouncer::new(quiet)));
    let sink = Arc::clone(&pending);
    let base = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        if let Ok(event) = result
            && !only_read(&event.kind)
        {
            record(&sink, &base, &event.paths);
        }
    })
    .map_err(|_| "watch_failed".to_owned())?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|_| "watch_failed".to_owned())?;
    Ok(FolderWatch {
        _watcher: watcher,
        pending,
    })
}

#[cfg(test)]
#[path = "watch_tests.rs"]
mod tests;
