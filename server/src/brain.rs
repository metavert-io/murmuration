//! Client for matrioshka-brain's data API (`/api/v1`). The brain does all the
//! gathering from CoinGecko and Solana; Murmuration only reads what it has
//! already perceived, so nothing here spends provider credits.

use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// The brain answered 404: it doesn't have that (yet).
#[derive(Debug)]
pub struct NotFound(pub String);

impl std::fmt::Display for NotFound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "not found: {}", self.0)
    }
}

impl std::error::Error for NotFound {}

#[derive(Clone)]
pub struct Brain {
    http: reqwest::Client,
    /// e.g. `http://127.0.0.1:4361/api/v1` (no trailing slash).
    pub base: String,
    token: Option<Arc<String>>,
    /// Requests this process has made to the brain.
    pub calls: Arc<AtomicU64>,
}

/// Pools per batched request, to keep URLs well under common limits.
pub const BATCH: usize = 40;

impl Brain {
    pub fn new(base: String, token: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("murmuration/0.2")
            .timeout(Duration::from_secs(30))
            .build()
            .expect("http client");
        Brain {
            http,
            base: base.trim_end_matches('/').to_string(),
            token: token.filter(|t| !t.is_empty()).map(Arc::new),
            calls: Arc::new(AtomicU64::new(0)),
        }
    }

    fn req(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let mut r = self.http.request(method, format!("{}{}", self.base, path));
        if let Some(t) = &self.token {
            r = r.bearer_auth(t.as_str());
        }
        r
    }

    /// GET a path under the API base, with a couple of retries on 429/5xx.
    pub async fn get(&self, path: &str, query: &[(&str, String)]) -> Result<Value> {
        let mut wait = Duration::from_millis(500);
        for attempt in 0..3 {
            self.calls.fetch_add(1, Ordering::Relaxed);
            let res = self.req(reqwest::Method::GET, path).query(query).send().await;
            match res {
                Ok(r) if r.status().is_success() => {
                    return r.json::<Value>().await.with_context(|| format!("brain {path}: bad JSON"));
                }
                Ok(r) if (r.status().as_u16() == 429 || r.status().is_server_error()) && attempt < 2 => {}
                Ok(r) => {
                    let code = r.status();
                    let body: String = r.text().await.unwrap_or_default().chars().take(200).collect();
                    if code.as_u16() == 404 {
                        let msg = serde_json::from_str::<Value>(&body)
                            .ok()
                            .and_then(|v| v["error"].as_str().map(|x| x.to_string()))
                            .unwrap_or(body);
                        return Err(NotFound(msg).into());
                    }
                    return Err(anyhow!("brain {path}: {code} {body}"));
                }
                Err(e) if attempt < 2 => tracing::debug!(error = %e, "brain request failed; retrying"),
                Err(e) => return Err(anyhow!("brain {path}: {e}")),
            }
            tokio::time::sleep(wait).await;
            wait *= 2;
        }
        Err(anyhow!("brain {path}: gave up"))
    }

    /// GET raw bytes (for evidence), returning the content type too.
    pub async fn get_raw(&self, url_path: &str) -> Result<(String, bytes::Bytes)> {
        // Evidence lives beside the versioned API: `{origin}/api/evidence/{hash}`.
        let root = self.base.trim_end_matches("/api/v1");
        self.calls.fetch_add(1, Ordering::Relaxed);
        let mut r = self.http.get(format!("{root}{url_path}"));
        if let Some(t) = &self.token {
            r = r.bearer_auth(t.as_str());
        }
        let r = r.send().await?;
        if !r.status().is_success() {
            return Err(anyhow!("brain {url_path}: {}", r.status()));
        }
        let ct = r
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/json")
            .to_string();
        Ok((ct, r.bytes().await?))
    }

    /// Ask the brain to keep tracking pools or mints (`key` = "pools" or
    /// "mints") for `ttl` seconds. Needs the client token.
    pub async fn interest(&self, key: &str, addrs: &[String], ttl: i64) -> Result<Value> {
        if self.token.is_none() {
            return Err(anyhow!("no client token: set MB_CLIENT_TOKEN"));
        }
        self.calls.fetch_add(1, Ordering::Relaxed);
        let r = self
            .req(reqwest::Method::POST, "/interest")
            .json(&serde_json::json!({ key: addrs, "ttl": ttl }))
            .send()
            .await?;
        let code = r.status();
        let v: Value = r.json().await.unwrap_or(Value::Null);
        if !code.is_success() {
            return Err(anyhow!("brain /interest: {code} {v}"));
        }
        Ok(v)
    }

    pub fn has_token(&self) -> bool {
        self.token.is_some()
    }

    /// The stream URL (ws/wss) for these pools.
    pub fn stream_url(&self, pools: &[String], kinds: &str, features: bool) -> String {
        let ws = if let Some(rest) = self.base.strip_prefix("https://") {
            format!("wss://{rest}")
        } else if let Some(rest) = self.base.strip_prefix("http://") {
            format!("ws://{rest}")
        } else {
            self.base.clone()
        };
        format!("{ws}/stream?pools={}&kinds={kinds}&features={features}", pools.join(","))
    }

    pub fn token(&self) -> Option<&str> {
        self.token.as_deref().map(|s| s.as_str())
    }
}

/// A number from JSON that may arrive as a number or a string.
pub fn f(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
    .filter(|x: &f64| x.is_finite())
}

pub fn s(v: &Value) -> Option<String> {
    v.as_str().map(|x| x.to_string()).filter(|x| !x.is_empty())
}

/// Evidence hashes arrive as plain hex, or (from some routes) as Postgres
/// bytea text `\x…`. Normalise to plain lowercase hex.
pub fn evidence_hex(v: &Value) -> Option<String> {
    let raw = v.as_str()?;
    let h = raw.trim_start_matches("\\x").trim_start_matches("\\\\x").to_lowercase();
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then_some(h)
}

/// A time that may be RFC 3339 text, Unix seconds, or microseconds.
pub fn unix_secs(v: &Value) -> Option<i64> {
    match v {
        Value::String(t) => chrono::DateTime::parse_from_rfc3339(t).ok().map(|d| d.timestamp()),
        Value::Number(n) => {
            let x = n.as_f64()?;
            Some(if x > 1e14 { (x / 1e6) as i64 } else if x > 1e11 { (x / 1e3) as i64 } else { x as i64 })
        }
        _ => None,
    }
}
