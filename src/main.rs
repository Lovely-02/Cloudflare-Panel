mod admin_auth;
mod cloudflare_api;
mod config;
mod credentials;
mod database;
mod ddns;
mod diagnostics;
mod dns_api;
mod history;
mod logging;
mod panel;
mod tunnel_api;

use std::{
    env,
    future::IntoFuture,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::PathBuf,
    process::ExitCode,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::Result;
use axum::{
    Extension, Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Request, State, connect_info::Connected},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    serve::IncomingStream,
};
use futures_util::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{Mutex, Semaphore, mpsc, oneshot, watch},
    time::Instant,
};
use tokio_util::task::TaskTracker;

use admin_auth::{AdminAuth, Rejection};
use config::{Config, Settings};
use database::Database;
use ddns::{Ddns, Outcome, RecordDetails};
use logging::Level::{Error, Info, Warn};

const MAX_CONCURRENT_RECORDS: usize = 4;
const MAX_PENDING_ADMIN_CHECKS: usize = 16;

struct App {
    ddns: watch::Sender<Arc<Ddns>>,
    listener: mpsc::UnboundedSender<(TcpListener, SocketAddr)>,
    settings_write: Mutex<()>,
    tasks: TaskTracker,
    admin_auth: Arc<Mutex<AdminAuth>>,
    admin_checks: Arc<Semaphore>,
    status: Mutex<Status>,
    history: Arc<Mutex<history::History>>,
    config_path: PathBuf,
    key_path: PathBuf,
}

struct PanelListener {
    active: TcpListener,
    address: SocketAddr,
    updates: mpsc::UnboundedReceiver<(TcpListener, SocketAddr)>,
}

impl axum::serve::Listener for PanelListener {
    type Io = TcpStream;
    type Addr = PanelPeer;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            tokio::select! {
                biased;
                Some((listener, address)) = self.updates.recv() => {
                    self.active = listener;
                    self.address = address;
                }
                (connection, remote) = axum::serve::Listener::accept(&mut self.active) => {
                    return (connection, PanelPeer { remote, listener: self.address });
                }
            }
        }
    }

    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        Ok(PanelPeer {
            remote: self.address,
            listener: self.address,
        })
    }
}

#[derive(Clone, Copy, Debug)]
struct PanelPeer {
    remote: SocketAddr,
    listener: SocketAddr,
}

impl Connected<IncomingStream<'_, PanelListener>> for PanelPeer {
    fn connect_info(stream: IncomingStream<'_, PanelListener>) -> Self {
        *stream.remote_addr()
    }
}

#[derive(Clone, Serialize)]
struct Status {
    cloudflare_configured: bool,
    running: bool,
    checked_at: Option<u64>,
    ipv4: Option<Ipv4Addr>,
    error: Option<String>,
    interval_seconds: u64,
    records: Vec<RecordStatus>,
    #[serde(skip)]
    started: Option<Instant>,
}

