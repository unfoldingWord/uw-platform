use super::sign_in_word;
use crate::credential::Credential;

#[test]
fn names_the_sign_in_state_the_copy_screens_show() {
    assert_eq!(sign_in_word(&Credential::Dev), "dev");
    assert_eq!(
        sign_in_word(&Credential::Session("CF_Authorization=a".to_owned())),
        "signed_in"
    );
    assert_eq!(sign_in_word(&Credential::Missing), "signed_out");
    assert_eq!(sign_in_word(&Credential::Expired), "signed_out");
}
