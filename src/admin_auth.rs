use std::{collections::HashMap, net::IpAddr, time::Duration};

use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::time::Instant;

use crate::credentials;

const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW: Duration = Duration::from_secs(300);
const COOLDOWN: Duration = Duration::from_secs(60);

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
        }
    }

    pub fn stored_hash(&self) -> &str {
        &self.stored_hash
    }

    pub fn replace(&mut self, stored_hash: String, token: &str) {
        *self = Self::new(stored_hash);
        self.verified = Some(Sha256::digest(token).into());
    }

    pub fn verify(&mut self, token: &str, source: Option<IpAddr>) -> Result<String, Rejection> {
        let fingerprint: [u8; 32] = Sha256::digest(token).into();
        if self
            .verified
            .is_some_and(|cached| bool::from(cached.ct_eq(&fingerprint)))
        {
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