#[derive(Clone, Deserialize, Serialize)]
struct RecordStatus {
    name: String,
    outcome: Option<Outcome>,
    error: Option<String>,
    details: Option<RecordDetails>,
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
        let setup = match tokio::time::timeout(
            Duration::from_secs(30),
            ddns.discover_setup(domains, token),
        )
        .await
        {
            Ok(Ok(setup)) => setup,
            Ok(Err(error)) => {
                Warn.log(format_args!("Cloudflare 配置验证失败: {error:#}"));
                return StatusCode::UNPROCESSABLE_ENTITY;
            }
            Err(_) => return StatusCode::GATEWAY_TIMEOUT,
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
            let saved = credentials::save_cloudflare(
                &app.config_path,
                &app.key_path,
                &setup.token,
                Some((&setup.zone_id, &setup.domains)),
            )?;
            Ok::<_, anyhow::Error>(saved)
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

    async fn apply_runtime(&self, ddns: Ddns, listener: Option<TcpListener>) {
        let mut status = self.status.lock().await;
        status.cloudflare_configured = ddns.is_configured();
        status.interval_seconds = ddns.config().interval().as_secs();
        status.running = false;
        status.started = None;
        status.checked_at = None;
        status.error = None;
        status.records = ddns
            .domains()
            .iter()
            .map(|name| RecordStatus {
                name: name.clone(),
                outcome: None,
                error: None,
                details: None,
            })
            .collect();
        let address = ddns.config().bind();
        self.ddns.send_replace(Arc::new(ddns));
        if let Some(listener) = listener {
            let _ = self.listener.send((listener, address));
        }
    }

    async fn schedule(self: Arc<Self>, mut updates: watch::Receiver<Arc<Ddns>>) {
        loop {
            let interval = updates.borrow_and_update().config().interval();
            self.start(false).await;
            tokio::select! {
                changed = updates.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                () = tokio::time::sleep(interval) => {}
            }
        }
    }

    async fn start(self: &Arc<Self>, manual: bool) -> StatusCode {
        let mut status = self.status.lock().await;
        if manual && !status.cloudflare_configured {
            return StatusCode::PRECONDITION_FAILED;
        }
        if status.running {
            return StatusCode::CONFLICT;
        }
        if status
            .started
            .is_some_and(|t| t.elapsed() < Duration::from_secs(30))
        {
            return StatusCode::TOO_MANY_REQUESTS;
        }
        status.started = Some(Instant::now());
        status.running = true;
        let app = Arc::clone(self);
        let mut updates = self.ddns.subscribe();
        let ddns = Arc::clone(&updates.borrow_and_update());
        self.tasks.spawn(async move {
            tokio::select! {
                biased;
                _ = updates.changed() => {}
                () = app.sync(&ddns, manual) => {}
            }
        });
        StatusCode::ACCEPTED
    }

    async fn sync(&self, ddns: &Arc<Ddns>, manual: bool) {
        let result = ddns.public_ipv4().await;
        let records = match &result {
            Ok(ip) if ddns.is_configured() => {
                let domains = ddns.domains();
                let mut records = stream::iter(0..domains.len())
                    .map(|index| async move {
                        (index, Self::sync_record(ddns, &domains[index], *ip).await)
                    })
                    .buffer_unordered(MAX_CONCURRENT_RECORDS)
                    .collect::<Vec<_>>()
                    .await;
                records.sort_unstable_by_key(|(index, _)| *index);
                Some(records.into_iter().map(|(_, record)| record).collect())
            }
            _ => None,
        };

        let history = if ddns.is_configured() {
            Some(Arc::clone(&self.history).lock_owned().await)
        } else {
            None
        };
        let mut status = self.status.lock().await;
        if !Arc::ptr_eq(&self.ddns.borrow(), ddns) {
            return;
        }
        status.checked_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|t| t.as_secs());
        match result {
            Ok(ip) => {
                status.ipv4 = Some(ip);
                status.error = None;
            }
            Err(error) => {
                Warn.log(format_args!("{error}"));
                status.ipv4 = None;
                status.error = Some(error.to_string());
            }
        }
        if let (Some(mut history), Some(checked_at)) = (history, status.checked_at) {
            let entry = history::Entry {
                checked_at,
                manual,
                ipv4: status.ipv4,
                error: status.error.clone(),
                records: records.clone().unwrap_or_else(|| {
                    ddns.domains()
                        .iter()
                        .map(|name| RecordStatus {
                            name: name.clone(),
                            outcome: None,
                            error: None,
                            details: None,
                        })
                        .collect()
                }),
            };
            let ddns = Arc::clone(ddns);
            self.tasks
                .spawn(async move { history.record(entry, ddns.config()).await });
        }
        if let Some(records) = records {
            status.records = records;
        }
        status.running = false;
    }

