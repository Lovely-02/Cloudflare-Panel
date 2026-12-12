use std::{path::Path, sync::Arc, time::Duration};

use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;

use crate::{
    App, AuthenticatedAdmin,
    config::{self, Config, Settings},
    credentials,
    ddns::{CloudflareSetup, Ddns},
    logging::Level::{Error, Info, Warn},
};

pub(crate) fn routes() -> Router<Arc<App>> {
    Router::new()
        .route(
            "/api/settings",
            get(settings_endpoint)
                .put(save_settings_endpoint)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/cloudflare-token",
            post(cloudflare_token_endpoint).layer(DefaultBodyLimit::max(8192)),
        )
}

#[derive(Deserialize)]
struct CloudflareTokenInput {
    domains: Vec<String>,
    token: String,
}

async fn cloudflare_token_endpoint(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Json(mut input): Json<CloudflareTokenInput>,
) -> StatusCode {
    let token = input.token.trim();
    if !credentials::valid_cloudflare_token(token)
        || config::normalize_domains(&mut input.domains).is_err()
    {
        return StatusCode::BAD_REQUEST;
    }
    input.domains.sort_unstable();
    input.domains.dedup();
    // Saving and activating the credential must finish even if the browser disconnects.
    let tasks = app.tasks.clone();
    tasks
        .spawn(app.configure_cloudflare(admin, input.domains, token.to_owned()))
        .await
        .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
}

impl App {
    async fn configure_cloudflare(
        self: Arc<Self>,
        admin: AuthenticatedAdmin,
        domains: Vec<String>,
        token: String,
    ) -> StatusCode {
        let _write = self.settings_write.lock().await;
        if admin.0 != self.admin_auth.lock().await.stored_hash() {
            return StatusCode::UNAUTHORIZED;
        }
        let ddns = Arc::clone(&self.ddns.borrow());
        if ddns.is_configured() {
            return StatusCode::CONFLICT;
        }
        let setup = match discover_setup(&ddns, domains, token).await {
            Ok(setup) => setup,
            Err((status, _)) => return status,
        };
        let mut config = ddns.config().clone();
        config.zone_id.clone_from(&setup.zone_id);
        config.domains.clone_from(&setup.domains);
        let runtime = match Ddns::new(config, Some(setup.token.clone())) {
            Ok(runtime) => runtime,
            Err(error) => return settings_io_error(error).0,
        };
        let app = Arc::clone(&self);
        let saved = tokio::task::spawn_blocking(move || {
            credentials::save_cloudflare(
                &app.config_path,
                &app.key_path,
                &setup.token,
                Some((&setup.zone_id, &setup.domains)),
            )
        })
        .await;
        match saved {
            Ok(Ok(true)) => self.apply_runtime(runtime, None).await,
            Ok(Ok(false)) => return StatusCode::CONFLICT,
            Ok(Err(error)) => {
                Error.log(format_args!("无法保存 Cloudflare Token: {error:#}"));
                return StatusCode::INTERNAL_SERVER_ERROR;
            }
            Err(error) => {
                Error.log(format_args!("Cloudflare Token 保存任务失败: {error}"));
                return StatusCode::INTERNAL_SERVER_ERROR;
            }
        }
        Info.log(format_args!("已通过面板加密保存 Cloudflare API Token"));
        StatusCode::NO_CONTENT
    }
}

#[derive(Serialize)]
struct SettingsOutput {
    #[serde(flatten)]
    settings: Settings,
    has_cloudflare_token: bool,
    zone_id: String,
    has_webhook_url: bool,
    webhook_failure_threshold: u32,
}

#[derive(Deserialize)]
struct SettingsInput {
    #[serde(flatten)]
    settings: Settings,
    cloudflare_token: Option<String>,
    #[serde(default)]
    clear_cloudflare_token: bool,
    zone_id: Option<String>,
    webhook_url: Option<String>,
    #[serde(default)]
    clear_webhook_url: bool,
    webhook_failure_threshold: Option<u32>,
}

#[derive(Serialize)]
struct SettingsError {
    message: String,
}

type SettingsFailure = (StatusCode, Json<SettingsError>);

fn settings_failure(status: StatusCode, message: impl Into<String>) -> SettingsFailure {
    (
        status,
        Json(SettingsError {
            message: message.into(),
        }),
    )
}

fn settings_io_error(error: impl std::fmt::Display) -> SettingsFailure {
    Error.log(format_args!("配置操作失败: {error}"));
    settings_failure(
        StatusCode::INTERNAL_SERVER_ERROR,
        "无法读取或保存配置，请检查服务日志。",
    )
}

