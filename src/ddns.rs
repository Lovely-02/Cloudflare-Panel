use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use reqwest::{Client, Method, RequestBuilder, Url, multipart, redirect::Policy};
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

#[derive(Clone, Copy, Deserialize, Serialize)]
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
    total_count: Option<usize>,
    per_page: Option<u32>,
}

#[derive(Deserialize)]
struct Zone {
    id: String,
}

#[derive(Deserialize)]
struct Record {
    id: String,
    #[serde(flatten)]
    details: RecordDetails,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub(crate) struct RecordDetails {
    pub(crate) content: Ipv4Addr,
    ttl: u32,
    proxied: bool,
}

#[derive(Deserialize)]
struct ZoneAccount {
    account: Zone,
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

    pub(crate) async fn ip_from(&self, endpoint: &str) -> Result<Ipv4Addr> {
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

    pub(crate) async fn check_zone_access(&self) -> Result<()> {
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        self.validate_cloudflare_token(setup).await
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

    pub(crate) async fn sync_record(
        &self,
        name: &str,
        ip: Ipv4Addr,
        details: &mut Option<RecordDetails>,
    ) -> Result<Outcome> {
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
                let request = self.cloudflare.post(setup.records_url.clone()).json(&json!({
                    "type": "A", "name": name, "content": ip, "ttl": 1, "proxied": false
                }));
                let response = self
                    .request::<RecordDetails>(request)
                    .await
                    .context("创建 A 记录失败")?;
                *details = Some(response.result.context("Cloudflare 缺少已创建的 A 记录")?);
                Ok(Outcome::Created)
            }
            [record] => {
                *details = Some(record.details);
                if record.details.content == ip {
                    return Ok(Outcome::Unchanged);
                }
                ensure!(valid_id(&record.id), "Cloudflare 返回无效记录 ID");
                let url = self.dns_url(Some(&record.id))?;
                let request = self.cloudflare.patch(url).json(&json!({ "content": ip }));
                let response = self
                    .request::<RecordDetails>(request)
                    .await
                    .context("更新 A 记录失败")?;
                *details = Some(response.result.context("Cloudflare 缺少已更新的 A 记录")?);
                Ok(Outcome::Updated)
            }
            _ => anyhow::bail!("存在多条同名 A 记录，无法确定应更新哪一条"),
        }
    }

    fn dns_url(&self, suffix: Option<&str>) -> Result<Url> {
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        let mut url = setup.records_url.clone();
        if let Some(suffix) = suffix {
            url.path_segments_mut()
                .map_err(|()| anyhow::anyhow!("记录 API URL 无效"))?
                .push(suffix);
        }
        Ok(url)
    }

    pub async fn dns_records(&self) -> Result<Vec<Value>> {
        let url = self.dns_url(None)?;
        let mut records = Vec::new();
        let mut seen = HashSet::new();
        let mut cursor = String::new();
        loop {
            let response = self
                .request::<Vec<Value>>(
                    self.cloudflare
                        .get(url.clone())
                        .query(&[("per_page", "1000"), ("cursor", &cursor)]),
                )
                .await?;
            records.extend(response.result.context("Cloudflare 缺少记录列表")?);
            let Some(next) = response
                .result_info
                .and_then(|info| info.cursor)
                .filter(|next| !next.is_empty())
            else {
                return Ok(records);
            };
            ensure!(seen.insert(next.clone()), "Cloudflare 返回重复的分页游标");
            cursor = next;
        }
    }

    pub async fn dns_usage(&self) -> Result<Option<Value>> {
        let request = self.cloudflare.get(self.dns_url(Some("usage"))?);
        Ok(self.request::<Value>(request).await?.result)
    }

    pub async fn write_dns_record(
        &self,
        method: Method,
        suffix: Option<&str>,
        payload: &Value,
    ) -> Result<Value> {
        let request = self
            .cloudflare
            .request(method, self.dns_url(suffix)?)
            .json(payload);
        Ok(self
            .request::<Value>(request)
            .await?
            .result
            .unwrap_or(Value::Null))
    }

    pub async fn import_dns(&self, bytes: Vec<u8>, proxied: Option<bool>) -> Result<Value> {
        let file = multipart::Part::bytes(bytes).file_name("dns.zone");
        let mut form = multipart::Form::new().part("file", file);
        if let Some(proxied) = proxied {
            form = form.text("proxied", proxied.to_string());
        }
        let request = self
            .cloudflare
            .post(self.dns_url(Some("import"))?)
            .multipart(form);
        self.request::<Value>(request)
            .await?
            .result
            .context("Cloudflare 缺少导入结果")
    }

