const COMMANDS: &[&str] = &[
    "sql_run",
    "sql_all",
    "sql_batch",
    "platform_fetch",
    "sign_in",
    "sign_out",
    "sign_in_state",
    "open_in_browser",
    "device_name",
    "platform_origin",
    "surface_listening",
    "surface_drawn",
    "surface_show_live",
    "surface_back",
    "surface_dirty",
    "surface_probe_now",
    "host_report",
    "status_publish",
    "sign_out_finish",
    "folder_pick",
    "folder_current",
    "folder_choose",
    "folder_forget",
    "folder_changes",
    "folder_list",
    "folder_read",
    "folder_write",
    "folder_remove",
];

fn main() {
    println!("cargo:rerun-if-env-changed=UW_DESKTOP_ORIGIN");
    println!("cargo:rerun-if-env-changed=UW_DESKTOP_ACCESS_TEAM");
    println!("cargo:rerun-if-env-changed=UW_DESKTOP_IDP_HOSTS");
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("the tauri build step runs");
}
