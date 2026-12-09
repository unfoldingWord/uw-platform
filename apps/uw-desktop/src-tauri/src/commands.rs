use serde_json::Value;
use tauri::{AppHandle, State, Webview};
use tauri_plugin_opener::OpenerExt;

use crate::http::{PlatformReply, PlatformRequest, send, signed_in};
use crate::login;
use crate::shell::{Shell, SystemBrowser, device_label, endpoints, ensure_local};
use crate::sql::{SqlRow, Statement};
use crate::token::now;

#[tauri::command]
pub async fn sql_run(
    webview: Webview,
    shell: State<'_, Shell>,
    sql: String,
    params: Vec<Value>,
) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.db.run(&sql, &params)
}

#[tauri::command]
pub async fn sql_all(
    webview: Webview,
    shell: State<'_, Shell>,
    sql: String,
    params: Vec<Value>,
) -> Result<Vec<SqlRow>, String> {
    ensure_local(&webview)?;
    shell.db.all(&sql, &params)
}

#[tauri::command]
pub async fn sql_batch(
    webview: Webview,
    shell: State<'_, Shell>,
    statements: Vec<Statement>,
) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.db.batch(&statements)
}

#[tauri::command]
pub async fn platform_fetch(
    webview: Webview,
    shell: State<'_, Shell>,
    request: PlatformRequest,
) -> Result<PlatformReply, String> {
    ensure_local(&webview)?;
    send(
        &shell.client,
        &shell.platform,
        shell.tokens.as_ref(),
        &request,
        now(),
    )
    .await
}

#[tauri::command]
pub async fn sign_in(
    webview: Webview,
    app: AppHandle,
    shell: State<'_, Shell>,
) -> Result<&'static str, String> {
    ensure_local(&webview)?;
    if shell.platform.is_dev() {
        return Ok("dev");
    }
    let browser = SystemBrowser { app };
    let endpoints = endpoints(&shell.platform)?;
    let tokens = shell.tokens.as_ref();
    login::sign_in(&shell.login_client, &endpoints, &browser, tokens, now()).await?;
    Ok("signed_in")
}

#[tauri::command]
pub async fn sign_out(webview: Webview, shell: State<'_, Shell>) -> Result<(), String> {
    ensure_local(&webview)?;
    shell.tokens.erase()
}

#[tauri::command]
pub async fn sign_in_state(
    webview: Webview,
    shell: State<'_, Shell>,
) -> Result<&'static str, String> {
    ensure_local(&webview)?;
    signed_in(&shell.platform, shell.tokens.as_ref(), now())
}

#[tauri::command]
pub async fn open_in_browser(
    webview: Webview,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    ensure_local(&webview)?;
    let url = shell.platform.join(&path)?;
    webview
        .opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "browser".to_owned())
}

#[tauri::command]
pub async fn device_name(webview: Webview) -> Result<String, String> {
    ensure_local(&webview)?;
    Ok(device_label(&gethostname::gethostname().to_string_lossy()))
}

#[tauri::command]
pub async fn platform_origin(webview: Webview, shell: State<'_, Shell>) -> Result<String, String> {
    ensure_local(&webview)?;
    Ok(shell.platform.origin())
}
