use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{App, AuthenticatedAdmin, config::valid_id};

const MAX_ZONE_FILE: usize = 256 * 1024;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/dns", get(list).post(create))
        .route("/api/dns/records/{id}", patch(update))
        .route("/api/dns/batch-delete", post(delete))
        .route("/api/dns/export", get(export))
        .route(
            "/api/dns/import",
            post(import).layer(DefaultBodyLimit::max(MAX_ZONE_FILE)),
        )
}

#[derive(Deserialize)]
struct ZoneQuery {
    zone: String,
    proxied: Option<bool>,
}

#[derive(Deserialize)]
struct DeleteRecords {
    ids: Vec<String>,
}

async fn list(State(app): State<Arc<App>>) -> Response {
    let ddns = app.ddns.borrow().clone();
    let (records, usage) = tokio::join!(ddns.dns_records(), ddns.dns_usage());
    let result = records.map(|records| {
        json!({
            "zone": ddns.config().zone_id,
            "records": records,
            "managed_names": ddns.domains(),
            "usage": usage.ok().flatten(),
        })
    });
    dns_response(result)
}

async fn create(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<ZoneQuery>,
    Json(record): Json<Value>,
) -> Response {
    mutate(&app, admin, query, reqwest::Method::POST, None, record).await
}

async fn update(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<ZoneQuery>,
    Path(id): Path<String>,
    Json(record): Json<Value>,
) -> Response {
    if !valid_id(&id) {
        return error(StatusCode::BAD_REQUEST, "记录 ID 无效");
    }
    mutate(
        &app,
        admin,
        query,
        reqwest::Method::PATCH,
        Some(&id),
        record,
    )
    .await
}

async fn delete(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<ZoneQuery>,
    Json(input): Json<DeleteRecords>,
) -> Response {
    if input.ids.is_empty() || input.ids.len() > 100 || input.ids.iter().any(|id| !valid_id(id)) {
        return error(StatusCode::BAD_REQUEST, "每次请选择 1 至 100 条有效记录");
    }
    let deletes: Vec<_> = input.ids.iter().map(|id| json!({ "id": id })).collect();
    mutate(
        &app,
        admin,
        query,
        reqwest::Method::POST,
        Some("batch"),
        json!({ "deletes": deletes }),
    )
    .await
}

async fn mutate(
    app: &App,
    admin: AuthenticatedAdmin,
    query: ZoneQuery,
    method: reqwest::Method,
    suffix: Option<&str>,
    payload: Value,
) -> Response {
    if !payload.is_object() {
        return error(StatusCode::BAD_REQUEST, "记录内容必须是 JSON 对象");
    }
    let _write = app.settings_write.lock().await;
    if admin.0 != app.admin_auth.lock().await.stored_hash() {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let ddns = app.ddns.borrow().clone();
    if ddns.config().zone_id != query.zone {
        return error(StatusCode::CONFLICT, "当前 Zone 已变更，请刷新记录");
    }
    dns_response(ddns.write_dns_record(method, suffix, &payload).await)
}

async fn export(State(app): State<Arc<App>>, Query(query): Query<ZoneQuery>) -> Response {
    let ddns = app.ddns.borrow().clone();
    if ddns.config().zone_id != query.zone {
        return error(StatusCode::CONFLICT, "当前 Zone 已变更，请刷新记录");
    }
    match ddns.export_dns().await {
        Ok(file) => ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], file).into_response(),
        Err(err) => error(StatusCode::BAD_GATEWAY, &err.to_string()),
    }
}

async fn import(
    State(app): State<Arc<App>>,
    Extension(admin): Extension<AuthenticatedAdmin>,
    Query(query): Query<ZoneQuery>,
    file: Bytes,
) -> Response {
    if file.is_empty() {
        return error(StatusCode::BAD_REQUEST, "区域文件为空");
    }
    let _write = app.settings_write.lock().await;
    if admin.0 != app.admin_auth.lock().await.stored_hash() {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let ddns = app.ddns.borrow().clone();
    if ddns.config().zone_id != query.zone {
        return error(StatusCode::CONFLICT, "当前 Zone 已变更，请刷新记录");
    }
    dns_response(ddns.import_dns(file.to_vec(), query.proxied).await)
}

fn dns_response(result: anyhow::Result<Value>) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(err) => error(StatusCode::BAD_GATEWAY, &err.to_string()),
    }
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}
