use std::{
    io::ErrorKind,
    path::Path,
    sync::{Arc, Mutex, MutexGuard},
};

use anyhow::{Context, Result};
use rusqlite::Connection;

use crate::config::write_private;

#[derive(Clone)]
pub(crate) struct Database(Arc<Mutex<Connection>>);

impl Database {
    pub(crate) fn open(config_path: &Path) -> Result<Self> {
        let path = config_path.with_file_name("data.db");
        if !path.try_exists()?
            && let Err(error) = write_private(&path, &[], false)
            && !error.chain().any(|cause| {
                cause
                    .downcast_ref::<std::io::Error>()
                    .is_some_and(|io| io.kind() == ErrorKind::AlreadyExists)
                    || cause
                        .downcast_ref::<tempfile::PersistError>()
                        .is_some_and(|persist| persist.error.kind() == ErrorKind::AlreadyExists)
            })
        {
            return Err(error).with_context(|| format!("无法创建 {}", path.display()));
        }
        let connection =
            Connection::open(&path).with_context(|| format!("无法打开 {}", path.display()))?;
        Self::initialize(connection)
    }

    fn initialize(connection: Connection) -> Result<Self> {
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS sessions (
                token_hash BLOB PRIMARY KEY NOT NULL,
                admin_fingerprint BLOB NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_history (
                id INTEGER PRIMARY KEY,
                checked_at INTEGER NOT NULL,
                entry_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_alert (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                state_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS logs (
                id INTEGER PRIMARY KEY,
                timestamp TEXT NOT NULL,
                level TEXT NOT NULL,
                message TEXT NOT NULL
            );",
        )?;
        Ok(Self(Arc::new(Mutex::new(connection))))
    }

    pub(crate) fn connection(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().expect("SQLite connection mutex poisoned")
    }
}
