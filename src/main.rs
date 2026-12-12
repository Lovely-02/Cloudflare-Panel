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
mod server;
mod session_api;
mod settings_api;
mod sync_service;
mod tunnel_api;

use std::{env, net::SocketAddr, path::PathBuf, process::ExitCode, sync::Arc};

use anyhow::Result;
use tokio::{
    net::TcpListener,
    sync::{Mutex, Semaphore, mpsc, watch},
};
use tokio_util::task::TaskTracker;

use admin_auth::AdminAuth;
use database::Database;
use ddns::Ddns;
use logging::Level::{Error, Info};
use session_api::AuthenticatedAdmin;
use sync_service::Status;

const MAX_PENDING_ADMIN_CHECKS: usize = 16;

struct App {
    ddns: watch::Sender<Arc<Ddns>>,
    listener: mpsc::UnboundedSender<(TcpListener, SocketAddr)>,
    settings_write: Mutex<()>,
    tasks: TaskTracker,
    admin_auth: Arc<Mutex<AdminAuth>>,
    admin_checks: Arc<Semaphore>,
    status: Mutex<Status>,
    history: history::History,
    config_path: PathBuf,
    key_path: PathBuf,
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
    let admin_hash = std::mem::take(&mut config.admin_token);
    let history = history::History::load(database.clone())?;
    let runtime = Ddns::new(config, cloudflare_token)?;
    let status = Status::new(&runtime);
    let (ddns, updates) = watch::channel(Arc::new(runtime));
    let (listener_updates, pending_listeners) = mpsc::unbounded_channel();
    let app = Arc::new(App {
        admin_auth: Arc::new(Mutex::new(AdminAuth::new(admin_hash, database))),
        admin_checks: Arc::new(Semaphore::new(MAX_PENDING_ADMIN_CHECKS)),
        ddns,
        listener: listener_updates,
        settings_write: Mutex::new(()),
        tasks: TaskTracker::new(),
        status: Mutex::new(status),
        history,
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
    server::serve(app, listener, pending_listeners, updates).await
}
