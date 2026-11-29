use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use reqwest::{Client, RequestBuilder, Url, redirect::Policy};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::{
    config::{Config, PRIMARY_IP_URL, valid_id},
    logging::Level::Warn,
};

pub struct Ddns {
    ip_client: Client,
    cloudflare: Client,
    config: Config,
    setup: Option<CloudflareSetup>,
}

pub struct CloudflareSetup {
    pub zone_id: String,
    pub domains: Vec<String>,
    pub token: String,
    records_url: Url,
}

impl CloudflareSetup {
    pub fn new(zone_id: String, domains: Vec<String>, token: String) -> Result<Self> {
        ensure!(valid_id(&zone_id), "zone_id 必须为 32 位十六进制");
        let records_url = Url::parse(&format!(
            "https://api.cloudflare.com/client/v4/zones/{zone_id}/dns_records"
        ))?;
        Ok(Self {
            zone_id,
            domains,
            token,
            records_url,
        })
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Created,
    Updated,
    Unchanged,
}

#[derive(Deserialize)]
struct Envelope<T> {
    success: bool,
    result: Option<T>,
    result_info: Option<Page>,
    #[serde(default)]
    errors: Vec<ApiError>,
}

#[derive(Deserialize)]
struct ApiError {
    code: u32,
}

#[derive(Deserialize)]
struct Page {
    cursor: Option<String>,
}

#[derive(Deserialize)]
struct Zone {
    id: String,
}

#[derive(Deserialize)]
struct Record {
    id: String,
    content: Ipv4Addr,
}

impl Ddns {
    pub fn new(config: Config, cloudflare_token: Option<String>) -> Result<Self> {
        let ip_client = Self::http_client()
            .local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(5))
            .build()?;
        let cloudflare = Self::http_client().build()?;
        let setup = cloudflare_token
            .map(|token| {
                CloudflareSetup::new(config.zone_id.clone(), config.domains.clone(), token)
            })
            .transpose()?;
        Ok(Self {
            ip_client,
            cloudflare,
            config,
            setup,
        })
    }

    fn http_client() -> reqwest::ClientBuilder {
        Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
    }

    pub fn config(&self) -> &Config {
        &self.config
    }

    pub fn is_configured(&self) -> bool {
        self.setup.is_some()
    }

    pub fn domains(&self) -> &[String] {
        &self.config.domains
    }

    pub async fn public_ipv4(&self) -> Result<Ipv4Addr> {
        let endpoints = std::iter::once(PRIMARY_IP_URL)
            .chain(self.config.ip_urls.iter().map(String::as_str))
            .collect::<Vec<_>>();
        self.first_public_ipv4(&endpoints).await
    }

    async fn first_public_ipv4(&self, endpoints: &[&str]) -> Result<Ipv4Addr> {
        for endpoint in endpoints {
            match self.ip_from(endpoint).await {
                Ok(ip) => return Ok(ip),
                Err(error) => {
                    let url = Url::parse(endpoint).ok();
                    let host = url.as_ref().and_then(Url::host_str).unwrap_or("未知主机");
                    Warn.log(format_args!("IPv4 来源 {host}: {error:#}"));
                }
            }
        }
        anyhow::bail!("公网 IPv4 获取失败，首选和备用地址均不可用");
    }

    async fn ip_from(&self, endpoint: &str) -> Result<Ipv4Addr> {
        let mut response = self
            .ip_client
            .get(endpoint)
            .send()
            .await
            .map_err(reqwest::Error::without_url)?;
        ensure!(
            response.status().is_success(),
            "IP 来源 HTTP {}",
            response.status().as_u16()
        );
        let mut body = Vec::with_capacity(128);
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(reqwest::Error::without_url)?
        {
            ensure!(body.len() + chunk.len() <= 4096, "IP 响应过长");
            body.extend_from_slice(&chunk);
        }
        let ip = parse_ipv4(&body)?;
        ensure!(public_ipv4(ip), "IP 来源返回了保留地址");
        Ok(ip)
    }

    pub async fn discover_setup(
        &self,
        domains: Vec<String>,
        token: String,
    ) -> Result<CloudflareSetup> {
        let mut cache = HashMap::<&str, Option<String>>::new();
        let mut zone_id = None;
        for domain in &domains {
            let mut candidate = domain.as_str();
            let id = loop {
                if !candidate.contains('.') {
                    anyhow::bail!("未找到 {domain} 对应的 Cloudflare Zone");
                }
                let id = match cache.get(candidate) {
                    Some(id) => id.clone(),
                    None => {
                        let id = self.zone_id_by_name(candidate, &token).await?;
                        cache.insert(candidate, id.clone());
                        id
                    }
                };
                if let Some(id) = id {
                    break id;
                }
                candidate = candidate.split_once('.').context("域名格式无效")?.1;
            };
            ensure!(
                zone_id.as_ref().is_none_or(|configured| configured == &id),
                "所有同步域名必须属于同一个 Cloudflare Zone"
            );
            zone_id = Some(id);
        }
        let setup = CloudflareSetup::new(zone_id.context("缺少同步域名")?, domains, token)?;
        self.validate_cloudflare_token(&setup).await?;
        Ok(setup)
    }

