use std::{net::IpAddr, sync::Arc};

use axum::{
    Extension, Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::post,
};
use serde::{Deserialize, Serialize};

use crate::{
    App,
    admin_auth::{AdminAuth, Rejection},
    credentials,
    logging::Level::{Error, Info},
    server::PanelPeer,
    sync_service::Status,
};

pub(crate) fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/session", post(login_endpoint).delete(logout_endpoint))
        .route(
            "/api/admin-token",
            post(rotate_admin_endpoint).layer(DefaultBodyLimit::max(1024)),
        )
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
pub(crate) struct AuthenticatedAdmin(pub(crate) String, Option<[u8; 32]>);

pub(crate) async fn require_admin(
    State(app): State<Arc<App>>,
    request: Request,
    next: Next,
) -> Response {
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
