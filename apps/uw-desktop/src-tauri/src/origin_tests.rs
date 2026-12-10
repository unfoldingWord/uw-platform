use super::{Platform, SignInHosts, build_access_team, build_idp_hosts};

#[test]
fn accepts_the_staging_origin_as_a_signed_in_origin() {
    let platform = Platform::parse("https://uw-platform-staging.unfoldingword.workers.dev")
        .expect("staging parses");
    assert!(!platform.is_dev());
    assert_eq!(
        platform.origin(),
        "https://uw-platform-staging.unfoldingword.workers.dev"
    );
}

#[test]
fn treats_a_loopback_http_origin_as_dev_mode() {
    for text in ["http://127.0.0.1:8787", "http://localhost:8787/"] {
        let platform = Platform::parse(text).expect("loopback parses");
        assert!(platform.is_dev(), "{text} is dev");
    }
}

#[test]
fn refuses_plain_http_off_loopback_and_origins_with_a_path_or_query() {
    for text in [
        "http://example.org",
        "https://example.org/app",
        "https://example.org/?x=1",
        "ftp://example.org",
        "https://user@example.org",
        "not a url",
    ] {
        assert!(Platform::parse(text).is_err(), "{text} is refused");
    }
}

#[test]
fn joins_a_path_to_the_origin_and_knows_its_own_urls() {
    let platform = Platform::parse("https://example.org").expect("parses");
    let joined = platform.join("/api/sync/pull").expect("joins");
    assert_eq!(joined.as_str(), "https://example.org/api/sync/pull");
    assert!(platform.owns(&joined));
    let other = url::Url::parse("https://example.org.evil.test/api").expect("url");
    assert!(!platform.owns(&other));
    let downgraded = url::Url::parse("http://example.org/").expect("url");
    assert!(!platform.owns(&downgraded));
}

#[test]
fn refuses_to_join_anything_but_an_absolute_path_on_the_same_origin() {
    let platform = Platform::parse("https://example.org").expect("parses");
    for path in [
        "api/sync",
        "//evil.test/x",
        "https://evil.test/",
        "/\\evil.test",
    ] {
        assert!(platform.join(path).is_err(), "{path} is refused");
    }
}

fn url(text: &str) -> url::Url {
    url::Url::parse(text).expect("url")
}

fn signed_in() -> Platform {
    Platform::parse("https://example.org").expect("parses")
}

#[test]
fn names_the_access_team_and_google_as_the_sign_in_hosts_by_default() {
    assert_eq!(
        build_access_team(),
        "https://unfoldingword.cloudflareaccess.com"
    );
    assert_eq!(build_idp_hosts(), "accounts.google.com");
    let hosts = SignInHosts::parse(&signed_in(), build_access_team(), build_idp_hosts())
        .expect("defaults parse");
    assert!(hosts.is_team(&url(
        "https://unfoldingword.cloudflareaccess.com/cdn-cgi/access/login"
    )));
    assert!(hosts.is_idp(&url("https://accounts.google.com/o/oauth2/auth?x=1")));
}

#[test]
fn matches_the_team_and_identity_hosts_exactly_with_no_wildcard() {
    let hosts = SignInHosts::parse(
        &signed_in(),
        "https://team.cloudflareaccess.com",
        "accounts.google.com, login.example.org",
    )
    .expect("parses");
    assert!(hosts.is_idp(&url("https://login.example.org/x")));
    for text in [
        "https://evil.cloudflareaccess.com/",
        "https://team.cloudflareaccess.com.evil.test/",
        "http://team.cloudflareaccess.com/",
        "https://team.cloudflareaccess.com:8443/",
    ] {
        assert!(!hosts.is_team(&url(text)), "{text}");
    }
    for text in [
        "https://evil.accounts.google.com/",
        "https://accounts.google.com.evil.test/",
        "http://accounts.google.com/",
        "https://accounts.google.com:8443/",
        "https://team.cloudflareaccess.com/",
    ] {
        assert!(!hosts.is_idp(&url(text)), "{text}");
    }
}

#[test]
fn refuses_a_team_that_is_not_an_https_origin_and_an_identity_entry_that_is_not_a_host() {
    let platform = signed_in();
    for team in [
        "http://team.cloudflareaccess.com",
        "https://team.cloudflareaccess.com/login",
        "https://*.cloudflareaccess.com",
        "not a url",
    ] {
        assert!(
            SignInHosts::parse(&platform, team, "accounts.google.com").is_err(),
            "{team}"
        );
    }
    for idps in [
        "*.google.com",
        "https://accounts.google.com",
        "accounts.google.com:443",
        "accounts.google.com/x",
        "Accounts.Google.com",
        "accounts.google.com,,login.example.org",
    ] {
        assert!(
            SignInHosts::parse(&platform, "https://team.cloudflareaccess.com", idps).is_err(),
            "{idps}"
        );
    }
}

#[test]
fn knows_no_sign_in_hosts_against_a_loopback_dev_platform() {
    let dev = Platform::parse("http://127.0.0.1:8787").expect("dev");
    let hosts = SignInHosts::parse(&dev, build_access_team(), build_idp_hosts()).expect("parses");
    assert!(!hosts.is_team(&url("https://unfoldingword.cloudflareaccess.com/")));
    assert!(!hosts.is_idp(&url("https://accounts.google.com/")));
}
