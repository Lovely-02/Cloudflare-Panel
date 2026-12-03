use std::{
    fs,
    io::ErrorKind,
    net::Ipv4Addr,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use anyhow::Result;
use axum::{
    Json,
    extract::{Query, State},
};
use reqwest::{Client, redirect::Policy};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    App, RecordStatus,
    config::{Config, write_private},
    logging::Level::Warn,
};

const RETENTION: usize = 200;

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Entry {
    pub checked_at: u64,
    pub manual: bool,
    pub ipv4: Option<Ipv4Addr>,
    pub error: Option<String>,
    pub records: Vec<RecordStatus>,
}

impl Entry {
    fn failed(&self) -> bool {
        self.error.is_some() || self.records.iter().any(|record| record.error.is_some())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Event {
    Failure,
    Recovery,
}

#[derive(Default, Deserialize, Serialize)]
struct Alert {
    target: Option<[u8; 32]>,
    failures: u32,
    active: bool,
}

impl Alert {
    fn observe(&mut self, failed: bool, threshold: u32) -> Option<Event> {
        self.failures = if failed {
            self.failures.saturating_add(1)
        } else {
            0
        };
        match (failed, self.active) {
            (true, false) if self.failures >= threshold => Some(Event::Failure),
            (false, true) => Some(Event::Recovery),
            (true, true) | (true, false) | (false, false) => None,
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
struct Journal {
    entries: Vec<Entry>,
    alert: Alert,
}

pub(crate) struct History {
    path: PathBuf,
    journal: Journal,
    client: Client,
}

impl History {
    pub(crate) fn load(config_path: &Path) -> Result<Self> {
        let mut path = config_path.as_os_str().to_os_string();
        path.push(".ddns-history.json");
        let path = PathBuf::from(path);
        let mut journal: Journal = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                Warn.log(format_args!("同步历史无法读取，将从空历史开始: {error}"));
                Journal::default()
            }),
            Err(error) if error.kind() == ErrorKind::NotFound => Journal::default(),
            Err(error) => {
                Warn.log(format_args!("同步历史无法读取: {error}"));
                Journal::default()
            }
        };
        journal.entries.truncate(RETENTION);
        let client = Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(8))
            .build()?;
        Ok(Self {
            path,
            journal,
            client,
        })
    }

    pub(crate) async fn record(&mut self, entry: Entry, config: &Config) {
        let url = config.webhook_url.as_deref();
        let target = url.map(|url| Sha256::digest(url).into());
        let alert = &mut self.journal.alert;
        if alert.target != target {
            *alert = Alert {
                target,
                ..Alert::default()
            };
        }
        let event =
            url.and_then(|_| alert.observe(entry.failed(), config.webhook_failure_threshold));
        self.journal.entries.insert(0, entry);
        self.journal.entries.truncate(RETENTION);
        self.persist().await;

        if let (Some(url), Some(event)) = (url, event) {
            let entry = &self.journal.entries[0];
            let failed_domains: Vec<_> = entry
                .records
                .iter()
                .filter(|record| record.error.is_some())
                .map(|record| &record.name)
                .collect();
            let payload = serde_json::json!({
                "event": event,
                "checked_at": entry.checked_at,
                "ipv4": entry.ipv4,
                "ip_detection_failed": entry.error.is_some(),
                "failed_domains": failed_domains,
            });
            match self.client.post(url).json(&payload).send().await {
                Ok(response) if response.status().is_success() => {
                    self.journal.alert.active = event == Event::Failure;
                    self.persist().await;
                }
                Ok(response) => Warn.log(format_args!(
                    "DDNS Webhook 发送失败: HTTP {}",
                    response.status()
                )),
                Err(error) => Warn.log(format_args!(
                    "DDNS Webhook 发送失败: {}",
                    error.without_url()
                )),
            }
        }
    }

    async fn persist(&self) {
        let bytes = match serde_json::to_vec(&self.journal) {
            Ok(bytes) => bytes,
            Err(error) => {
                Warn.log(format_args!("无法编码同步历史: {error}"));
                return;
            }
        };
        let path = self.path.clone();
        match tokio::task::spawn_blocking(move || write_private(&path, &bytes, true)).await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => Warn.log(format_args!("无法保存同步历史: {error:#}")),
            Err(error) => Warn.log(format_args!("同步历史保存任务失败: {error}")),
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct HistoryQuery {
    limit: Option<usize>,
}

pub(crate) async fn endpoint(
    State(app): State<Arc<App>>,
    Query(query): Query<HistoryQuery>,
) -> Json<Vec<Entry>> {
    let history = app.history.lock().await;
    let limit = query
        .limit
        .unwrap_or(RETENTION)
        .min(history.journal.entries.len());
    Json(history.journal.entries[..limit].to_vec())
}

#[cfg(test)]
mod tests {
    use super::{Alert, Entry, Event, History, RETENTION};
    use crate::{RecordStatus, config::Config, ddns::Outcome};

    #[tokio::test]
    async fn history_retains_newest_entries_across_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let config = Config::read_or_create(&path).unwrap();
        let mut history = History::load(&path).unwrap();
        let entry = Entry {
            checked_at: 100,
            manual: false,
            ipv4: None,
            error: Some("检测失败".to_owned()),
            records: Vec::new(),
        };
        history.journal.entries = vec![entry; RETENTION];
        history
            .record(
                Entry {
                    checked_at: 200,
                    manual: true,
                    ipv4: Some("1.1.1.1".parse().unwrap()),
                    error: None,
                    records: vec![RecordStatus {
                        name: "example.com".to_owned(),
                        outcome: Some(Outcome::Updated),
                        error: None,
                    }],
                },
                &config,
            )
            .await;
        drop(history);

        let reloaded = History::load(&path).unwrap();
        let entries = &reloaded.journal.entries;
        assert_eq!(entries.len(), RETENTION);
        assert_eq!(entries[0].checked_at, 200);
        assert!(entries[0].manual);
        assert!(matches!(
            entries[0].records[0].outcome,
            Some(Outcome::Updated)
        ));
        assert!(entries[1].failed());
    }

    #[test]
    fn alerts_retry_while_relevant_and_recover_once() {
        let mut alert = Alert::default();
        assert_eq!(alert.observe(true, 2), None);
        assert_eq!(alert.observe(false, 2), None);
        assert_eq!(alert.observe(true, 2), None);
        assert_eq!(alert.observe(true, 2), Some(Event::Failure));
        assert_eq!(alert.observe(true, 2), Some(Event::Failure));
        alert.active = true;
        assert_eq!(alert.observe(true, 2), None);
        assert_eq!(alert.observe(false, 2), Some(Event::Recovery));
        assert_eq!(alert.observe(false, 2), Some(Event::Recovery));
        alert.active = false;
        assert_eq!(alert.observe(false, 2), None);
    }
}