async fn read_config(path: &Path) -> Result<Config, SettingsFailure> {
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || Config::read_or_create(&path))
        .await
        .map_err(settings_io_error)?
        .map_err(settings_io_error)
}

async fn discover_setup(
    ddns: &Ddns,
    domains: Vec<String>,
    token: String,
) -> Result<CloudflareSetup, SettingsFailure> {
    match tokio::time::timeout(Duration::from_secs(30), ddns.discover_setup(domains, token)).await {
        Ok(Ok(setup)) => Ok(setup),
        Ok(Err(error)) => {
            Warn.log(format_args!("Cloudflare 配置验证失败: {error:#}"));
            Err(settings_failure(
                StatusCode::UNPROCESSABLE_ENTITY,
                "无法验证域名所属的 Cloudflare Zone，请检查域名和 Token 的 Zone 读取及 DNS 编辑权限。",
            ))
        }
        Err(_) => Err(settings_failure(
            StatusCode::GATEWAY_TIMEOUT,
            "查询 Cloudflare 超时，请稍后重试。",
        )),
    }
}

struct SettingsChange {
    candidate: Config,
    new_token: Option<String>,
    explicit_zone: bool,
}

impl SettingsInput {
    fn prepare(self, current: &Config) -> Result<SettingsChange, SettingsFailure> {
        let new_token = self
            .cloudflare_token
            .as_deref()
            .map(str::trim)
            .filter(|token| !token.is_empty());
        if new_token.is_some_and(|token| {
            !credentials::valid_cloudflare_token(token) || self.clear_cloudflare_token
        }) {
            return Err(settings_failure(
                StatusCode::BAD_REQUEST,
                "Cloudflare Token 格式或操作无效。",
            ));
        }

        let mut candidate = current.clone();
        self.settings.apply(&mut candidate);
        let explicit_zone = self.zone_id.is_some();
        if let Some(zone) = self.zone_id {
            candidate.zone_id = zone.trim().to_ascii_lowercase();
        }
        let webhook = self
            .webhook_url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty());
        if self.clear_webhook_url && webhook.is_some() {
            return Err(settings_failure(
                StatusCode::BAD_REQUEST,
                "请只选择更换或移除 Webhook 地址。",
            ));
        }
        if self.clear_webhook_url {
            candidate.webhook_url = None;
        } else if let Some(url) = webhook {
            candidate.webhook_url = Some(url.to_owned());
        }
        if let Some(threshold) = self.webhook_failure_threshold {
            candidate.webhook_failure_threshold = threshold;
        }
        candidate
            .validate()
            .map_err(|error| settings_failure(StatusCode::BAD_REQUEST, error.to_string()))?;

        if self.clear_cloudflare_token {
            candidate.cloudflare_token.clear();
            if !explicit_zone {
                candidate.zone_id.clear();
            }
        }

        Ok(SettingsChange {
            candidate,
            new_token: new_token.map(str::to_owned),
            explicit_zone,
        })
    }
}

impl SettingsChange {
    async fn resolve_token(
        &mut self,
        current: &Config,
        live: &Ddns,
        key_path: &Path,
    ) -> Result<Option<String>, SettingsFailure> {
        let candidate = &mut self.candidate;
        if candidate.domains.is_empty() {
            return Ok(None);
        }
        let token = if let Some(token) = &self.new_token {
            token.clone()
        } else if candidate.cloudflare_token.is_empty() {
            return Ok(None);
        } else {
            let stored = candidate.cloudflare_token.clone();
            let path = key_path.to_owned();
            tokio::task::spawn_blocking(move || credentials::decrypt_cloudflare(&stored, &path))
                .await
                .map_err(settings_io_error)?
                .map_err(settings_io_error)?
        };
        if self.new_token.is_some()
            || candidate.domains != current.domains
            || candidate.zone_id != current.zone_id
            || candidate.zone_id.is_empty()
        {
            let setup = discover_setup(live, candidate.domains.clone(), token).await?;
            if self.explicit_zone
                && !candidate.zone_id.is_empty()
                && candidate.zone_id != setup.zone_id
            {
                return Err(settings_failure(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "填写的 Zone ID 与同步域名所属的 Zone 不一致。",
                ));
            }
            candidate.zone_id = setup.zone_id;
            return Ok(Some(setup.token));
        }
        Ok(Some(token))
    }
}

