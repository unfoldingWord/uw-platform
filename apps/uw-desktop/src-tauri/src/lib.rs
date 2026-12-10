mod commands;
pub mod credential;
mod folder;
mod folder_commands;
mod http;
mod keychain;
mod login;
pub mod menu;
pub mod nav;
pub mod origin;
pub mod probe;
mod shell;
mod sql;
pub mod surface;
mod token;
mod watch;

#[cfg(test)]
mod temp_dir;
#[cfg(test)]
mod testing;

use tauri::Manager;

use crate::origin::{Platform, build_origin};

pub fn run() {
    let platform = Platform::parse(build_origin())
        .expect("UW_DESKTOP_ORIGIN is an https origin or a loopback http origin");
    let state_platform = platform.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(nav::plugin(platform))
        .setup(move |app| {
            let shell = shell::open_shell(app.handle(), state_platform.clone())?;
            app.manage(shell);
            Ok(())
        })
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
