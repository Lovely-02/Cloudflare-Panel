use std::{
    collections::VecDeque,
    net::Ipv4Addr,
    sync::{Arc, RwLock},
    time::Duration,
};

use anyhow::Result;
use axum::{
    Json,
    extract::{Query, State},
    response::{IntoResponse, Response},
};
use reqwest::{Client, redirect::Policy};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::{Mutex, OwnedMutexGuard};

use crate::{
    App, config::Config, database::Database, logging::Level::Warn, sync_service::RecordStatus,
};

const RETENTION: usize = 200;

#[derive(Deserialize, Serialize)]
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

#[derive(Clone, Default, Deserialize, Serialize)]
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

pub(crate) struct History {
    entries: RwLock<VecDeque<Arc<Entry>>>,
    writer: Arc<Mutex<Writer>>,
    client: Client,
}

// Preserve write/notification order without holding up history reads during Webhook I/O.
pub(crate) struct Writer {
    database: Database,
    client: Client,
    alert: Alert,
    pending: VecDeque<Arc<Entry>>,
}

impl History {
    pub(crate) fn load(database: Database) -> Result<Self> {
        let (entries, alert) = load_journal(&database)?;
        let client = Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(8))
            .build()?;
        let writer = Writer {
            database,
            client: client.clone(),
            alert,
            pending: VecDeque::new(),
        };
        Ok(Self {
            entries: RwLock::new(entries),
            writer: Arc::new(Mutex::new(writer)),
            client,
        })
    }

    pub(crate) fn webhook_client(&self) -> Client {
        self.client.clone()
    }

    pub(crate) async fn writer(&self) -> OwnedMutexGuard<Writer> {
        Arc::clone(&self.writer).lock_owned().await
    }

    pub(crate) fn append(&self, entry: Entry) -> Arc<Entry> {
        let entry = Arc::new(entry);
        let mut entries = self.entries.write().expect("history lock poisoned");
        entries.push_front(Arc::clone(&entry));
        entries.truncate(RETENTION);
        entry
    }

    fn recent(&self, limit: usize) -> Vec<Arc<Entry>> {
        let entries = self.entries.read().expect("history lock poisoned");
        entries.iter().take(limit).cloned().collect()
    }
}

