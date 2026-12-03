use std::{collections::HashMap, net::IpAddr, time::Duration};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::time::Instant;

use crate::credentials;

const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW: Duration = Duration::from_secs(300);
const COOLDOWN: Duration = Duration::from_secs(60);

const SESSION_LIFETIME: Duration = Duration::from_secs(12 * 60 * 60);
const MAX_SESSIONS: usize = 128;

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
    sessions: HashMap<[u8; 32], Instant>,
}

pub enum Rejection {
    Invalid,
    Cooldown(Duration),
}

impl AdminAuth {
    pub fn new(stored_hash: String) -> Self {
        Self {
            stored_hash,
            verified: None,
            sources: HashMap::new(),
            sessions: HashMap::new(),
        }
    }

    pub fn stored_hash(&self) -> &str {
        &self.stored_hash
    }

    pub fn replace(&mut self, stored_hash: String, token: &str) {
        *self = Self::new(stored_hash);
        self.verified = Some(Sha256::digest(token).into());
    }

    pub fn new_session_token() -> anyhow::Result<String> {
        Ok(URL_SAFE_NO_PAD.encode(credentials::random_bytes::<32>()?))
    }

    pub fn insert_session(&mut self, token: &str) {
        let now = Instant::now();
        self.sessions.retain(|_, expires| *expires > now);
        if self.sessions.len() >= MAX_SESSIONS
            && let Some(oldest) = self
                .sessions
                .iter()
                .min_by_key(|(_, expires)| *expires)
                .map(|(id, _)| *id)
        {
            self.sessions.remove(&oldest);
        }
        self.sessions
            .insert(Sha256::digest(token).into(), now + SESSION_LIFETIME);
    }

    pub fn session(&self, token: &str) -> Option<[u8; 32]> {
        let id = Sha256::digest(token).into();
        self.sessions
            .get(&id)
            .filter(|expires| **expires > Instant::now())
            .map(|_| id)
    }

    pub fn revoke_session(&mut self, id: &[u8; 32]) {
        self.sessions.remove(id);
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
    use super::{AdminAuth, Instant};

    #[test]
    fn sessions_can_be_revoked_and_expire() {
        let mut auth = AdminAuth::new(String::new());
        let token = AdminAuth::new_session_token().unwrap();
        let other = AdminAuth::new_session_token().unwrap();
        auth.insert_session(&token);
        auth.insert_session(&other);

        let id = auth.session(&token).unwrap();
        auth.revoke_session(&id);
        assert!(auth.session(&token).is_none());

        let other_id = auth.session(&other).unwrap();
        auth.sessions.insert(other_id, Instant::now());
        assert!(auth.session(&other).is_none());
    }

    #[test]
    fn replacing_the_admin_key_invalidates_existing_sessions() {
        let mut auth = AdminAuth::new(String::new());
        let token = AdminAuth::new_session_token().unwrap();
        auth.insert_session(&token);
        assert!(auth.session(&token).is_some());

        auth.replace(String::new(), "replacement");
        assert!(auth.session(&token).is_none());
    }
}
