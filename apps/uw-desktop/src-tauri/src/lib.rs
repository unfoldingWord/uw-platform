mod access_session;
mod commands;
mod copy_scripts;
pub mod credential;
mod desktop_state;
mod driver;
mod folder;
mod folder_commands;
mod handoff;
mod hooks;
mod host;
mod http;
pub mod menu;
pub mod nav;
pub mod origin;
pub mod probe;
mod shell;
mod sql;
mod status;
pub mod surface;
mod token;
mod watch;
mod window;
mod wiring;

#[cfg(test)]
mod conf_tests;
#[cfg(test)]
mod temp_dir;
#[cfg(test)]
mod testing;

use tauri::{App, Manager, Runtime};

use crate::driver::Msg;
use crate::host::Inbox;
use crate::menu::action_of;
use crate::origin::{Platform, build_origin};
use crate::surface::Event;

fn setup<R: Runtime>(app: &mut App<R>, platform: Platform) -> Result<(), String> {
    let shell = shell::open_shell(app.handle(), platform)?;
    let inbox = host::start(app.handle(), &shell)?;
    let menu = menu::build(app.handle()).map_err(|_| "no_menu".to_owned())?;
    app.set_menu(menu).map_err(|_| "no_menu".to_owned())?;
    app.manage(shell);
    app.manage(inbox);
    Ok(())
}

pub fn run() {
    let platform = Platform::parse(build_origin())
        .expect("UW_DESKTOP_ORIGIN is an https origin or a loopback http origin");
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .on_menu_event(|app, event| {
            let inbox = app.try_state::<Inbox>();
            if let (Some(inbox), Some(action)) = (inbox, action_of(event.id().as_ref())) {
                inbox.send(Msg::Event(Event::Menu(action)));
            }
        })
        .setup(move |app| Ok(setup(app, platform.clone())?))
        .invoke_handler(tauri::generate_handler![
            commands::sql_run,
            commands::sql_all,
            commands::sql_batch,
            commands::platform_fetch,
            commands::sign_in,
            commands::sign_out,
            commands::sign_in_state,
            commands::open_in_browser,
            commands::device_name,
            commands::platform_origin,
            commands::surface_listening,
            commands::surface_drawn,
            commands::surface_show_live,
            commands::surface_back,
            commands::surface_dirty,
            commands::surface_probe_now,
            commands::host_report,
            commands::status_publish,
            commands::sign_out_finish,
            folder_commands::folder_pick,
            folder_commands::folder_current,
            folder_commands::folder_choose,
            folder_commands::folder_forget,
            folder_commands::folder_changes,
            folder_commands::folder_list,
            folder_commands::folder_read,
            folder_commands::folder_write,
            folder_commands::folder_remove,
        ])
        .run(tauri::generate_context!())
        .expect("the desktop app runs");
}