impl Writer {
    pub(crate) async fn record(&mut self, entry: Arc<Entry>, config: &Config) {
        let url = config.webhook_url.as_deref();
        let target = url.map(|url| Sha256::digest(url).into());
        let alert = &mut self.alert;
        if alert.target != target {
            *alert = Alert {
                target,
                ..Alert::default()
            };
        }
        let event =
            url.and_then(|_| alert.observe(entry.failed(), config.webhook_failure_threshold));
        // Keep uncommitted entries for retry, bounded even if storage stays offline.
        self.pending.push_front(Arc::clone(&entry));
        self.pending.truncate(RETENTION);
        self.persist().await;

        if let (Some(url), Some(event)) = (url, event) {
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
                    self.alert.active = event == Event::Failure;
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

    async fn persist(&mut self) {
        let pending = self.pending.clone();
        let alert = self.alert.clone();
        let database = self.database.clone();
        match tokio::task::spawn_blocking(move || save_journal(&database, &pending, &alert)).await {
            Ok(Ok(())) => self.pending.clear(),
            Ok(Err(error)) => Warn.log(format_args!("无法保存同步历史: {error:#}")),
            Err(error) => Warn.log(format_args!("同步历史保存任务失败: {error}")),
        }
    }
}

fn load_journal(database: &Database) -> Result<(VecDeque<Arc<Entry>>, Alert)> {
    let connection = database.connection();
    let alert: Option<String> = connection
        .query_row(
            "SELECT state_json FROM sync_alert WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let alert = alert
        .as_deref()
        .map(serde_json::from_str)
        .transpose()?
        .unwrap_or_default();
    let mut statement =
        connection.prepare("SELECT entry_json FROM sync_history ORDER BY id DESC LIMIT ?1")?;
    let rows = statement.query_map([i64::try_from(RETENTION)?], |row| row.get::<_, String>(0))?;
    let entries = rows
        .map(|row| Ok(Arc::new(serde_json::from_str(&row?)?)))
        .collect::<Result<_>>()?;
    Ok((entries, alert))
}

fn save_journal(database: &Database, pending: &VecDeque<Arc<Entry>>, alert: &Alert) -> Result<()> {
    let mut connection = database.connection();
    let transaction = connection.transaction()?;
    if !pending.is_empty() {
        let mut insert = transaction
            .prepare("INSERT INTO sync_history (checked_at, entry_json) VALUES (?1, ?2)")?;
        for entry in pending.iter().rev() {
            insert.execute((
                i64::try_from(entry.checked_at)?,
                serde_json::to_string(entry.as_ref())?,
            ))?;
        }
        transaction.execute(
            "DELETE FROM sync_history WHERE id <= (
                    SELECT id FROM sync_history ORDER BY id DESC LIMIT 1 OFFSET ?1
                 )",
            [i64::try_from(RETENTION)?],
        )?;
    }
    transaction.execute(
        "INSERT INTO sync_alert (id, state_json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json",
        [serde_json::to_string(alert)?],
    )?;
    transaction.commit()?;
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct HistoryQuery {
    limit: Option<usize>,
}

pub(crate) async fn endpoint(
    State(app): State<Arc<App>>,
    Query(query): Query<HistoryQuery>,
) -> Response {
    let entries = app.history.recent(query.limit.unwrap_or(RETENTION));
    Json(entries.iter().map(Arc::as_ref).collect::<Vec<_>>()).into_response()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::{Alert, Database, Entry, Event, History, RETENTION, save_journal};
    use crate::{config::Config, ddns::Outcome, sync_service::RecordStatus};

    fn failed_entry(checked_at: u64) -> Entry {
        Entry {
            checked_at,
            manual: false,
            ipv4: None,
            error: Some("检测失败".to_owned()),
            records: Vec::new(),
        }
    }

    #[tokio::test]
    async fn history_retains_newest_entries_across_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let config = Config::read_or_create(&path).unwrap();
        let database = Database::open(&path).unwrap();
        let seed = (0..RETENTION)
            .rev()
            .map(|id| Arc::new(failed_entry(id as u64)))
            .collect();
        save_journal(&database, &seed, &Alert::default()).unwrap();

        let history = History::load(database.clone()).unwrap();
        let mut writer = history.writer().await;
        let before = database.connection().total_changes();
        let entry = history.append(Entry {
            checked_at: 200,
            manual: true,
            ipv4: Some("1.1.1.1".parse().unwrap()),
            error: None,
            records: vec![RecordStatus {
                name: "example.com".to_owned(),
                outcome: Some(Outcome::Updated),
                error: None,
                details: None,
            }],
        });
        // The latest status is visible even before persistence/notification completes.
        assert!(history.recent(0).is_empty());
        assert_eq!(history.recent(1)[0].checked_at, 200);
        writer.record(entry, &config).await;
        // Insert one row, expire the oldest, and update the alert.
        assert_eq!(database.connection().total_changes() - before, 3);
        drop(writer);
        drop(history);
        drop(database);

        let reloaded = History::load(Database::open(&path).unwrap()).unwrap();
        let entries = reloaded.recent(usize::MAX);
        assert_eq!(entries.len(), RETENTION);
        assert_eq!(entries[0].checked_at, 200);
        assert!(entries[0].manual);
        assert!(matches!(
            entries[0].records[0].outcome,
            Some(Outcome::Updated)
        ));
        assert!(entries[1].failed());
        assert_eq!(entries.last().unwrap().checked_at, 1);
    }

    #[tokio::test]
    async fn failed_transaction_retries_in_order_without_duplicates() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let config = Config::read_or_create(&path).unwrap();
        let database = Database::open(&path).unwrap();
        let history = History::load(database.clone()).unwrap();
        let mut writer = history.writer().await;

        database
            .connection()
            .execute_batch(
                "CREATE TEMP TRIGGER fail_alert BEFORE INSERT ON sync_alert
             BEGIN SELECT RAISE(FAIL, '测试模拟写入失败'); END;",
            )
            .unwrap();
        writer
            .record(history.append(failed_entry(100)), &config)
            .await;
        assert!(
            History::load(database.clone())
                .unwrap()
                .recent(1)
                .is_empty()
        );

        database
            .connection()
            .execute_batch("DROP TRIGGER fail_alert")
            .unwrap();
        writer
            .record(history.append(failed_entry(200)), &config)
            .await;
        // Successful webhook delivery only changes alert state.
        let before = database.connection().total_changes();
        writer.alert.active = true;
        writer.persist().await;
        assert_eq!(database.connection().total_changes() - before, 1);

        let restored = History::load(database).unwrap();
        let entries = restored.recent(RETENTION);
        assert_eq!(entries.len(), 2);
        assert_eq!((entries[0].checked_at, entries[1].checked_at), (200, 100));
        assert!(restored.writer().await.alert.active);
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
