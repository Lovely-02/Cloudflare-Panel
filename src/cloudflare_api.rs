use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{App, AuthenticatedAdmin};

pub fn routes() -> Router<Arc<App>> {
    Router::new().route(
        "/api/cloudflare/request",
        post(request).layer(DefaultBodyLimit::max(512 * 1024)),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scope {
    Zone,
    Account,
}

#[derive(Deserialize)]
struct Input {
    scope: Scope,
    method: String,
    path: String,
    body: Option<Value>,
    resource: Option<String>,
    expected_config: Option<ConfigSnapshot>,
}

#[derive(Deserialize)]
struct ConfigSnapshot {
    config: Value,
}

async fn request(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Json(input): Json<Input>,
) -> Response {
    let method = match input.method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        _ => return error(StatusCode::BAD_REQUEST, "不支持的 HTTP 方法"),
    };
    let (path, query) = input.path.split_once('?').unwrap_or((&input.path, ""));
    if !valid_path(path) || input.path.len() > 4096 || query.chars().any(char::is_control) {
        return error(
            StatusCode::BAD_REQUEST,
            "请输入相对于当前 Zone 或账户的 API 路径",
        );
    }
    if method == reqwest::Method::GET && input.body.is_some() {
        return error(StatusCode::BAD_REQUEST, "GET 请求不能包含请求体");
    }

    let _write = app.settings_write.lock().await;
    if admin.0 != app.admin_auth.lock().await.stored_hash() {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let ddns = app.ddns.borrow().clone();
    let (scope, id) = match input.scope {
        Scope::Zone => ("zones", ddns.config().zone_id.clone()),
        Scope::Account => match ddns.tunnel_account().await {
            Ok(id) => ("accounts", id),
            Err(err) => return error(StatusCode::BAD_GATEWAY, &format!("{err:#}")),
        },
    };
    if input
        .resource
        .as_ref()
        .is_some_and(|resource| resource != &id)
    {
        return error(StatusCode::CONFLICT, "Cloudflare 资源已变更，请刷新页面");
    }
    if let Some(expected) = input.expected_config {
        if scope != "accounts"
            || method != reqwest::Method::PUT
            || !path.starts_with("cfd_tunnel/")
            || !path.ends_with("/configurations")
        {
            return error(StatusCode::BAD_REQUEST, "此接口不支持配置比对");
        }
        match ddns
            .cloudflare_request(reqwest::Method::GET, scope, &id, path, query, None)
            .await
        {
            Ok((200, body))
                if body.pointer("/result/config").unwrap_or(&Value::Null) == &expected.config => {}
            Ok((404, _)) if expected.config.is_null() => {}
            Ok((200 | 404, _)) => {
                return error(StatusCode::CONFLICT, "隧道配置已变更，请刷新后重试");
            }
            Ok((status, body)) => {
                return Json(json!({ "status": status, "body": body, "resource": id }))
                    .into_response();
            }
            Err(err) => return error(StatusCode::BAD_GATEWAY, &format!("{err:#}")),
        }
    }
    match ddns
        .cloudflare_request(method, scope, &id, path, query, input.body)
        .await
    {
        Ok((status, body)) => {
            Json(json!({ "status": status, "body": body, "resource": id })).into_response()
        }
        Err(err) => error(StatusCode::BAD_GATEWAY, &format!("{err:#}")),
    }
}

fn valid_path(path: &str) -> bool {
    path.is_empty()
        || path.split('/').all(|segment| {
            !matches!(segment, "" | "." | "..")
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
        })
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}