    pub async fn export_dns(&self) -> Result<String> {
        let url = self.dns_url(Some("export"))?;
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        let response = self
            .cloudflare
            .get(url)
            .bearer_auth(&setup.token)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("无法连接 Cloudflare API"))?;
        let status = response.status();
        ensure!(status.is_success(), "{}", cloudflare_error(status, &[]));
        response
            .text()
            .await
            .context("读取 Cloudflare 区域文件失败")
    }

    pub async fn tunnel_account(&self) -> Result<String> {
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        let url = format!(
            "https://api.cloudflare.com/client/v4/zones/{}",
            setup.zone_id
        );
        let zone = self
            .request::<ZoneAccount>(self.cloudflare.get(url))
            .await
            .context("无法读取 Zone 所属账户，请检查 Zone 读取权限")?
            .result
            .context("Cloudflare 缺少 Zone 账户信息")?;
        ensure!(valid_id(&zone.account.id), "Cloudflare 返回无效的账户 ID");
        Ok(zone.account.id)
    }

    pub async fn tunnels(&self, account: &str) -> Result<Vec<Value>> {
        let url = Self::tunnel_url(account, &[])?;
        let mut tunnels = Vec::new();
        let mut page = 1u32;
        let page_size = 100u32;
        loop {
            let request = self.cloudflare.get(url.clone()).query(&[
                ("is_deleted", "false"),
                ("per_page", &page_size.to_string()),
                ("page", &page.to_string()),
            ]);
            let response = self.request::<Vec<Value>>(request).await?;
            let batch = response.result.context("Cloudflare 缺少隧道列表")?;
            let count = batch.len();
            tunnels.extend(batch);
            let info = response.result_info;
            let per_page = info
                .as_ref()
                .and_then(|info| info.per_page)
                .unwrap_or(page_size);
            let reached_end = info
                .and_then(|info| info.total_count)
                .map_or(count < per_page as usize, |total| tunnels.len() >= total);
            if count == 0 || reached_end {
                return Ok(tunnels);
            }
            page += 1;
        }
    }

    pub async fn tunnel_action(
        &self,
        account: &str,
        method: Method,
        path: &[&str],
        payload: Option<Value>,
    ) -> Result<Value> {
        let mut request = self
            .cloudflare
            .request(method, Self::tunnel_url(account, path)?);
        if let Some(payload) = payload {
            request = request.json(&payload);
        }
        let response = self.request::<Value>(request).await?;
        Ok(response.result.unwrap_or(Value::Null))
    }

    fn tunnel_url(account: &str, path: &[&str]) -> Result<Url> {
        ensure!(valid_id(account), "账户 ID 无效");
        let mut url = Url::parse(&format!(
            "https://api.cloudflare.com/client/v4/accounts/{account}/cfd_tunnel"
        ))?;
        url.path_segments_mut()
            .map_err(|()| anyhow::anyhow!("隧道 API URL 无效"))?
            .extend(path);
        Ok(url)
    }

    pub async fn cloudflare_request(
        &self,
        method: Method,
        scope: &str,
        id: &str,
        path: &str,
        query: &str,
        payload: Option<Value>,
    ) -> Result<(u16, Value)> {
        let setup = self.setup.as_ref().context("Cloudflare 尚未配置")?;
        ensure!(valid_id(id), "Cloudflare 资源 ID 无效");
        let mut url = Url::parse(&format!(
            "https://api.cloudflare.com/client/v4/{scope}/{id}"
        ))?;
        if !path.is_empty() {
            url.path_segments_mut()
                .map_err(|()| anyhow::anyhow!("Cloudflare API URL 无效"))?
                .extend(path.split('/'));
        }
        if !query.is_empty() {
            url.set_query(Some(query));
        }
        let mut request = self
            .cloudflare
            .request(method, url)
            .bearer_auth(&setup.token);
        if let Some(payload) = payload {
            request = request.json(&payload);
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("无法连接 Cloudflare API"))?;
        let status = response.status().as_u16();
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(reqwest::Error::without_url)?
        {
            ensure!(
                bytes.len() + chunk.len() <= 4 * 1024 * 1024,
                "Cloudflare 响应超过 4 MiB，请缩小查询范围或使用分页"
            );
            bytes.extend_from_slice(&chunk);
        }
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        };
        Ok((status, body))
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
