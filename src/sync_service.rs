use std::{
    net::Ipv4Addr,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use futures_util::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use tokio::{net::TcpListener, sync::watch, time::Instant};

use crate::{
    App,
    ddns::{Ddns, Outcome, RecordDetails},
    history,
    logging::Level::{Info, Warn},
};

const MAX_CONCURRENT_RECORDS: usize = 4;

pub(crate) fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/status", get(status_endpoint))
        .route("/api/sync/history", get(history::endpoint))
        .route("/api/sync", post(sync_endpoint))
}

#[derive(Clone, Serialize)]
pub(crate) struct Status {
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
pub(crate) struct RecordStatus {
    pub(crate) name: String,
    pub(crate) outcome: Option<Outcome>,
    pub(crate) error: Option<String>,
    pub(crate) details: Option<RecordDetails>,
}

impl Status {
    pub(crate) fn new(ddns: &Ddns) -> Self {
        Self {
            cloudflare_configured: ddns.is_configured(),
            running: false,
            checked_at: None,
            ipv4: None,
            error: None,
            interval_seconds: ddns.config().interval().as_secs(),
            started: None,
            records: pending_records(ddns),
        }
    }
}

fn pending_records(ddns: &Ddns) -> Vec<RecordStatus> {
    ddns.domains()
        .iter()
        .map(|name| RecordStatus {
            name: name.clone(),
            outcome: None,
            error: None,
            details: None,
        })
        .collect()
}

impl App {
    pub(crate) async fn apply_runtime(&self, ddns: Ddns, listener: Option<TcpListener>) {
        let mut status = self.status.lock().await;
        // Keep the last known public address until the first check with the new config.
        *status = Status {
            ipv4: status.ipv4,
            ..Status::new(&ddns)
        };
        let address = ddns.config().bind();
        self.ddns.send_replace(Arc::new(ddns));
        if let Some(listener) = listener {
            let _ = self.listener.send((listener, address));
        }
    }

    pub(crate) async fn schedule(self: Arc<Self>, mut updates: watch::Receiver<Arc<Ddns>>) {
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

        let writer = if ddns.is_configured() {
            Some(self.history.writer().await)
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
        if let (Some(mut writer), Some(checked_at)) = (writer, status.checked_at) {
            // Publish the entry before readers can see a new checked_at value.
            let entry = self.history.append(history::Entry {
                checked_at,
                manual,
                ipv4: status.ipv4,
                error: status.error.clone(),
                records: records.clone().unwrap_or_else(|| pending_records(ddns)),
            });
            let ddns = Arc::clone(ddns);
            self.tasks
                .spawn(async move { writer.record(entry, ddns.config()).await });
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
