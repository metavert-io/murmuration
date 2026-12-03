//! Live trades from matrioshka-brain's stream, relayed to browsers. The brain
//! holds one upstream subscription and fans it out to every client, so a
//! viewer here costs no provider credits. The socket to the brain is open only
//! while at least one browser is listening.

use crate::brain::Brain;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, RwLock};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

#[derive(Clone, Debug, Serialize)]
pub struct LiveTrade {
    /// Token mint the pool belongs to in the sky.
    pub id: String,
    pub buy: bool,
    pub usd: f64,
    pub price: f64,
    pub wallet: String,
    pub t: i64,
    /// The brain's evidence hash for this trade, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<String>,
}

#[derive(Clone)]
pub struct Live {
    pub tx: broadcast::Sender<LiveTrade>,
    pub listeners: Arc<AtomicUsize>,
    /// pool address -> token id
    pub pools: Arc<RwLock<HashMap<String, String>>>,
    pub messages_today: Arc<AtomicU64>,
    day: Arc<AtomicU64>,
    pub status: Arc<RwLock<String>>,
    /// Bumped whenever the pool set changes, so a session can re-subscribe.
    pub generation: Arc<AtomicU64>,
}

impl Live {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(4096);
        Live {
            tx,
            listeners: Arc::new(AtomicUsize::new(0)),
            pools: Arc::new(RwLock::new(HashMap::new())),
            messages_today: Arc::new(AtomicU64::new(0)),
            day: Arc::new(AtomicU64::new(0)),
            status: Arc::new(RwLock::new("idle".into())),
            generation: Arc::new(AtomicU64::new(0)),
        }
    }

    fn count(&self) {
        let today = (chrono::Utc::now().timestamp() / 86_400) as u64;
        if self.day.swap(today, Ordering::Relaxed) != today {
            self.messages_today.store(0, Ordering::Relaxed);
        }
        self.messages_today.fetch_add(1, Ordering::Relaxed);
    }

    async fn set_status(&self, s: &str) {
        *self.status.write().await = s.to_string();
    }

    /// Runs forever: connect while someone listens, idle otherwise.
    pub async fn run(self, brain: Brain) {
        let mut backoff = Duration::from_secs(2);
        loop {
            if self.listeners.load(Ordering::Relaxed) == 0 || self.pools.read().await.is_empty() {
                self.set_status("idle").await;
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            match self.session(&brain).await {
                Ok(()) => backoff = Duration::from_secs(2),
                Err(e) => {
                    tracing::warn!(error = %e, "brain stream ended");
                    self.set_status("reconnecting").await;
                    tokio::time::sleep(backoff).await;
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                }
            }
        }
    }

    async fn session(&self, brain: &Brain) -> anyhow::Result<()> {
        let generation = self.generation.load(Ordering::Relaxed);
        let pools: Vec<String> = self.pools.read().await.keys().cloned().collect();
        let mut req = brain.stream_url(&pools, "trade", false).into_client_request()?;
        if let Some(t) = brain.token() {
            req.headers_mut().insert("authorization", format!("Bearer {t}").parse()?);
        }
        let (ws, _) = tokio_tungstenite::connect_async(req)
            .await
            .map_err(|e| anyhow::anyhow!("connect: {e}"))?;
        let (mut sink, mut stream) = ws.split();
        self.set_status(&format!("live: {} pools", pools.len())).await;
        tracing::info!(pools = pools.len(), "brain stream subscribed");

        let mut idle_since: Option<tokio::time::Instant> = None;
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                msg = stream.next() => {
                    let Some(msg) = msg else { anyhow::bail!("stream closed") };
                    match msg? {
                        Message::Text(t) => self.on_text(&t).await,
                        Message::Ping(p) => sink.send(Message::Pong(p)).await?,
                        Message::Close(_) => anyhow::bail!("brain closed the stream"),
                        _ => {}
                    }
                }
                _ = tick.tick() => {
                    if self.listeners.load(Ordering::Relaxed) == 0 {
                        let since = *idle_since.get_or_insert_with(tokio::time::Instant::now);
                        if since.elapsed() > Duration::from_secs(45) {
                            let _ = sink.send(Message::Close(None)).await;
                            tracing::info!("brain stream closed: nobody listening");
                            return Ok(());
                        }
                    } else {
                        idle_since = None;
                    }
                    // A new harvest chose different pools: reconnect with them.
                    if self.generation.load(Ordering::Relaxed) != generation {
                        let _ = sink.send(Message::Close(None)).await;
                        tracing::info!("live pools changed; re-subscribing");
                        return Ok(());
                    }
                }
            }
        }
    }

    async fn on_text(&self, t: &str) {
        let Ok(v) = serde_json::from_str::<Value>(t) else { return };
        if v["type"] != "event" || v["kind"] != "trade" {
            return;
        }
        let pool = v["pool"].as_str().unwrap_or_default();
        let pools = self.pools.read().await;
        let Some(id) = pools.get(pool) else { return };
        if let Some(trade) = parse_event(id, &v["event"]) {
            self.count();
            let _ = self.tx.send(trade);
        }
    }
}

/// A brain trade event (`{event_time, evidence, body: {Trade: {...}}}`) as a
/// live trade. The brain reports trades from the base token's side, which is
/// the token's side for every pool in the flock.
fn parse_event(id: &str, ev: &Value) -> Option<LiveTrade> {
    let tr = &ev["body"]["Trade"];
    if tr.is_null() {
        return None;
    }
    let micros = ev["event_time"].as_i64().or_else(|| ev["event_time"].as_f64().map(|x| x as i64))?;
    Some(LiveTrade {
        id: id.to_string(),
        buy: tr["side"].as_str().map(|s| s.eq_ignore_ascii_case("buy")).unwrap_or(false),
        usd: tr["volume_usd"].as_f64().unwrap_or(0.0),
        price: tr["price_usd"].as_f64().unwrap_or(0.0),
        wallet: tr["trader"].as_str().unwrap_or_default().to_string(),
        t: micros / 1000,
        evidence: ev["evidence"]["hash"]
            .as_str()
            .or_else(|| ev["evidence"].as_str())
            .map(|s| s.to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn trade_event_parses() {
        let ev = json!({
            "seq": 7, "event_time": 1796274847000000i64, "available_at": 1796274848000000i64,
            "source": "CoinGeckoWs", "instrument": 9, "evidence": null,
            "body": { "Trade": { "id": "x", "side": "Buy", "base_amount": 1.0, "quote_amount": 2.0,
                                 "price_usd": 0.5, "volume_usd": 42.0, "trader": "W", "block": 1 } }
        });
        let t = parse_event("mint", &ev).unwrap();
        assert!(t.buy);
        assert_eq!(t.usd, 42.0);
        assert_eq!(t.t, 1796274847000);
        assert_eq!(t.wallet, "W");
        assert!(parse_event("mint", &json!({ "body": { "Bar": {} } })).is_none());
    }
}
