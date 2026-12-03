use std::{net::Ipv4Addr, sync::Arc};

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
};
use futures_util::{StreamExt, stream};
use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::{App, config::PRIMARY_IP_URL, logging};

pub(crate) fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/logs", get(logs))
        .route("/api/diagnostics/connections", post(connections))
        .route("/api/diagnostics/webhook", post(webhook))
}

#[derive(Default, Deserialize)]
struct LogQuery {
    level: Option<String>,
    q: Option<String>,
    before: Option<i64>,
}

#[derive(Serialize)]
struct LogEntry {
    id: i64,
    timestamp: String,
    level: String,
    message: String,
}

async fn logs(Query(query): Query<LogQuery>) -> Result<Json<Vec<LogEntry>>, StatusCode> {
    let database = logging::database().ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    tokio::task::spawn_blocking(move || {
        let connection = database.connection();
        let mut statement = connection.prepare(
            "SELECT id, timestamp, level, message FROM logs
             WHERE (?1 IS NULL OR level = ?1)
               AND (?2 IS NULL OR instr(lower(message), lower(?2)) > 0)
               AND (?3 IS NULL OR id < ?3)
             ORDER BY id DESC LIMIT 101",
        )?;
        statement
            .query_map((query.level, query.q, query.before), |row| {
                Ok(LogEntry {
                    id: row.get(0)?,
                    timestamp: row.get(1)?,
                    level: row.get(2)?,
                    message: row.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .map(Json)
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

#[derive(Serialize)]
struct SourceCheck {
    host: String,
    ipv4: Option<Ipv4Addr>,
    error: Option<String>,
}

#[derive(Serialize)]
struct Connections {
    sources: Vec<SourceCheck>,
    zone_access: bool,
    zone_configured: bool,
}

async fn connections(State(app): State<Arc<App>>) -> Json<Connections> {
    let ddns = app.ddns.borrow().clone();
    let endpoints = std::iter::once(PRIMARY_IP_URL.to_owned())
        .chain(ddns.config().ip_urls.iter().cloned())
        .collect::<Vec<_>>();
    let probes = stream::iter(endpoints)
        .map(|endpoint| {
            let ddns = &ddns;
            async move {
                let host = Url::parse(&endpoint)
                    .ok()
                    .and_then(|url| url.host_str().map(str::to_owned))
                    .unwrap_or_default();
                match ddns.ip_from(&endpoint).await {
                    Ok(ipv4) => SourceCheck {
                        host,
                        ipv4: Some(ipv4),
                        error: None,
                    },
                    Err(error) => SourceCheck {
                        host,
                        ipv4: None,
                        error: Some(error.to_string()),
                    },
                }
            }
        })
        .buffered(4)
        .collect();
    let (sources, zone) = tokio::join!(probes, ddns.check_zone_access());
    Json(Connections {
        sources,
        zone_access: zone.is_ok(),
        zone_configured: ddns.is_configured(),
    })
}

#[derive(Serialize)]
struct WebhookCheck {
    delivered: bool,
    status: Option<u16>,
}

async fn webhook(State(app): State<Arc<App>>) -> Result<Json<WebhookCheck>, StatusCode> {
    let ddns = app.ddns.borrow().clone();
    let url = ddns
        .config()
        .webhook_url
        .as_deref()
        .ok_or(StatusCode::CONFLICT)?;
    let client = app.history.lock().await.webhook_client();
    let status = client
        .post(url)
        .json(&serde_json::json!({
            "event": "test",
            "checked_at": chrono::Utc::now().timestamp(),
            "ipv4": null,
            "ip_detection_failed": false,
            "failed_domains": [],
        }))
        .send()
        .await
        .ok()
        .map(|response| response.status());
    Ok(Json(WebhookCheck {
        delivered: status.is_some_and(|status| status.is_success()),
        status: status.map(|status| status.as_u16()),
    }))
}
