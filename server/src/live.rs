//! Live trades from CoinGecko's WebSocket (OnchainTrade, channel G2),
//! relayed to browsers. The upstream socket is open only while at least one
//! browser is listening, and stops for the day at a credit budget (each
//! message costs 0.1 credit).

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, RwLock};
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
}

#[derive(Clone)]
pub struct Live {
    pub tx: broadcast::Sender<LiveTrade>,
    pub listeners: Arc<AtomicUsize>,
    /// pool address -> (token id, token side)
    pub pools: Arc<RwLock<HashMap<String, (String, String)>>>,
    pub messages_today: Arc<AtomicU64>,
    pub day: Arc<AtomicU64>,
    pub budget_messages: u64,
    pub status: Arc<RwLock<String>>,
    /// Bumped whenever the pool set changes, so a session can re-subscribe.
    pub generation: Arc<AtomicU64>,
}

impl Live {
    pub fn new(credit_budget_per_day: u64) -> Self {
        let (tx, _) = broadcast::channel(4096);
        Live {
            tx,
            listeners: Arc::new(AtomicUsize::new(0)),
            pools: Arc::new(RwLock::new(HashMap::new())),
            messages_today: Arc::new(AtomicU64::new(0)),
            day: Arc::new(AtomicU64::new(0)),
            budget_messages: credit_budget_per_day * 10,
            status: Arc::new(RwLock::new("idle".into())),
            generation: Arc::new(AtomicU64::new(0)),
        }
    }

    fn over_budget(&self) -> bool {
        let today = (chrono::Utc::now().timestamp() / 86_400) as u64;
        if self.day.swap(today, Ordering::Relaxed) != today {
            self.messages_today.store(0, Ordering::Relaxed);
        }
        self.messages_today.load(Ordering::Relaxed) >= self.budget_messages
    }

    async fn set_status(&self, s: &str) {
        *self.status.write().await = s.to_string();
    }

    /// Runs forever: connect while someone listens, idle otherwise.
    pub async fn run(self, key: String) {
        let mut backoff = Duration::from_secs(2);
        loop {
            if self.listeners.load(Ordering::Relaxed) == 0 || self.pools.read().await.is_empty() {
                self.set_status("idle").await;
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            if self.over_budget() {
                self.set_status("resting: daily credit budget reached").await;
                tokio::time::sleep(Duration::from_secs(60)).await;
                continue;
            }
            match self.session(&key).await {
                Ok(()) => backoff = Duration::from_secs(2),
                Err(e) => {
                    tracing::warn!(error = %e, "live socket ended");
                    self.set_status("reconnecting").await;
                    tokio::time::sleep(backoff).await;
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                }
            }
        }
    }

    async fn session(&self, key: &str) -> anyhow::Result<()> {
        let url = format!("wss://stream.coingecko.com/v1?x_cg_pro_api_key={key}");
        let (ws, _) = tokio_tungstenite::connect_async(url.as_str())
            .await
            .map_err(|e| anyhow::anyhow!("connect: {}", redact(&e.to_string(), key)))?;
        let (mut sink, mut stream) = ws.split();
        let ident = json!({ "channel": "OnchainTrade" }).to_string();
        sink.send(Message::Text(json!({ "command": "subscribe", "identifier": ident }).to_string().into())).await?;
        let generation = self.generation.load(Ordering::Relaxed);
        let pools: Vec<String> = self.pools.read().await.keys().map(|p| format!("solana:{p}")).collect();
        let data = json!({ "network_id:pool_addresses": pools, "action": "set_pools" }).to_string();
        sink.send(Message::Text(json!({ "command": "message", "identifier": ident, "data": data }).to_string().into()))
            .await?;
        self.set_status(&format!("live: {} pools", pools.len())).await;
        tracing::info!(pools = pools.len(), "live socket subscribed");

        let mut idle_since: Option<tokio::time::Instant> = None;
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                msg = stream.next() => {
                    let Some(msg) = msg else { anyhow::bail!("stream closed") };
                    match msg? {
                        Message::Text(t) => self.on_text(&t).await,
                        Message::Ping(p) => sink.send(Message::Pong(p)).await?,
                        Message::Close(_) => anyhow::bail!("server closed"),
                        _ => {}
                    }
                }
                _ = tick.tick() => {
                    if self.listeners.load(Ordering::Relaxed) == 0 {
                        let since = *idle_since.get_or_insert_with(tokio::time::Instant::now);
                        if since.elapsed() > Duration::from_secs(45) {
                            let _ = sink.send(Message::Close(None)).await;
                            tracing::info!("live socket closed: nobody listening");
                            return Ok(());
                        }
                    } else {
                        idle_since = None;
                    }
                    if self.over_budget() {
                        let _ = sink.send(Message::Close(None)).await;
                        return Ok(());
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
        // Server pings in ActionCable style; nothing to answer.
        if v.get("c").and_then(|c| c.as_str()) != Some("G2") {
            if let Some(m) = v.get("message").and_then(|m| m.as_str()) {
                tracing::debug!(message = m, "live control");
            }
            return;
        }
        self.messages_today.fetch_add(1, Ordering::Relaxed);
        let pa = v["pa"].as_str().unwrap_or_default();
        let pools = self.pools.read().await;
        let Some((id, side)) = pools.get(pa) else { return };
        let base_buy = v["ty"].as_str() == Some("b");
        let trade = LiveTrade {
            id: id.clone(),
            buy: if side == "base" { base_buy } else { !base_buy },
            usd: v["vo"].as_f64().unwrap_or(0.0),
            // "pu" is the base token's USD price; unknown for quote-side tokens.
            price: if side == "base" { v["pu"].as_f64().unwrap_or(0.0) } else { 0.0 },
            wallet: v["txf"].as_str().unwrap_or_default().to_string(),
            t: v["t"].as_i64().unwrap_or(0),
        };
        let _ = self.tx.send(trade);
    }
}

fn redact(s: &str, key: &str) -> String {
    if key.is_empty() {
        s.to_string()
    } else {
        s.replace(key, "***")
    }
}
