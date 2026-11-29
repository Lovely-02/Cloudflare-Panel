use std::time::Duration;

use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::time::Instant;

use crate::credentials;

const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW: Duration = Duration::from_secs(300);
const COOLDOWN: Duration = Duration::from_secs(60);

pub struct AdminAuth {
    stored_hash: String,
    verified: Option<[u8; 32]>,
    failures: Vec<Instant>,
    blocked_until: Option<Instant>,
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
            failures: Vec::new(),
            blocked_until: None,
        }
    }

    pub fn stored_hash(&self) -> &str {
        &self.stored_hash
    }

    pub fn replace(&mut self, stored_hash: String, token: &str) {
        *self = Self::new(stored_hash);
        self.verified = Some(Sha256::digest(token).into());
    }

    pub fn verify(&mut self, token: &str) -> Result<String, Rejection> {
        let fingerprint: [u8; 32] = Sha256::digest(token).into();
        if self
            .verified
            .is_some_and(|cached| bool::from(cached.ct_eq(&fingerprint)))
        {
            return Ok(self.stored_hash.clone());
        }

        let now = Instant::now();
        if let Some(deadline) = self.blocked_until {
            if deadline > now {
                return Err(Rejection::Cooldown(deadline - now));
            }
            self.blocked_until = None;
            self.failures.clear();
        }

        if credentials::verify_admin(&self.stored_hash, token) {
            self.verified = Some(fingerprint);
            return Ok(self.stored_hash.clone());
        }
        self.failures
            .retain(|attempt| now.duration_since(*attempt) < FAILURE_WINDOW);
        self.failures.push(now);
        if self.failures.len() >= MAX_FAILURES {
            self.blocked_until = Some(Instant::now() + COOLDOWN);
            return Err(Rejection::Cooldown(COOLDOWN));
        }
        Err(Rejection::Invalid)
    }
}
