use std::{
    fs,
    io::{ErrorKind, Write},
    net::{IpAddr, SocketAddr},
    path::Path,
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use ipnet::IpNet;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;

use crate::credentials;

pub const PRIMARY_IP_URL: &str = "https://apii.521002.xyz/ip";

#[derive(Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub host: IpAddr,
    pub port: u16,
    #[serde(default)]
    pub cloudflare_token: String,
    #[serde(deserialize_with = "deserialize_proxies")]
    pub trusted_proxies: Vec<IpNet>,
    pub domains: Vec<String>,
    pub admin_token: String,
    #[serde(default)]
    pub zone_id: String,
    pub interval_seconds: u64,
    pub ip_urls: Vec<String>,
    #[serde(default)]
    pub webhook_url: Option<String>,
    #[serde(default = "default_failure_threshold")]
    pub webhook_failure_threshold: u32,
}

fn default_failure_threshold() -> u32 {
    3
}

#[derive(Deserialize, Serialize)]
pub struct Settings {
    pub host: IpAddr,
    pub port: u16,
    #[serde(deserialize_with = "deserialize_proxies")]
    pub trusted_proxies: Vec<IpNet>,
    pub domains: Vec<String>,
    pub interval_seconds: u64,
    pub ip_urls: Vec<String>,
}

impl From<&Config> for Settings {
    fn from(config: &Config) -> Self {
        Self {
            host: config.host,
            port: config.port,
            trusted_proxies: config.trusted_proxies.clone(),
            domains: config.domains.clone(),
            interval_seconds: config.interval_seconds,
            ip_urls: config.ip_urls.clone(),
        }
    }
}

impl Settings {
    pub fn apply(self, config: &mut Config) {
        config.host = self.host;
        config.port = self.port;
        config.trusted_proxies = self.trusted_proxies;
        config.domains = self.domains;
        config.interval_seconds = self.interval_seconds;
        config.ip_urls = self.ip_urls;
    }
}

