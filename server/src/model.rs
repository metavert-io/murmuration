//! Shapes shared by ingest, analysis and the HTTP API.

use serde::{Deserialize, Serialize};

/// A token in the flock, seen through its deepest pool.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Token {
    pub id: String, // mint address
    pub symbol: String,
    pub name: String,
    pub image: Option<String>,
    pub pool: String,
    pub pool_name: String,
    /// Which side of the pool this token is on: "base" or "quote".
    pub side: String,
    pub dex: Option<String>,
    pub pool_created_at: Option<i64>, // unix seconds
    pub liquidity_usd: f64,
    pub volume_24h: f64,
    pub fdv_usd: Option<f64>,
    pub market_cap_usd: Option<f64>,
    pub price_usd: f64,
    pub change_24h: Option<f64>,
    pub buys_24h: u64,
    pub sells_24h: u64,
    pub traders_24h: u64,
    /// Where the brain met it: "top", "trending", "interest", ...
    pub sources: Vec<String>,
    /// The brain's attention tier for its pool: "hot" (streamed from Solana),
    /// "warm" (swept on a schedule) or "cold".
    #[serde(default)]
    pub tier: Option<String>,
    /// Why the brain gave it that tier, in its own words.
    #[serde(default)]
    pub tier_reason: Option<String>,
}

/// Hourly closes and volumes, oldest first.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Series {
    pub id: String,
    pub t: Vec<i64>,
    pub close: Vec<f64>,
    pub volume: Vec<f64>,
}

/// One trade, trimmed to what the art and the wallet graph need.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Trade {
    pub wallet: String,
    pub buy: bool,
    pub usd: f64,
    pub price_usd: f64,
    pub t: i64, // unix ms
    pub tx: String,
    /// The brain's evidence hash: the exact provider response behind it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct TokenTrades {
    pub id: String,
    pub pool: String,
    pub trades: Vec<Trade>,
}

/// Who holds a token and who has profited from it (refreshed every few hours).
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Holding {
    pub id: String,
    pub taken_at: i64,
    pub holders: Option<u64>,
    /// Percent of supply held by the top 10, 11-20, 21-40 and everyone else.
    pub top10: Option<f64>,
    pub top11_20: Option<f64>,
    pub top21_40: Option<f64>,
    pub rest: Option<f64>,
    pub dev_pct: Option<f64>,
    pub gt_score: Option<f64>,
    /// Daily holder counts (unix seconds, count), oldest first.
    pub holder_history: Vec<(i64, u64)>,
    /// The top wallets by realized profit on this token: (wallet, realized USD).
    pub winners: Vec<(String, f64)>,
}

/// Everything one ingest run gathered.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Harvest {
    pub taken_at: i64,
    pub tokens: Vec<Token>,
    pub series: Vec<Series>,
    pub trades: Vec<TokenTrades>,
    /// Five-minute candles over the last 48 hours, for lead-lag.
    #[serde(default)]
    pub fine: Vec<Series>,
    #[serde(default)]
    pub holdings: Vec<Holding>,
    /// Requests made to the brain for this harvest.
    pub calls_spent: u64,
}
