use std::time::Duration;

use reqwest::Client;

use crate::origin::Platform;

pub const PROBE_PATH: &str = "/health/probe";
pub const PROBE_WAIT: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach {
    Up,
    Down,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NetError {
    Connect,
    Timeout,
    Other,
}

fn net_error(error: &reqwest::Error) -> NetError {
    if error.is_timeout() {
        NetError::Timeout
    } else if error.is_connect() {
        NetError::Connect
    } else {
        NetError::Other
    }
}

pub fn reach(result: Result<u16, NetError>) -> Reach {
    match result {
        Ok(status) if status < 500 => Reach::Up,
        Ok(_) | Err(_) => Reach::Down,
    }
}

pub async fn probe_within(client: &Client, platform: &Platform, wait: Duration) -> Reach {
    let Ok(url) = platform.join(PROBE_PATH) else {
        return Reach::Down;
    };
    let sent = client.get(url).timeout(wait).send().await;
    reach(
        sent.map(|response| response.status().as_u16())
            .map_err(|error| net_error(&error)),
    )
}

pub async fn probe(client: &Client, platform: &Platform) -> Reach {
    probe_within(client, platform, PROBE_WAIT).await
}

#[cfg(test)]
#[path = "probe_tests.rs"]
mod tests;