impl Config {
    pub fn read_or_create(path: &Path) -> Result<Self> {
        let input = match fs::read_to_string(path) {
            Ok(input) => input,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let template = include_str!("../config.example.toml");
                write_private(path, template.as_bytes(), false)
                    .with_context(|| format!("无法创建 {}", path.display()))?;
                template.to_owned()
            }
            Err(error) => return Err(error).context("无法读取配置文件"),
        };
        Self::parse(&input)
    }

    fn parse(input: &str) -> Result<Self> {
        let mut config: Self = toml::from_str(input).map_err(|error| {
            anyhow::anyhow!("config.toml 格式或字段无效，错误位置 {:?}", error.span())
        })?;
        ensure!(
            config.admin_token.is_empty() || credentials::valid_admin_hash(&config.admin_token),
            "admin_token 必须为空或为服务保存的管理员密钥哈希，请从配置中移除明文"
        );
        ensure!(
            config.cloudflare_token.is_empty()
                || credentials::is_encrypted(&config.cloudflare_token),
            "cloudflare_token 必须为空或由 set-cloudflare 生成，请从配置中移除明文"
        );
        config.webhook_url = config.webhook_url.filter(|url| !url.is_empty());
        Ok(config)
    }

    pub fn save_fields(path: &Path, fields: &[(&str, toml_edit::Value)]) -> Result<()> {
        let current = fs::read_to_string(path).context("无法读取配置文件")?;
        Self::parse(&current)?;
        let mut document = current
            .parse::<toml_edit::DocumentMut>()
            .map_err(|_| anyhow::anyhow!("无法编辑配置文件"))?;
        for (field, value) in fields {
            let mut replacement = value.clone();
            if let Some(current) = document.get(field).and_then(toml_edit::Item::as_value) {
                *replacement.decor_mut() = current.decor().clone();
            }
            document[field] = toml_edit::Item::Value(replacement);
        }
        write_private(path, document.to_string().as_bytes(), true).context("无法保存 config.toml")
    }

    pub fn save_settings(&self, path: &Path) -> Result<()> {
        let domains = self
            .domains
            .iter()
            .map(String::as_str)
            .collect::<toml_edit::Array>();
        let ip_urls = self
            .ip_urls
            .iter()
            .map(String::as_str)
            .collect::<toml_edit::Array>();
        let proxies = self
            .trusted_proxies
            .iter()
            .map(ToString::to_string)
            .collect::<toml_edit::Array>();
        Self::save_fields(
            path,
            &[
                ("host", self.host.to_string().into()),
                ("port", i64::from(self.port).into()),
                ("trusted_proxies", proxies.into()),
                ("domains", domains.into()),
                (
                    "interval_seconds",
                    i64::try_from(self.interval_seconds)?.into(),
                ),
                ("ip_urls", ip_urls.into()),
                ("zone_id", self.zone_id.as_str().into()),
                ("cloudflare_token", self.cloudflare_token.as_str().into()),
                (
                    "webhook_url",
                    self.webhook_url.as_deref().unwrap_or_default().into(),
                ),
                (
                    "webhook_failure_threshold",
                    i64::from(self.webhook_failure_threshold).into(),
                ),
            ],
        )
    }

    pub fn cloudflare_ready(&self) -> bool {
        !self.zone_id.is_empty() && !self.domains.is_empty() && !self.cloudflare_token.is_empty()
    }

    pub fn bind(&self) -> SocketAddr {
        SocketAddr::new(self.host, self.port)
    }

    pub fn interval(&self) -> Duration {
        Duration::from_secs(self.interval_seconds)
    }

    pub fn trusts_peer(&self, peer: IpAddr) -> bool {
        if self.trusted_proxies.is_empty() {
            return self.host.is_loopback() && peer.is_loopback();
        }
        let peer = match peer {
            IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(peer, IpAddr::V4),
            IpAddr::V4(_) => peer,
        };
        self.trusted_proxies
            .iter()
            .any(|network| network.contains(&peer))
    }

    pub fn validate(&mut self) -> Result<()> {
        ensure!(
            self.webhook_failure_threshold > 0,
            "webhook_failure_threshold 必须大于 0"
        );
        if let Some(value) = &self.webhook_url {
            let url = Url::parse(value).ok();
            ensure!(
                url.is_some_and(|url| url.scheme() == "https"
                    && url.host_str().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.fragment().is_none()),
                "webhook_url 必须为 HTTPS URL，且不能含登录凭据或片段"
            );
        }
        ensure!(self.port != 0, "port 必须为 1 至 65535");
        ensure!(
            self.host.is_loopback() || !self.trusted_proxies.is_empty(),
            "监听非回环地址时，必须在 trusted_proxies 中指定受信代理"
        );
        ensure!(
            self.trusted_proxies.iter().all(|net| net.prefix_len() != 0),
            "trusted_proxies 不接受全网地址"
        );
        if !self.zone_id.is_empty() {
            ensure!(valid_id(&self.zone_id), "zone_id 必须为 32 位十六进制");
        }
        if !self.domains.is_empty() {
            normalize_domains(&mut self.domains)?;
            self.domains.sort_unstable();
            self.domains.dedup();
        }
        ensure!(
            (60..=86400).contains(&self.interval_seconds),
            "同步间隔须在 60 至 86400 秒之间"
        );
        ensure!(self.ip_urls.len() <= 12, "ip_urls 最多配置 12 个备用地址");
        let mut urls = vec![PRIMARY_IP_URL.to_owned()];
        for (index, entry) in self.ip_urls.iter().enumerate() {
            let url = Url::parse(entry)
                .map_err(|_| anyhow::anyhow!("ip_urls 第 {} 项无效", index + 1))?;
            ensure!(
                url.scheme() == "https"
                    && url.host_str().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.fragment().is_none(),
                "ip_urls 第 {} 项必须为 HTTPS URL，并且不能包含登录凭据或片段",
                index + 1
            );
            let normalized = url.to_string();
            if !urls.contains(&normalized) {
                urls.push(normalized);
            }
        }
        self.ip_urls = urls.into_iter().skip(1).collect();
        Ok(())
    }
}

fn deserialize_proxies<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Vec<IpNet>, D::Error> {
    Vec::<String>::deserialize(input)?
        .iter()
        .map(|entry| {
            entry
                .parse::<IpNet>()
                .or_else(|_| entry.parse::<IpAddr>().map(IpNet::from))
                .map_err(|_| serde::de::Error::custom("trusted_proxies 须为 IP 地址或 CIDR"))
        })
        .collect()
}

pub fn write_private(path: &Path, contents: &[u8], replace: bool) -> Result<()> {
    let directory = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut temporary = NamedTempFile::new_in(directory)?;
    temporary.write_all(contents)?;
    temporary.as_file().sync_all()?;
    if replace {
        temporary.persist(path)?;
    } else {
        temporary.persist_noclobber(path)?;
    }
    Ok(())
}

pub fn normalize_domains(domains: &mut [String]) -> Result<()> {
    ensure!(
        (1..=20).contains(&domains.len()),
        "domains 需要填写 1 到 20 个域名"
    );
    for name in domains.iter_mut() {
        *name = name.trim().trim_end_matches('.').to_ascii_lowercase();
    }
    ensure!(
        domains.iter().all(|name| valid_hostname(name)),
        "domains 需要填写完整 ASCII 域名，国际化域名使用 Punycode"
    );
    Ok(())
}

fn valid_hostname(name: &str) -> bool {
    name.len() <= 253
        && name.contains('.')
        && name.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}
