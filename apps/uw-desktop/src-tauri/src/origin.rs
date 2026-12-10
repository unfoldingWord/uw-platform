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

pub const DEFAULT_ACCESS_TEAM: &str = "https://unfoldingword.cloudflareaccess.com";
pub const DEFAULT_IDP_HOSTS: &str = "accounts.google.com";

pub fn build_access_team() -> &'static str {
    option_env!("UW_DESKTOP_ACCESS_TEAM").unwrap_or(DEFAULT_ACCESS_TEAM)
}

pub fn build_idp_hosts() -> &'static str {
    option_env!("UW_DESKTOP_IDP_HOSTS").unwrap_or(DEFAULT_IDP_HOSTS)
}

#[derive(Clone, Debug, Default)]
pub struct SignInHosts {
    team: Option<Url>,
    idps: Vec<String>,
}

fn team_origin(text: &str) -> Result<Url, String> {
    let team = Url::parse(text).map_err(|_| "team_not_a_url".to_owned())?;
    let wild = team.host_str().is_some_and(|host| host.contains('*'));
    if team.scheme() != "https" || !is_bare_origin(&team) || wild {
        return Err("team_not_an_https_origin".to_owned());
    }
    Ok(team)
}

fn idp_host(text: &str) -> Result<String, String> {
    let host = text.trim();
    let parsed = Url::parse(&format!("https://{host}/")).ok();
    let exact = parsed.is_some_and(|url| url.host_str() == Some(host) && url.port().is_none());
    if exact && !host.is_empty() && !host.contains('*') {
        Ok(host.to_owned())
    } else {
        Err("idp_not_a_host".to_owned())
    }
}

fn on_https_default_port(url: &Url) -> bool {
    url.scheme() == "https" && url.port().is_none()
}

impl SignInHosts {
    pub fn parse(platform: &Platform, team: &str, idps: &str) -> Result<Self, String> {
        if platform.is_dev() {
            return Ok(Self::default());
        }
        let team = team_origin(team)?;
        let idps = idps.split(',').map(idp_host).collect::<Result<_, _>>()?;
        Ok(Self {
            team: Some(team),
            idps,
        })
    }

    pub fn is_team(&self, url: &Url) -> bool {
        self.team
            .as_ref()
            .is_some_and(|team| team.origin() == url.origin() && on_https_default_port(url))
    }

    pub fn is_idp(&self, url: &Url) -> bool {
        let host = url.host_str().unwrap_or_default();
        on_https_default_port(url) && self.idps.iter().any(|idp| idp == host)
    }
}

#[cfg(test)]
#[path = "origin_tests.rs"]
mod tests;
