use std::collections::HashSet;

use tauri::menu::{HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};

use super::{Entry, MenuAction, Section, action_of, layout};

fn titles(sections: &[Section]) -> Vec<&str> {
    sections
        .iter()
        .map(|section| section.title.as_str())
        .collect()
}

fn find<'a>(sections: &'a [Section], title: &str) -> &'a Section {
    sections
        .iter()
        .find(|section| section.title == title)
        .expect("section")
}

fn actions_in(sections: &[Section]) -> Vec<MenuAction> {
    sections
        .iter()
        .flat_map(|section| section.entries.iter())
        .filter_map(|entry| match entry {
            Entry::Action(action) => Some(*action),
            _ => None,
        })
        .collect()
}

#[test]
fn reads_every_custom_menu_id_back_to_its_action() {
    for action in MenuAction::ALL {
        assert_eq!(action_of(action.id()), Some(action), "{action:?}");
    }
}

#[test]
fn reads_no_action_from_an_unknown_or_predefined_id() {
    for id in [
        "",
        "quit",
        "about",
        "Settings",
        "settings ",
        HELP_SUBMENU_ID,
        WINDOW_SUBMENU_ID,
    ] {
        assert_eq!(action_of(id), None, "{id}");
    }
}

#[test]
fn gives_each_action_one_distinct_id() {
    let ids: HashSet<&str> = MenuAction::ALL.iter().map(|action| action.id()).collect();
    assert_eq!(ids.len(), MenuAction::ALL.len());
}

#[test]
fn labels_and_shortcuts_follow_the_platform_conventions() {
    let expected = [
        (MenuAction::Settings, "Settings…", Some("CmdOrCtrl+,")),
        (MenuAction::NewPage, "New Page", Some("CmdOrCtrl+N")),
        (MenuAction::SyncNow, "Sync Now", None),
        (MenuAction::Reload, "Reload", Some("CmdOrCtrl+R")),
        (MenuAction::Back, "Back", Some("CmdOrCtrl+[")),
        (MenuAction::Forward, "Forward", Some("CmdOrCtrl+]")),
    ];
    assert_eq!(expected.len(), MenuAction::ALL.len());
    for (action, label, keys) in expected {
        assert_eq!(action.label(), label, "{action:?}");
        assert_eq!(action.accelerator(), keys, "{action:?}");
    }
}

#[test]
fn lays_out_the_macos_menu_bar_with_the_app_menu_first() {
    let sections = layout("unfoldingWord", true);
    assert_eq!(
        titles(&sections),
        ["unfoldingWord", "File", "Edit", "View", "Window", "Help"]
    );
    let app = find(&sections, "unfoldingWord");
    for entry in [
        Entry::About,
        Entry::Action(MenuAction::Settings),
        Entry::Hide,
        Entry::Quit,
    ] {
        assert!(app.entries.contains(&entry), "{entry:?}");
    }
    let file = find(&sections, "File");
    assert_eq!(
        file.entries,
        [
            Entry::Action(MenuAction::NewPage),
            Entry::Action(MenuAction::SyncNow),
            Entry::Separator,
            Entry::CloseWindow,
        ]
    );
}

#[test]
fn folds_the_app_menu_into_file_on_windows_and_linux() {
    let sections = layout("unfoldingWord", false);
    assert_eq!(
        titles(&sections),
        ["File", "Edit", "View", "Window", "Help"]
    );
    let file = find(&sections, "File");
    for entry in [
        Entry::Action(MenuAction::NewPage),
        Entry::Action(MenuAction::SyncNow),
        Entry::Action(MenuAction::Settings),
        Entry::About,
        Entry::Hide,
        Entry::CloseWindow,
        Entry::Quit,
    ] {
        assert!(file.entries.contains(&entry), "{entry:?}");
    }
}

#[test]
fn puts_every_custom_action_in_the_bar_exactly_once() {
    for mac in [true, false] {
        let mut found = actions_in(&layout("unfoldingWord", mac));
        found.sort_by_key(|action| action.id());
        let mut all = MenuAction::ALL.to_vec();
        all.sort_by_key(|action| action.id());
        assert_eq!(found, all, "mac {mac}");
    }
}

#[test]
fn keeps_the_predefined_edit_window_and_help_menus() {
    for mac in [true, false] {
        let sections = layout("unfoldingWord", mac);
        assert_eq!(
            find(&sections, "Edit").entries,
            [
                Entry::Undo,
                Entry::Redo,
                Entry::Separator,
                Entry::Cut,
                Entry::Copy,
                Entry::Paste,
                Entry::SelectAll,
            ]
        );
        let window = find(&sections, "Window");
        assert_eq!(window.id, Some(WINDOW_SUBMENU_ID));
        assert_eq!(
            window.entries,
            [
                Entry::Minimize,
                Entry::Maximize,
                Entry::Separator,
                Entry::CloseWindow
            ]
        );
        let help = find(&sections, "Help");
        assert_eq!(help.id, Some(HELP_SUBMENU_ID));
        assert!(help.entries.is_empty());
    }
}

#[test]
fn the_view_menu_holds_reload_back_and_forward() {
    let sections = layout("unfoldingWord", false);
    assert_eq!(
        find(&sections, "View").entries,
        [
            Entry::Action(MenuAction::Reload),
            Entry::Separator,
            Entry::Action(MenuAction::Back),
            Entry::Action(MenuAction::Forward),
        ]
    );
}
