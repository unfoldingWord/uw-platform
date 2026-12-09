use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;

const SKEW_SECONDS: u64 = 60;

#[derive(Deserialize)]
struct Claims {
    exp: u64,
}

pub fn expiry(token: &str) -> Option<u64> {
    let mut parts = token.split('.');
    let (_, payload, _, extra) = (parts.next()?, parts.next()?, parts.next()?, parts.next());
    if extra.is_some() {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice::<Claims>(&bytes)
        .ok()
        .map(|claims| claims.exp)
}

pub fn is_live(token: &str, now: u64) -> bool {
    expiry(token).is_some_and(|exp| exp > now.saturating_add(SKEW_SECONDS))
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
#[path = "token_tests.rs"]
mod tests;
