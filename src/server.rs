use std::{future::IntoFuture, net::SocketAddr, sync::Arc, time::Duration};

use anyhow::Result;
use axum::{
    Router,
    extract::{ConnectInfo, Request, State, connect_info::Connected},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    serve::IncomingStream,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot, watch},
};

use crate::{
    App, cloudflare_api,
    ddns::Ddns,
    diagnostics, dns_api,
    logging::Level::{Info, Warn},
    panel, session_api, settings_api, sync_service, tunnel_api,
};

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
pub(crate) struct PanelPeer {
    pub(crate) remote: SocketAddr,
    pub(crate) listener: SocketAddr,
}

impl Connected<IncomingStream<'_, PanelListener>> for PanelPeer {
    fn connect_info(stream: IncomingStream<'_, PanelListener>) -> Self {
        *stream.remote_addr()
    }
}

fn router(app: Arc<App>) -> Router {
    let api = Router::new()
        .merge(diagnostics::routes())
        .merge(dns_api::routes())
        .merge(cloudflare_api::routes())
        .merge(tunnel_api::routes())
        .merge(sync_service::routes())
        .merge(session_api::routes())
        .merge(settings_api::routes())
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&app),
            session_api::require_admin,
        ));
    Router::new()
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
        .with_state(app)
}

pub(crate) async fn serve(
    app: Arc<App>,
    listener: TcpListener,
    pending_listeners: mpsc::UnboundedReceiver<(TcpListener, SocketAddr)>,
    updates: watch::Receiver<Arc<Ddns>>,
) -> Result<()> {
    let address = app.ddns.borrow().config().bind();
    let router = router(Arc::clone(&app));
    let worker = tokio::spawn(Arc::clone(&app).schedule(updates));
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
