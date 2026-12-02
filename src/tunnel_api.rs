use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{App, AuthenticatedAdmin};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route(
            "/api/tunnels",
            get(list).post(create).layer(DefaultBodyLimit::max(4096)),
        )
        .route("/api/tunnels/{id}", delete(remove))
        .route("/api/tunnels/{id}/token", post(token))
}

#[derive(Deserialize)]
struct AccountQuery {
    account: String,
}

#[derive(Deserialize)]
struct CreateTunnel {
    name: String,
}

async fn list(State(app): State<Arc<App>>) -> Response {
    let ddns = app.ddns.borrow().clone();
    let result = async {
        let account = ddns.tunnel_account().await?;
        let tunnels = ddns.tunnels(&account).await?;
        Ok(json!({ "account": account, "tunnels": tunnels }))
    }
    .await;
    response(result)
}

async fn create(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<AccountQuery>,
    Json(input): Json<CreateTunnel>,
) -> Response {
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 255 || name.chars().any(char::is_control) {
        return error(StatusCode::BAD_REQUEST, "隧道名称无效");
    }
    action(
        &app,
        admin,
        query,
        Method::POST,
        &[],
        Some(json!({ "name": name, "config_src": "cloudflare" })),
    )
    .await
}

async fn remove(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<AccountQuery>,
    Path(id): Path<String>,
) -> Response {
    if !valid_tunnel_id(&id) {
        return error(StatusCode::BAD_REQUEST, "隧道 ID 无效");
    }
    action(&app, admin, query, Method::DELETE, &[&id], None).await
}

async fn token(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<AccountQuery>,
    Path(id): Path<String>,
) -> Response {
    if !valid_tunnel_id(&id) {
        return error(StatusCode::BAD_REQUEST, "隧道 ID 无效");
    }
    action(&app, admin, query, Method::GET, &[&id, "token"], None).await
}

async fn action(
    app: &App,
    admin: AuthenticatedAdmin,
    query: AccountQuery,
    method: Method,
    path: &[&str],
    payload: Option<Value>,
) -> Response {
    let _write = app.settings_write.lock().await;
    if admin.0 != app.admin_auth.lock().await.stored_hash() {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let ddns = app.ddns.borrow().clone();
    let account = match ddns.tunnel_account().await {
        Ok(account) => account,
        Err(err) => return error(StatusCode::BAD_GATEWAY, &format!("{err:#}")),
    };
    if account != query.account {
        return error(
            StatusCode::CONFLICT,
            "Cloudflare 账户已变更，请刷新隧道列表",
        );
    }
    response(ddns.tunnel_action(&account, method, path, payload).await)
}

fn valid_tunnel_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

fn response(result: anyhow::Result<Value>) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(err) => error(StatusCode::BAD_GATEWAY, &format!("{err:#}")),
    }
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}
