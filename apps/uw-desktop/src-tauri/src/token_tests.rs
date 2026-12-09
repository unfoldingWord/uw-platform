use super::{expiry, is_live};
use crate::testing::jwt;

#[test]
fn reads_the_expiry_from_an_access_token() {
    assert_eq!(expiry(&jwt(1_900_000_000)), Some(1_900_000_000));
}

#[test]
fn finds_no_expiry_in_text_that_is_not_a_token() {
    for text in ["", "a.b", "a.%%%.c", "only-one-part", "a.e30.c"] {
        assert_eq!(expiry(text), None, "{text}");
    }
}

#[test]
fn counts_a_token_live_only_until_a_minute_before_it_expires() {
    let token = jwt(10_000);
    assert!(is_live(&token, 9_900));
    assert!(!is_live(&token, 9_940));
    assert!(!is_live(&token, 10_001));
    assert!(!is_live("junk", 0));
}
