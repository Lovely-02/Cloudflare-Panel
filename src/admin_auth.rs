use std::{collections::HashMap, net::IpAddr, time::Duration};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::time::Instant;

use crate::{credentials, database::Database};

const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW: Duration = Duration::from_secs(300);
const COOLDOWN: Duration = Duration::from_secs(60);

const SESSION_LIFETIME_SECONDS: i64 = 30 * 24 * 60 * 60;
const MAX_SESSIONS: i64 = 128;

const MAX_TRACKED_SOURCES: usize = 1024;

#[derive(Default)]
struct SourceFailures {
    failures: Vec<Instant>,
    blocked_until: Option<Instant>,
}

pub struct AdminAuth {
    stored_hash: String,
    verified: Option<[u8; 32]>,
    sources: HashMap<IpAddr, SourceFailures>,
    database: Database,
}

pub enum Rejection {
    Invalid,
    Cooldown(Duration),
}

impl AdminAuth {
    pub fn new(stored_hash: String, database: Database) -> Self {
        Self {
            stored_hash,
            verified: None,
            sources: HashMap::new(),
            database,
        }
    }

    pub fn stored_hash(&self) -> &str {
        &self.stored_hash
    }

    pub fn replace(&mut self, stored_hash: String, token: &str) {
        self.stored_hash = stored_hash;
        self.sources.clear();
        self.verified = Some(Sha256::digest(token).into());
    }

    pub fn new_session_token() -> anyhow::Result<String> {
        Ok(URL_SAFE_NO_PAD.encode(credentials::random_bytes::<32>()?))
    }

    pub fn insert_session(&self, token: &str) -> rusqlite::Result<()> {
        self.insert_session_for(token, &self.stored_hash)
    }

    pub(crate) fn insert_session_for(
        &self,
        token: &str,
        stored_hash: &str,
    ) -> rusqlite::Result<()> {
        let now = chrono::Utc::now().timestamp();
        let id: [u8; 32] = Sha256::digest(token).into();
        let admin: [u8; 32] = Sha256::digest(stored_hash).into();
        let mut connection = self.database.connection();
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM sessions WHERE expires_at <= ?1", [now])?;
        transaction.execute(
            "INSERT INTO sessions (token_hash, admin_fingerprint, expires_at) VALUES (?1, ?2, ?3)",
            (
                id.as_slice(),
                admin.as_slice(),
                now + SESSION_LIFETIME_SECONDS,
            ),
        )?;
        transaction.execute(
            "DELETE FROM sessions WHERE rowid IN (
                SELECT rowid FROM sessions WHERE admin_fingerprint = ?1
                ORDER BY expires_at DESC, rowid DESC LIMIT -1 OFFSET ?2
            )",
            (admin.as_slice(), MAX_SESSIONS),
        )?;
        transaction.commit()
    }

    pub fn session(&self, token: &str) -> rusqlite::Result<Option<[u8; 32]>> {
        let id: [u8; 32] = Sha256::digest(token).into();
        let admin: [u8; 32] = Sha256::digest(&self.stored_hash).into();
        self.database.connection().query_row(
            "SELECT 1 FROM sessions WHERE token_hash = ?1 AND admin_fingerprint = ?2 AND expires_at > ?3",
            (id.as_slice(), admin.as_slice(), chrono::Utc::now().timestamp()),
            |_| Ok(id),
        ).optional()
    }

    pub fn revoke_session(&self, id: &[u8; 32]) -> rusqlite::Result<()> {
        self.database.connection().execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            [id.as_slice()],
        )?;
        Ok(())
    }

    pub fn matches_verified_key(&self, token: &str) -> bool {
        self.matches_verified_fingerprint(&Sha256::digest(token).into())
    }

    fn matches_verified_fingerprint(&self, fingerprint: &[u8; 32]) -> bool {
        self.verified
            .is_some_and(|cached| bool::from(cached.ct_eq(fingerprint)))
    }

    pub fn verify(&mut self, token: &str, source: Option<IpAddr>) -> Result<String, Rejection> {
        let fingerprint: [u8; 32] = Sha256::digest(token).into();
        if self.matches_verified_fingerprint(&fingerprint) {
            return Ok(self.stored_hash.clone());
        }

        let now = Instant::now();
        if let Some(deadline) = source
            .and_then(|ip| self.sources.get(&ip))
            .and_then(|entry| entry.blocked_until)
            .filter(|deadline| *deadline > now)
        {
            return Err(Rejection::Cooldown(deadline - now));
        }

        if credentials::verify_admin(&self.stored_hash, token) {
            self.verified = Some(fingerprint);
            return Ok(self.stored_hash.clone());
        }
        let Some(source) = source else {
            return Err(Rejection::Invalid);
        };
        self.sources.retain(|_, entry| match entry.blocked_until {
            Some(deadline) => deadline > now,
            None => {
                entry
                    .failures
                    .retain(|attempt| now.duration_since(*attempt) < FAILURE_WINDOW);
                !entry.failures.is_empty()
            }
        });
        if self.sources.len() >= MAX_TRACKED_SOURCES && !self.sources.contains_key(&source) {
            return Err(Rejection::Invalid);
        }
        let entry = self.sources.entry(source).or_default();
        entry.failures.push(now);
        if entry.failures.len() >= MAX_FAILURES {
            entry.blocked_until = Some(Instant::now() + COOLDOWN);
            return Err(Rejection::Cooldown(COOLDOWN));
        }
        Err(Rejection::Invalid)
    }
}

#[cfg(test)]
mod tests {
    use super::{AdminAuth, Database};

    #[test]
    fn sessions_can_be_revoked_and_expire() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let auth = AdminAuth::new(String::new(), Database::open(&path).unwrap());
        let token = AdminAuth::new_session_token().unwrap();
        let other = AdminAuth::new_session_token().unwrap();
        auth.insert_session(&token).unwrap();
        auth.insert_session(&other).unwrap();
        drop(auth);
        let auth = AdminAuth::new(String::new(), Database::open(&path).unwrap());

        let id = auth.session(&token).unwrap().unwrap();
        auth.revoke_session(&id).unwrap();
        assert!(auth.session(&token).unwrap().is_none());

        let other_id = auth.session(&other).unwrap().unwrap();
        auth.database
            .connection()
            .execute(
                "UPDATE sessions SET expires_at = 0 WHERE token_hash = ?1",
                [other_id.as_slice()],
            )
            .unwrap();
        assert!(auth.session(&other).unwrap().is_none());
    }

    #[test]
    fn replacing_the_admin_key_invalidates_existing_sessions() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let mut auth = AdminAuth::new(String::new(), Database::open(&path).unwrap());
        let token = AdminAuth::new_session_token().unwrap();
        auth.insert_session(&token).unwrap();
        assert!(auth.session(&token).unwrap().is_some());

        auth.replace("new hash".to_owned(), "replacement");
        assert!(auth.session(&token).unwrap().is_none());
    }
}
