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

#[cfg(test)]
mod tests {
    use super::{AdminAuth, MAX_FAILURES, Rejection};
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    use sha2::{Digest, Sha256};
    use std::net::{IpAddr, Ipv4Addr};

    const TEST_TOKEN: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    fn auth() -> AdminAuth {
        let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(TEST_TOKEN));
        AdminAuth::new(format!("sha256:v1:{hash}"))
    }

    #[test]
    fn cooldown_is_scoped_to_the_reported_client() {
        let mut auth = auth();
        let first = Some(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1)));
        let second = Some(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 2)));
        for _ in 1..MAX_FAILURES {
            assert!(matches!(
                auth.verify("invalid", first),
                Err(Rejection::Invalid)
            ));
        }
        assert!(matches!(
            auth.verify("invalid", first),
            Err(Rejection::Cooldown(_))
        ));
        assert!(auth.verify(TEST_TOKEN, second).is_ok());
    }

    #[test]
    fn unidentified_requests_do_not_share_a_cooldown() {
        let mut auth = auth();
        for _ in 0..=MAX_FAILURES {
            assert!(matches!(
                auth.verify("invalid", None),
                Err(Rejection::Invalid)
            ));
        }
        assert!(auth.verify(TEST_TOKEN, None).is_ok());
    }
}
