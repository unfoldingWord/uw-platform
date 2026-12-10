use tauri::menu::{
    HELP_SUBMENU_ID, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Runtime};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuAction {
    Settings,
    NewPage,
    SyncNow,
    Reload,
    Back,
    Forward,
}

impl MenuAction {
    pub const ALL: [Self; 6] = [
        Self::Settings,
        Self::NewPage,
        Self::SyncNow,
        Self::Reload,
        Self::Back,
        Self::Forward,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Settings => "uw-settings",
            Self::NewPage => "uw-new-page",
            Self::SyncNow => "uw-sync-now",
            Self::Reload => "uw-reload",
            Self::Back => "uw-back",
            Self::Forward => "uw-forward",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Settings => "Settings…",
            Self::NewPage => "New Page",
            Self::SyncNow => "Sync Now",
            Self::Reload => "Reload",
            Self::Back => "Back",
            Self::Forward => "Forward",
        }
    }

    pub fn accelerator(self) -> Option<&'static str> {
        match self {
            Self::Settings => Some("CmdOrCtrl+,"),
            Self::NewPage => Some("CmdOrCtrl+N"),
            Self::SyncNow => None,
            Self::Reload => Some("CmdOrCtrl+R"),
            Self::Back => Some("CmdOrCtrl+["),
            Self::Forward => Some("CmdOrCtrl+]"),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    Action(MenuAction),
    About,
    Hide,
    Quit,
    CloseWindow,
    Separator,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Maximize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Section {
    pub title: String,
    pub id: Option<&'static str>,
    pub entries: Vec<Entry>,
}

pub fn action_of(id: &str) -> Option<MenuAction> {
    MenuAction::ALL.into_iter().find(|action| action.id() == id)
}

fn section(title: &str, entries: Vec<Entry>) -> Section {
    Section {
        title: title.to_owned(),
        id: None,
        entries,
    }
}

fn app_entries() -> Vec<Entry> {
    vec![
        Entry::About,
        Entry::Separator,
        Entry::Action(MenuAction::Settings),
        Entry::Separator,
        Entry::Hide,
        Entry::Separator,
        Entry::Quit,
    ]
}

fn file_entries() -> Vec<Entry> {
    vec![
        Entry::Action(MenuAction::NewPage),
        Entry::Action(MenuAction::SyncNow),
        Entry::Separator,
        Entry::CloseWindow,
    ]
}

fn shared_sections() -> Vec<Section> {
    let edit = vec![
        Entry::Undo,
        Entry::Redo,
        Entry::Separator,
        Entry::Cut,
        Entry::Copy,
        Entry::Paste,
        Entry::SelectAll,
    ];
    let view = vec![
        Entry::Action(MenuAction::Reload),
        Entry::Separator,
        Entry::Action(MenuAction::Back),
        Entry::Action(MenuAction::Forward),
    ];
    let window = vec![
        Entry::Minimize,
        Entry::Maximize,
        Entry::Separator,
        Entry::CloseWindow,
    ];
    vec![
        section("Edit", edit),
        section("View", view),
        Section {
            id: Some(WINDOW_SUBMENU_ID),
            ..section("Window", window)
        },
        Section {
            id: Some(HELP_SUBMENU_ID),
            ..section("Help", Vec::new())
        },
    ]
}

pub fn layout(app_name: &str, mac: bool) -> Vec<Section> {
    let mut sections = if mac {
        vec![
            section(app_name, app_entries()),
            section("File", file_entries()),
        ]
    } else {
        let mut file = file_entries();
        file.splice(
            2..2,
            [Entry::Separator, Entry::Action(MenuAction::Settings)],
        );
        file.extend([Entry::About, Entry::Hide, Entry::Separator, Entry::Quit]);
        vec![section("File", file)]
    };
    sections.extend(shared_sections());
    sections
}

type Item<R> = Box<dyn IsMenuItem<R>>;

fn action_item<R: Runtime>(app: &AppHandle<R>, action: MenuAction) -> tauri::Result<Item<R>> {
    let item = MenuItem::with_id(app, action.id(), action.label(), true, action.accelerator())?;
    Ok(Box::new(item))
}

fn item<R: Runtime>(app: &AppHandle<R>, entry: Entry) -> tauri::Result<Item<R>> {
    let item = match entry {
        Entry::Action(action) => return action_item(app, action),
        Entry::About => PredefinedMenuItem::about(app, None, None)?,
        Entry::Hide => PredefinedMenuItem::hide(app, None)?,
        Entry::Quit => PredefinedMenuItem::quit(app, None)?,
        Entry::CloseWindow => PredefinedMenuItem::close_window(app, None)?,
        Entry::Separator => PredefinedMenuItem::separator(app)?,
        Entry::Undo => PredefinedMenuItem::undo(app, None)?,
        Entry::Redo => PredefinedMenuItem::redo(app, None)?,
        Entry::Cut => PredefinedMenuItem::cut(app, None)?,
        Entry::Copy => PredefinedMenuItem::copy(app, None)?,
        Entry::Paste => PredefinedMenuItem::paste(app, None)?,
        Entry::SelectAll => PredefinedMenuItem::select_all(app, None)?,
        Entry::Minimize => PredefinedMenuItem::minimize(app, None)?,
        Entry::Maximize => PredefinedMenuItem::maximize(app, None)?,
    };
    Ok(Box::new(item))
}

fn submenu<R: Runtime>(app: &AppHandle<R>, section: &Section) -> tauri::Result<Submenu<R>> {
    let items = section
        .entries
        .iter()
        .map(|entry| item(app, *entry))
        .collect::<tauri::Result<Vec<_>>>()?;
    let refs: Vec<&dyn IsMenuItem<R>> = items.iter().map(|item| item.as_ref()).collect();
    match section.id {
        Some(id) => Submenu::with_id_and_items(app, id, &section.title, true, &refs),
        None => Submenu::with_items(app, &section.title, true, &refs),
    }
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let name = app.package_info().name.clone();
    let menu = Menu::new(app)?;
    for section in layout(&name, cfg!(target_os = "macos")) {
        menu.append(&submenu(app, &section)?)?;
    }
    Ok(menu)
}

#[cfg(test)]
#[path = "menu_tests.rs"]
mod tests;
