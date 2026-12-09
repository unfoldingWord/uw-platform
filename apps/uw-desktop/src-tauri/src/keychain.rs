use keyring::{Entry, Error};

const SERVICE: &str = "org.unfoldingword.desktop";

pub trait TokenStore: Send + Sync {
    fn read(&self) -> Result<Option<String>, String>;
    fn write(&self, token: &str) -> Result<(), String>;
    fn erase(&self) -> Result<(), String>;
}

pub struct Keychain {
    account: String,
}

impl Keychain {
    pub fn for_origin(origin: &str) -> Self {
        Self {
            account: origin.to_owned(),
        }
    }

    fn entry(&self) -> Result<Entry, String> {
        Entry::new(SERVICE, &self.account).map_err(|_| "keychain".to_owned())
    }
}

impl TokenStore for Keychain {
    fn read(&self) -> Result<Option<String>, String> {
        match self.entry()?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err("keychain".to_owned()),
        }
    }

    fn write(&self, token: &str) -> Result<(), String> {
        self.entry()?
            .set_password(token)
            .map_err(|_| "keychain".to_owned())
    }

    fn erase(&self) -> Result<(), String> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err("keychain".to_owned()),
        }
    }
}
