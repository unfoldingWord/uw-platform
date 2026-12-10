use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, State, Webview};
use tauri_plugin_opener::OpenerExt;

use crate::access_session::{hand_off, sign_in_word};
use crate::credential::{LiveCookies, current};
use crate::driver::Msg;
use crate::host::Inbox;
use crate::http::{PlatformReply, PlatformRequest, send};
use crate::shell::{Shell, device_label, ensure_sync_host};
use crate::sql::{SqlRow, Statement};
use crate::status::{StatusView, SyncOutcome};
use crate::surface::Event;
use crate::token::now;
use crate::window::LIVE;

#[tauri::command]
pub async fn sql_run(
    webview: Webview,
    shell: State<'_, Shell>,
    sql: String,
    params: Vec<Value>,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    shell.db.run(&sql, &params)
}

#[tauri::command]
pub async fn sql_all(
    webview: Webview,
    shell: State<'_, Shell>,
    sql: String,
    params: Vec<Value>,
) -> Result<Vec<SqlRow>, String> {
    ensure_sync_host(&webview)?;
    shell.db.all(&sql, &params)
}

#[tauri::command]
pub async fn sql_batch(
    webview: Webview,
    shell: State<'_, Shell>,
    statements: Vec<Statement>,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    shell.db.batch(&statements)
}

fn live_webview<R: Runtime>(app: &AppHandle<R>) -> Result<Webview<R>, String> {
    app.get_webview(LIVE)
        .ok_or_else(|| "no_live_window".to_owned())
}

#[tauri::command]
pub async fn platform_fetch(
    webview: Webview,
    app: AppHandle,
    shell: State<'_, Shell>,
    request: PlatformRequest,
) -> Result<PlatformReply, String> {
    ensure_sync_host(&webview)?;
    let cookies = LiveCookies::new(live_webview(&app)?, &shell.platform);
    send(&shell.client, &shell.platform, &cookies, &request, now()).await
}

#[tauri::command]
pub async fn device_name(webview: Webview) -> Result<String, String> {
    ensure_sync_host(&webview)?;
    Ok(device_label(&gethostname::gethostname().to_string_lossy()))
}

#[tauri::command]
pub async fn platform_origin(webview: Webview, shell: State<'_, Shell>) -> Result<String, String> {
    ensure_sync_host(&webview)?;
    Ok(shell.platform.origin())
}

fn feed(webview: &Webview, inbox: &Inbox, msg: Msg) -> Result<(), String> {
    ensure_sync_host(webview)?;
    inbox.send(msg);
    Ok(())
}

#[tauri::command]
pub async fn surface_listening(webview: Webview, inbox: State<'_, Inbox>) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Listening)
}

#[tauri::command]
pub async fn surface_drawn(
    webview: Webview,
    inbox: State<'_, Inbox>,
    path: String,
) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Event(Event::LocalReady(path)))
}

#[tauri::command]
pub async fn surface_show_live(
    webview: Webview,
    inbox: State<'_, Inbox>,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    let url = shell.platform.join(&path)?;
    feed(&webview, &inbox, Msg::Event(Event::OpenLive(url)))
}

#[tauri::command]
pub async fn surface_back(webview: Webview, inbox: State<'_, Inbox>) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Event(Event::Back))
}

#[tauri::command]
pub async fn surface_dirty(
    webview: Webview,
    inbox: State<'_, Inbox>,
    dirty: bool,
) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Event(Event::Dirty(dirty)))
}

#[tauri::command]
pub async fn surface_probe_now(webview: Webview, inbox: State<'_, Inbox>) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Event(Event::ProbeNow))
}

#[tauri::command]
pub async fn host_report(
    webview: Webview,
    inbox: State<'_, Inbox>,
    outcome: SyncOutcome,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    if let Some(event) = outcome.event() {
        inbox.send(Msg::Event(event));
    }
    Ok(())
}

#[tauri::command]
pub async fn status_publish(
    webview: Webview,
    inbox: State<'_, Inbox>,
    view: StatusView,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    feed(&webview, &inbox, Msg::Publish(view.checked()?))
}

#[tauri::command]
pub async fn sign_out_finish(webview: Webview, inbox: State<'_, Inbox>) -> Result<(), String> {
    feed(&webview, &inbox, Msg::Event(Event::SignOutDone))
}

#[tauri::command]
pub async fn sign_in(
    webview: Webview,
    app: AppHandle,
    shell: State<'_, Shell>,
) -> Result<&'static str, String> {
    ensure_sync_host(&webview)?;
    if shell.platform.is_dev() {
        return Ok("dev");
    }
    let live = live_webview(&app)?;
    hand_off(app, &shell.login_client, &shell.platform, &live).await?;
    Ok("signed_in")
}

#[tauri::command]
pub async fn sign_in_state(
    webview: Webview,
    app: AppHandle,
    shell: State<'_, Shell>,
) -> Result<&'static str, String> {
    ensure_sync_host(&webview)?;
    let cookies = LiveCookies::new(live_webview(&app)?, &shell.platform);
    Ok(sign_in_word(
        &current(&shell.platform, &cookies, now()).await,
    ))
}

#[tauri::command]
pub async fn sign_out(
    webview: Webview,
    app: AppHandle,
    shell: State<'_, Shell>,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    LiveCookies::new(live_webview(&app)?, &shell.platform).forget();
    Ok(())
}

#[tauri::command]
pub async fn open_in_browser(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    ensure_sync_host(&webview)?;
    let url = shell.platform.join(&path)?;
    webview
        .opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "browser".to_owned())
}
