use url::Url;

pub const DEFAULT_ORIGIN: &str = "https://uw-platform-staging.unfoldingword.workers.dev";

pub fn build_origin() -> &'static str {
    option_env!("UW_DESKTOP_ORIGIN").unwrap_or(DEFAULT_ORIGIN)
}

#[derive(Clone, Debug)]
pub struct Platform {
    base: Url,
    dev: bool,
}

fn is_loopback(url: &Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
}

fn is_bare_origin(url: &Url) -> bool {
    url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some()
}

impl Platform {
    pub fn parse(text: &str) -> Result<Self, String> {
        let base = Url::parse(text).map_err(|_| "not_a_url".to_owned())?;
        if !is_bare_origin(&base) {
            return Err("not_an_origin".to_owned());
        }
        match base.scheme() {
            "https" => Ok(Self { base, dev: false }),
            "http" if is_loopback(&base) => Ok(Self { base, dev: true }),
            _ => Err("not_https".to_owned()),
        }
    }

    #[cfg(test)]
    pub fn assume(base: Url, dev: bool) -> Self {
        Self { base, dev }
    }

    pub fn is_dev(&self) -> bool {
        self.dev
    }

    pub fn origin(&self) -> String {
        self.base.origin().ascii_serialization()
    }

    pub fn base(&self) -> &Url {
        &self.base
    }

    pub fn owns(&self, url: &Url) -> bool {
        url.origin() == self.base.origin()
    }

    pub fn join(&self, path: &str) -> Result<Url, String> {
        let shaped = path.starts_with('/') && !path.starts_with("//") && !path.contains('\\');
        let joined = shaped
            .then(|| self.base.join(path).ok())
            .flatten()
            .filter(|url| self.owns(url));
        joined.ok_or_else(|| "not_a_platform_path".to_owned())
    }
}

#[cfg(test)]
#[path = "origin_tests.rs"]
mod tests;