async fn settings_endpoint(
    State(app): State<Arc<App>>,
) -> Result<Json<SettingsOutput>, SettingsFailure> {
    let _write = app.settings_write.lock().await;
    let config = read_config(&app.config_path).await?;
    Ok(Json(SettingsOutput {
        settings: Settings::from(&config),
        has_cloudflare_token: !config.cloudflare_token.is_empty(),
        zone_id: config.zone_id,
        has_webhook_url: config.webhook_url.is_some(),
        webhook_failure_threshold: config.webhook_failure_threshold,
    }))
}

async fn save_settings_endpoint(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Json(input): Json<SettingsInput>,
) -> Result<StatusCode, SettingsFailure> {
    let tasks = app.tasks.clone();
    tasks
        .spawn(save_settings(app, admin, input))
        .await
        .map_err(settings_io_error)?
}

async fn save_settings(
    app: Arc<App>,
    admin: AuthenticatedAdmin,
    input: SettingsInput,
) -> Result<StatusCode, SettingsFailure> {
    let _write = app.settings_write.lock().await;
    let live = Arc::clone(&app.ddns.borrow());
    let current = read_config(&app.config_path).await?;
    if admin.0 != current.admin_token {
        return Err(settings_failure(
            StatusCode::UNAUTHORIZED,
            "管理员密钥已更换，请重新登录。",
        ));
    }

    let mut change = input.prepare(&current)?;
    let configured_token = change.resolve_token(&current, &live, &app.key_path).await?;
    let SettingsChange {
        candidate,
        new_token,
        ..
    } = change;
    let listener = if candidate.bind() != live.config().bind() {
        let address = candidate.bind();
        Some(TcpListener::bind(address).await.map_err(|error| {
            Warn.log(format_args!("无法监听新地址 {address}: {error}"));
            settings_failure(
                StatusCode::CONFLICT,
                format!("无法监听 {address}，请检查地址或端口是否已被占用。"),
            )
        })?)
    } else {
        None
    };
    let mut runtime_config = candidate.clone();
    runtime_config.admin_token.clear();
    let runtime = Ddns::new(runtime_config, configured_token).map_err(settings_io_error)?;
    let path = app.config_path.clone();
    let key_path = app.key_path.clone();
    let saved = tokio::task::spawn_blocking(move || {
        credentials::save_settings(&path, &key_path, &current, candidate, new_token.as_deref())
    })
    .await
    .map_err(settings_io_error)?
    .map_err(settings_io_error)?;
    if !saved {
        return Err(settings_failure(
            StatusCode::CONFLICT,
            "配置已被其他操作修改，请重新加载后保存。",
        ));
    }
    app.apply_runtime(runtime, listener).await;
    Info.log(format_args!("已通过面板保存并应用配置"));
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::{Config, Settings, SettingsInput, StatusCode};

    fn existing_settings() -> (Config, SettingsInput) {
        let mut config: Config = toml::from_str(include_str!("../config.example.toml")).unwrap();
        config.cloudflare_token = "stored".to_owned();
        config.zone_id = "a".repeat(32);
        config.webhook_url = Some("https://example.com/notify".to_owned());
        let settings = serde_json::to_value(Settings::from(&config)).unwrap();
        (config, serde_json::from_value(settings).unwrap())
    }

    #[test]
    fn omitted_fields_survive_an_interval_change() {
        let (current, mut input) = existing_settings();
        input.settings.interval_seconds = 900;
        let update = input
            .prepare(&current)
            .unwrap_or_else(|(_, error)| panic!("{}", error.message));
        assert_eq!(update.candidate.interval_seconds, 900);
        assert_eq!(update.candidate.zone_id, current.zone_id);
        assert_eq!(update.candidate.cloudflare_token, current.cloudflare_token);
        assert_eq!(update.candidate.webhook_url, current.webhook_url);
        assert!(!update.explicit_zone);
        assert!(update.new_token.is_none());
    }

    #[test]
    fn removing_token_clears_only_an_implicit_zone() {
        for explicit in [false, true] {
            let (current, mut input) = existing_settings();
            input.clear_cloudflare_token = true;
            input.zone_id = explicit.then(|| "B".repeat(32));
            let update = input
                .prepare(&current)
                .unwrap_or_else(|(_, error)| panic!("{}", error.message));
            assert!(update.candidate.cloudflare_token.is_empty());
            assert_eq!(
                update.candidate.zone_id,
                if explicit {
                    "b".repeat(32)
                } else {
                    String::new()
                }
            );
        }
    }

    #[test]
    fn webhook_cannot_be_removed_and_replaced_together() {
        let (current, mut input) = existing_settings();
        input.clear_webhook_url = true;
        input.webhook_url = Some("https://example.com/other".to_owned());
        assert!(matches!(
            input.prepare(&current),
            Err((StatusCode::BAD_REQUEST, _))
        ));
    }
}