    async fn sync_record(ddns: &Ddns, name: &str, ip: Ipv4Addr) -> RecordStatus {
        let mut details = None;
        let (outcome, error) = match ddns.sync_record(name, ip, &mut details).await {
            Ok(outcome) => {
                match outcome {
                    Outcome::Created | Outcome::Updated => {
                        Info.log(format_args!("更新完成，已将 IP {ip} 更新到域名 {name}"));
                    }
                    Outcome::Unchanged => Info.log(format_args!("A 记录 {name} 无需更新")),
                }
                (Some(outcome), None)
            }
            Err(error) => {
                let error = format!("{error:#}");
                Warn.log(format_args!("A 记录 {name}: {error}"));
                (None, Some(error))
            }
        };
        RecordStatus {
            name: name.to_owned(),
            outcome,
            error,
            details,
        }
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            Error.log(format_args!("{error:#}"));
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<()> {
    let started_at = chrono::Local::now();
    let mut args = env::args_os().skip(1).peekable();
    let set_cloudflare = args.next_if(|arg| arg == "set-cloudflare").is_some();
    let path = args
        .next()
        .map_or_else(|| PathBuf::from("config.toml"), PathBuf::from);
    let key_path = args
        .next()
        .map_or_else(|| path.with_extension("key"), PathBuf::from);
    anyhow::ensure!(
        args.next().is_none(),
        "用法: cloudflare-panel [set-cloudflare] [config.toml] [cloudflare.key]"
    );
    if set_cloudflare {
        credentials::set_cloudflare(&path, &key_path)?;
        Info.log(format_args!("已加密保存 Cloudflare API Token"));
        return Ok(());
    }

    let (mut config, initial_key) = credentials::load_for_startup(&path)?;
    if let Some(token) = initial_key {
        Info.console(format_args!(
            "初始化管理员密钥（仅记录一次，首次登录后必须更换）: {token}"
        ));
    }
    let database = Database::open(&path)?;
    logging::init(database.clone());
    let cloudflare_token = if config.cloudflare_ready() {
        Some(credentials::decrypt_cloudflare(
            &config.cloudflare_token,
            &key_path,
        )?)
    } else {
        None
    };
    let address = config.bind();
    let interval = config.interval();
    let status = Status {
        cloudflare_configured: cloudflare_token.is_some(),
        running: false,
        checked_at: None,
        ipv4: None,
        error: None,
        interval_seconds: interval.as_secs(),
        started: None,
        records: config
            .domains
            .iter()
            .map(|name| RecordStatus {
                name: name.clone(),
                outcome: None,
                error: None,
                details: None,
            })
            .collect(),
    };
    let admin_hash = std::mem::take(&mut config.admin_token);
    let history = history::History::load(database.clone())?;
    let (ddns, updates) = watch::channel(Arc::new(Ddns::new(config, cloudflare_token)?));
    let (listener_updates, pending_listeners) = mpsc::unbounded_channel();
    let app = Arc::new(App {
        admin_auth: Arc::new(Mutex::new(AdminAuth::new(admin_hash, database))),
        admin_checks: Arc::new(Semaphore::new(MAX_PENDING_ADMIN_CHECKS)),
        ddns,
        listener: listener_updates,
        settings_write: Mutex::new(()),
        tasks: TaskTracker::new(),
        status: Mutex::new(status),
        history: Arc::new(Mutex::new(history)),
        config_path: path,
        key_path,
    });
    let listener = TcpListener::bind(address).await?;
    Info.log(format_args!("----^_^----"));
    Info.log(format_args!(
        "Cloudflare-Panel {}",
        env!("CARGO_PKG_VERSION")
    ));
    Info.log(format_args!("✅应用启动成功！"));
    let listen = listener.local_addr()?;
    if listen.ip().is_loopback() {
        Info.log(format_args!("服务地址: http://{listen}"));
    }
    Info.log(format_args!(
        "运行环境: {} / {}",
        env::consts::OS,
        env::consts::ARCH
    ));
    Info.log(format_args!(
        "启动时间: {}",
        started_at.format("%Y-%m-%d %H:%M:%S")
    ));
    let worker = tokio::spawn(Arc::clone(&app).schedule(updates));

    let api = Router::new()
        .merge(diagnostics::routes())
        .merge(dns_api::routes())
        .merge(cloudflare_api::routes())
        .merge(tunnel_api::routes())
        .route("/api/status", get(status_endpoint))
        .route("/api/sync/history", get(history::endpoint))
        .route("/api/session", post(login_endpoint).delete(logout_endpoint))
        .route("/api/sync", post(sync_endpoint))
        .route(
            "/api/admin-token",
            post(rotate_admin_endpoint).layer(DefaultBodyLimit::max(1024)),
        )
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
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&app),
            require_admin,
        ));
    let router = Router::new()
        .merge(api)
        .route("/healthz", get(|| async { StatusCode::NO_CONTENT }))
        .route("/", get(panel::index))
        .route("/index.html", get(panel::index))
        .route("/assets/{*name}", get(panel::asset))
        .layer(middleware::from_fn_with_state(
            Arc::clone(&app),
            require_trusted_peer,
        ))
        .layer(middleware::from_fn(security_headers))
        .with_state(Arc::clone(&app));
    let (stop, shutdown) = oneshot::channel();
    let server = axum::serve(
        PanelListener {
            active: listener,
            address,
            updates: pending_listeners,
        },
        router.into_make_service_with_connect_info::<PanelPeer>(),
    )
    .with_graceful_shutdown(async {
        let _ = shutdown.await;
    })
    .into_future();
    tokio::pin!(server);

    let signal = tokio::select! {
        result = &mut server => {
            worker.abort();
            return Ok(result?);
        }
        signal = shutdown_signal() => signal,
    };

    Info.log(format_args!("收到关闭信号，正在停止服务"));
    let _ = stop.send(());
    worker.abort();
    let _ = worker.await;
    let drained = tokio::time::timeout(Duration::from_secs(30), async {
        server.await?;
        app.tasks.close();
        app.tasks.wait().await;
        Ok::<_, std::io::Error>(())
    })
    .await;
    match drained {
        Ok(result) => result?,
        Err(_) => Warn.log(format_args!("等待退出超时，结束剩余任务")),
    }
    signal?;
    Ok(())
}

