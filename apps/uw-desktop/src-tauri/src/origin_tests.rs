use super::Platform;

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
