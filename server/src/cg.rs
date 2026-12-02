//! CoinGecko Pro API client: one shared rate limiter, retries on 429/5xx,
//! and a running count of the calls this process has spent.

use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;
use tokio::time::{sleep, Instant};

pub const NETWORK: &str = "solana";

#[derive(Clone)]
pub struct CoinGecko {
    http: reqwest::Client,
    base: String,
    key: Arc<String>,
    gate: Arc<Mutex<Instant>>,
    spacing: Duration,
    pub calls: Arc<AtomicU64>,
}

impl CoinGecko {
    pub fn new(key: String, base: String, per_minute: u32) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("murmuration/0.1")
            .timeout(Duration::from_secs(30))
            .build()
            .expect("http client");
        CoinGecko {
            http,
            base,
            key: Arc::new(key),
            gate: Arc::new(Mutex::new(Instant::now())),
            spacing: Duration::from_millis(60_000 / per_minute.max(1) as u64),
            calls: Arc::new(AtomicU64::new(0)),
        }
    }

    async fn wait_turn(&self) {
        let mut next = self.gate.lock().await;
        let now = Instant::now();
        if *next > now {
            sleep(*next - now).await;
        }
        *next = Instant::now() + self.spacing;
    }

    /// GET a path under /api/v3 and return the JSON body.
    pub async fn get(&self, path: &str) -> Result<Value> {
        let url = format!("{}{}", self.base, path);
        let mut backoff = Duration::from_secs(2);
        for attempt in 0..5 {
            self.wait_turn().await;
            self.calls.fetch_add(1, Ordering::Relaxed);
            let resp = self
                .http
                .get(&url)
                .header("x-cg-pro-api-key", self.key.as_str())
                .header("accept", "application/json")
                .send()
                .await;
            match resp {
                Ok(r) => {
                    let status = r.status();
                    if status.is_success() {
                        return r.json::<Value>().await.with_context(|| format!("decode {path}"));
                    }
                    if status.as_u16() == 429 || status.is_server_error() {
                        tracing::warn!(%path, %status, attempt, "coingecko retry");
                        sleep(backoff).await;
                        backoff *= 2;
                        continue;
                    }
                    let body = r.text().await.unwrap_or_default();
                    return Err(anyhow!("coingecko {status} for {path}: {}", truncate(&body, 200)));
                }
                Err(e) => {
                    tracing::warn!(%path, error = %e, attempt, "coingecko transport error");
                    sleep(backoff).await;
                    backoff *= 2;
                }
            }
        }
        Err(anyhow!("coingecko gave up on {path}"))
    }
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

// ---- small JSON helpers -------------------------------------------------

pub fn f(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse::<f64>().ok(),
        _ => None,
    }
    .filter(|x| x.is_finite())
}

pub fn s(v: &Value) -> Option<String> {
    v.as_str().map(|x| x.to_string())
}

/// "solana_ABC" -> "ABC"
pub fn strip_network(id: &str) -> String {
    id.strip_prefix("solana_").unwrap_or(id).to_string()
}