    async fn zone_id_by_name(&self, name: &str, token: &str) -> Result<Option<String>> {
        let request = self
            .cloudflare
            .get("https://api.cloudflare.com/client/v4/zones")
            .query(&[("name", name)]);
        let zones = Self::send::<Vec<Zone>>(request, token)
            .await
            .context("查询 Cloudflare Zone 失败")?
            .result
            .context("Cloudflare 缺少 Zone 列表")?;
        match zones.as_slice() {
            [] => Ok(None),
            [zone] => Ok(Some(zone.id.clone())),
            _ => anyhow::bail!("找到多个名为 {name} 的 Cloudflare Zone"),
        }
    }

    async fn validate_cloudflare_token(&self, setup: &CloudflareSetup) -> Result<()> {
        let request = self
            .cloudflare
            .get(setup.records_url.clone())
            .query(&[("type", "A"), ("per_page", "2")]);
        let response = Self::send::<Vec<Record>>(request, &setup.token).await?;
        response.result.context("Cloudflare 缺少记录列表")?;
        Ok(())
    }

    pub async fn sync_record(&self, name: &str, ip: Ipv4Addr) -> Result<Outcome> {
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        let response = self
            .request::<Vec<Record>>(self.cloudflare.get(setup.records_url.clone()).query(&[
                ("type", "A"),
                ("name.exact", name),
                ("per_page", "2"),
                ("cursor", ""),
            ]))
            .await
            .context("查询 A 记录失败")?;
        let records = response.result.context("Cloudflare 缺少记录列表")?;
        // An additional filtered page means we cannot select a unique record.
        let has_next_page = response
            .result_info
            .and_then(|page| page.cursor)
            .is_some_and(|cursor| !cursor.is_empty());
        ensure!(!has_next_page, "存在多条同名 A 记录，无法确定应更新哪一条");

        match records.as_slice() {
            [] => {
                self.request::<Value>(self.cloudflare.post(setup.records_url.clone()).json(
                    &json!({
                        "type": "A", "name": name, "content": ip, "ttl": 1, "proxied": false
                    }),
                ))
                .await
                .context("创建 A 记录失败")?;
                Ok(Outcome::Created)
            }
            [record] if record.content == ip => Ok(Outcome::Unchanged),
            [record] => {
                ensure!(valid_id(&record.id), "Cloudflare 返回无效记录 ID");
                let mut url = setup.records_url.clone();
                url.path_segments_mut()
                    .map_err(|()| anyhow::anyhow!("记录 API URL 无效"))?
                    .push(&record.id);
                self.request::<Value>(self.cloudflare.patch(url).json(&json!({ "content": ip })))
                    .await
                    .context("更新 A 记录失败")?;
                Ok(Outcome::Updated)
            }
            _ => anyhow::bail!("存在多条同名 A 记录，无法确定应更新哪一条"),
        }
    }

    async fn request<T: DeserializeOwned>(&self, request: RequestBuilder) -> Result<Envelope<T>> {
        let token = self.setup.as_ref().context("Cloudflare Token 尚未配置")?;
        Self::send(request, &token.token).await
    }

    async fn send<T: DeserializeOwned>(
        request: RequestBuilder,
        token: &str,
    ) -> Result<Envelope<T>> {
        let response = request
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("无法连接 Cloudflare API"))?;
        let status = response.status();
        if !status.is_success() {
            let errors = response.json::<Envelope<Value>>().await.ok();
            anyhow::bail!(
                "{}",
                cloudflare_error(
                    status,
                    errors
                        .as_ref()
                        .map(|body| body.errors.as_slice())
                        .unwrap_or_default()
                )
            );
        }
        let envelope: Envelope<T> = response.json().await.context("Cloudflare 响应格式无效")?;
        ensure!(
            envelope.success,
            "{}",
            cloudflare_error(status, &envelope.errors)
        );
        Ok(envelope)
    }
}

fn cloudflare_error(status: reqwest::StatusCode, errors: &[ApiError]) -> String {
    let status = status.as_u16();
    match errors.first() {
        Some(error) => format!("Cloudflare HTTP {status}，错误码 {}", error.code),
        None => format!("Cloudflare 请求失败（HTTP {status}）"),
    }
}

fn parse_ipv4(body: &[u8]) -> Result<Ipv4Addr> {
    if let Ok(ip) = std::str::from_utf8(body)?.trim().parse() {
        return Ok(ip);
    }
    let value: Value = serde_json::from_slice(body)?;
    ensure!(
        value.get("status").and_then(Value::as_bool) != Some(false),
        "IP 来源报告失败"
    );
    let ip = value
        .pointer("/data/ip")
        .or_else(|| value.get("ip"))
        .and_then(Value::as_str)
        .context("IP 响应缺少地址")?;
    Ok(ip.parse()?)
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    !matches!(
        ip.octets(),
        [0 | 10 | 127 | 224..=255, ..]
            | [100, 64..=127, ..]
            | [169, 254, ..]
            | [172, 16..=31, ..]
            | [192, 168, ..]
            | [192, 0, 0 | 2, _]
            | [192, 88, 99, _]
            | [198, 18 | 19, ..]
            | [198, 51, 100, _]
            | [203, 0, 113, _]
    )
}