async fn shutdown_signal() -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result,
            _ = terminate.recv() => Ok(()),
        }
    }
    #[cfg(not(unix))]
    {
        tokio::signal::ctrl_c().await
    }
}

async fn status_endpoint(State(app): State<Arc<App>>) -> Json<Status> {
    Json(app.status.lock().await.clone())
}

async fn sync_endpoint(State(app): State<Arc<App>>, headers: HeaderMap) -> StatusCode {
    if !headers
        .get("x-ddns-action")
        .is_some_and(|value| value == "sync")
    {
        return StatusCode::FORBIDDEN;
    }
    app.start(true).await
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

async fn require_trusted_peer(
    State(app): State<Arc<App>>,
    request: Request,
    next: Next,
) -> Response {
    let trusted = request
        .extensions()
        .get::<ConnectInfo<PanelPeer>>()
        .is_some_and(|ConnectInfo(peer)| {
            let ddns = app.ddns.borrow();
            let config = ddns.config();
            peer.listener == config.bind() && config.trusts_peer(peer.remote.ip())
        });
    if !trusted {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(request).await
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

async fn settings_endpoint(
    State(app): State<Arc<App>>,
) -> Result<Json<SettingsOutput>, SettingsFailure> {
    let _write = app.settings_write.lock().await;
    let path = app.config_path.clone();
    let config = tokio::task::spawn_blocking(move || Config::read_or_create(&path))
        .await
        .map_err(settings_io_error)?
        .map_err(settings_io_error)?;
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
    let path = app.config_path.clone();
    let current = tokio::task::spawn_blocking(move || Config::read_or_create(&path))
        .await
        .map_err(settings_io_error)?
        .map_err(settings_io_error)?;
    if admin.0 != current.admin_token {
        return Err(settings_failure(
            StatusCode::UNAUTHORIZED,
            "管理员密钥已更换，请重新登录。",
        ));
    }
    let new_token = input
        .cloudflare_token
        .as_deref()
        .map(str::trim)
        .filter(|token| !token.is_empty());
    if new_token.is_some_and(|token| {
        !credentials::valid_cloudflare_token(token) || input.clear_cloudflare_token
    }) {
        return Err(settings_failure(
            StatusCode::BAD_REQUEST,
            "Cloudflare Token 格式或操作无效。",
        ));
    }

    let mut candidate = current.clone();
    input.settings.apply(&mut candidate);
    let requested_zone = input
        .zone_id
        .as_deref()
        .map(str::trim)
        .map(str::to_ascii_lowercase);
    if let Some(zone) = &requested_zone {
        candidate.zone_id.clone_from(zone);
    }
    let webhook = input
        .webhook_url
        .as_deref()
        .map(str::trim)
        .filter(|url| !url.is_empty());
    if input.clear_webhook_url && webhook.is_some() {
        return Err(settings_failure(
            StatusCode::BAD_REQUEST,
            "请只选择更换或移除 Webhook 地址。",
        ));
    }
    if input.clear_webhook_url {
        candidate.webhook_url = None;
    } else if let Some(url) = webhook {
        candidate.webhook_url = Some(url.to_owned());
    }
    if let Some(threshold) = input.webhook_failure_threshold {
        candidate.webhook_failure_threshold = threshold;
    }
    candidate
        .validate()
        .map_err(|error| settings_failure(StatusCode::BAD_REQUEST, error.to_string()))?;

    if input.clear_cloudflare_token {
        candidate.cloudflare_token.clear();
        if requested_zone.is_none() {
            candidate.zone_id.clear();
        }
    }
    let runtime_token = if input.clear_cloudflare_token {
        None
    } else if let Some(token) = new_token {
        Some(token.to_owned())
    } else if candidate.domains.is_empty() || current.cloudflare_token.is_empty() {
        None
    } else {
        let stored = current.cloudflare_token.clone();
        let path = app.key_path.clone();
        Some(
            tokio::task::spawn_blocking(move || credentials::decrypt_cloudflare(&stored, &path))
                .await
                .map_err(settings_io_error)?
                .map_err(settings_io_error)?,
        )
    };
    if let Some(token) = runtime_token.as_ref().filter(|_| {
        !candidate.domains.is_empty()
            && (new_token.is_some()
                || candidate.domains != current.domains
                || candidate.zone_id != current.zone_id
                || candidate.zone_id.is_empty())
    }) {
        let setup = match tokio::time::timeout(
            Duration::from_secs(30),
            live.discover_setup(candidate.domains.clone(), token.clone()),
        )
        .await
        {
            Ok(Ok(setup)) => setup,
            Ok(Err(error)) => {
                Warn.log(format_args!("Cloudflare 配置验证失败: {error:#}"));
                return Err(settings_failure(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "无法验证域名所属的 Cloudflare Zone，请检查域名和 Token 的 Zone 读取及 DNS 编辑权限。",
                ));
            }
            Err(_) => {
                return Err(settings_failure(
                    StatusCode::GATEWAY_TIMEOUT,
                    "查询 Cloudflare 超时，请稍后重试。",
                ));
            }
        };
        if requested_zone
            .as_ref()
            .is_some_and(|zone| !zone.is_empty() && zone != &setup.zone_id)
        {
            return Err(settings_failure(
                StatusCode::UNPROCESSABLE_ENTITY,
                "填写的 Zone ID 与同步域名所属的 Zone 不一致。",
            ));
        }
        candidate.zone_id = setup.zone_id;
    }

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
    let configured_token =
        runtime_token.filter(|_| !candidate.zone_id.is_empty() && !candidate.domains.is_empty());
    let mut runtime_config = candidate.clone();
    runtime_config.admin_token.clear();
    let runtime = Ddns::new(runtime_config, configured_token).map_err(settings_io_error)?;
    let token = new_token.map(str::to_owned);
    let path = app.config_path.clone();
    let key_path = app.key_path.clone();
    let saved = tokio::task::spawn_blocking(move || {
        credentials::save_settings(&path, &key_path, &current, candidate, token.as_deref())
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

#[derive(Deserialize)]
struct AdminTokenInput {
    token: Option<String>,
}

#[derive(Serialize)]
struct AdminTokenOutput {
    token: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<String>,
}

#[derive(Serialize)]
struct LoginOutput {
    session: String,
    status: Option<Status>,
    must_change_admin_key: bool,
}

async fn login_endpoint(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
) -> Result<Json<LoginOutput>, StatusCode> {
    let status = app.status.lock().await.clone();
    let auth = app.admin_auth.lock().await;
    if admin.1.is_some() || admin.0 != auth.stored_hash() {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let session = AdminAuth::new_session_token().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    auth.insert_session(&session)
        .map_err(session_storage_error)?;
    Info.log(format_args!("管理员已登录"));
    let must_change_admin_key = credentials::is_initial_admin(auth.stored_hash());
    Ok(Json(LoginOutput {
        session,
        status: (!must_change_admin_key).then_some(status),
        must_change_admin_key,
    }))
}

async fn logout_endpoint(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
) -> StatusCode {
    if let Some(id) = admin.1 {
        if let Err(error) = app.admin_auth.lock().await.revoke_session(&id) {
            return session_storage_error(error);
        }
        Info.log(format_args!("管理员已退出登录"));
    }
    StatusCode::NO_CONTENT
}

fn session_storage_error(error: rusqlite::Error) -> StatusCode {
    Error.log(format_args!("无法访问登录会话: {error}"));
    StatusCode::INTERNAL_SERVER_ERROR
}

async fn rotate_admin_endpoint(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    input: Option<Json<AdminTokenInput>>,
) -> Result<Json<AdminTokenOutput>, StatusCode> {
    let custom = input.and_then(|Json(input)| input.token);
    if custom
        .as_deref()
        .is_some_and(|token| !credentials::valid_custom_admin(token))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let tasks = app.tasks.clone();
    tasks
        .spawn(async move {
            let _write = app.settings_write.lock().await;
            let auth = Arc::clone(&app.admin_auth).lock_owned().await;
            if admin.0 != auth.stored_hash() {
                return Err(StatusCode::UNAUTHORIZED);
            }
            if credentials::is_initial_admin(auth.stored_hash()) && custom.is_none() {
                return Err(StatusCode::BAD_REQUEST);
            }

            if admin.1.is_some()
                && custom
                    .as_deref()
                    .is_some_and(|token| auth.matches_verified_key(token))
            {
                return Err(StatusCode::BAD_REQUEST);
            }
            let session = admin
                .1
                .map(|_| AdminAuth::new_session_token())
                .transpose()
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
            let path = app.config_path.clone();
            let pending = session.clone();
            match tokio::task::spawn_blocking(move || {
                let rotated =
                    credentials::rotate_admin(&path, auth.stored_hash(), custom, |stored| {
                        if let Some(token) = pending.as_deref() {
                            auth.insert_session_for(token, stored)?;
                        }
                        Ok(())
                    });
                (auth, rotated)
            })
            .await
            {
                Ok((mut auth, Ok(Some((token, stored))))) => {
                    auth.replace(stored, &token);
                    Info.log(format_args!("已通过面板更换管理员密钥"));
                    Ok(Json(AdminTokenOutput { token, session }))
                }
                Ok((_, Ok(None))) => Err(StatusCode::CONFLICT),
                Ok((_, Err(error))) => {
                    Error.log(format_args!("无法保存管理员密钥: {error:#}"));
                    Err(StatusCode::INTERNAL_SERVER_ERROR)
                }
                Err(error) => {
                    Error.log(format_args!("管理员密钥保存任务失败: {error}"));
                    Err(StatusCode::INTERNAL_SERVER_ERROR)
                }
            }
        })
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
}

#[derive(Clone)]
struct AuthenticatedAdmin(String, Option<[u8; 32]>);

async fn require_admin(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    if let Some(token) = authorization(request.headers(), "Session ") {
        let admin = {
            let auth = app.admin_auth.lock().await;
            match auth.session(token) {
                Ok(id) => id.map(|id| AuthenticatedAdmin(auth.stored_hash().to_owned(), Some(id))),
                Err(error) => return session_storage_error(error).into_response(),
            }
        };
        let Some(admin) = admin else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        return authorize_admin(admin, request, next).await;
    }
    let Some(token) = admin_token(request.headers()) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let source = admin_client_ip(&app, &request);
    let Ok(permit) = Arc::clone(&app.admin_checks).try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let token = token.to_owned();
    let mut auth = Arc::clone(&app.admin_auth).lock_owned().await;
    let verified = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        auth.verify(&token, source)
    })
    .await;
    let admin = match verified {
        Ok(Ok(hash)) => AuthenticatedAdmin(hash, None),
        Ok(Err(Rejection::Cooldown(remaining))) => {
            let seconds = remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0);
            let mut response = StatusCode::TOO_MANY_REQUESTS.into_response();
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, header::HeaderValue::from(seconds));
            return response;
        }
        Ok(Err(Rejection::Invalid)) => return StatusCode::UNAUTHORIZED.into_response(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    authorize_admin(admin, request, next).await
}

async fn authorize_admin(admin: AuthenticatedAdmin, mut request: Request, next: Next) -> Response {
    if credentials::is_initial_admin(&admin.0) {
        let allowed = match (request.method().as_str(), request.uri().path()) {
            ("POST", "/api/session") => admin.1.is_none(),
            ("DELETE", "/api/session") | ("POST", "/api/admin-token") => admin.1.is_some(),
            _ => false,
        };
        if !allowed {
            return StatusCode::PRECONDITION_REQUIRED.into_response();
        }
    }
    request.extensions_mut().insert(admin);
    next.run(request).await
}

fn admin_client_ip(app: &App, request: &Request) -> Option<IpAddr> {
    let ConnectInfo(peer) = request.extensions().get::<ConnectInfo<PanelPeer>>()?;
    let ddns = app.ddns.borrow();
    let config = ddns.config();
    // A proxy must overwrite this header. Only explicitly trusted peers may supply it.
    if config.trusted_proxies.is_empty()
        || peer.listener != config.bind()
        || !config.trusts_peer(peer.remote.ip())
    {
        return None;
    }
    let mut values = request.headers().get_all("x-real-ip").iter();
    let ip = values.next()?.to_str().ok()?.parse::<IpAddr>().ok()?;
    if values.next().is_some() {
        return None;
    }
    Some(ip.to_canonical())
}

fn admin_token(headers: &HeaderMap) -> Option<&str> {
    authorization(headers, "Bearer ")
}

fn authorization<'a>(headers: &'a HeaderMap, scheme: &str) -> Option<&'a str> {
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let token = values.next()?.to_str().ok()?.strip_prefix(scheme)?;
    values.next().is_none().then_some(token)
}

async fn security_headers(request: Request, next: Next) -> Response {
    let mutable_or_html = !request.uri().path().starts_with("/assets/");
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    ));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        header::HeaderValue::from_static("no-referrer"),
    );
    if mutable_or_html {
        headers.insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        );
    }
    response
}
