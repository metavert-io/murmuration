//! Gathers the flock from matrioshka-brain: which Solana tokens it is
//! watching, their hourly and five-minute history, the wallets behind their
//! recent trades, and who holds them. The brain has already perceived all of
//! this (from CoinGecko and Solana), so a harvest spends no provider credits.

use crate::brain::{evidence_hex, f, s, unix_secs, Brain, BATCH};
use crate::model::{Harvest, Holding, Series, Token, TokenTrades, Trade};
use anyhow::Result;
use chrono::Utc;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::Ordering;

pub const WSOL: &str = "So11111111111111111111111111111111111111112";

/// Hours of hourly history per token (14 days).
pub const HISTORY_HOURS: usize = 336;

const MIN_LIQUIDITY_USD: f64 = 25_000.0;

fn is_stable(symbol: &str, price: f64) -> bool {
    let up = symbol.to_uppercase();
    const KNOWN: [&str; 14] = [
        "USDC", "USDT", "PYUSD", "USDS", "USDE", "USD1", "EURC", "FDUSD", "DAI", "UXD", "USDH", "USDG",
        "USDY", "SUSD",
    ];
    if KNOWN.contains(&up.as_str()) {
        return true;
    }
    up.contains("USD") && (price - 1.0).abs() < 0.03
}

/// The brain's names for where it met a pool, in Murmuration's words.
fn source_name(s: &str) -> String {
    match s {
        "top_volume" => "top".into(),
        s if s.starts_with("trending") => "trending".into(),
        s if s.starts_with("new") => "new".into(),
        other => other.to_string(),
    }
}

/// One brain universe row as a token in the flock, or None if it isn't one.
fn token_of(p: &Value) -> Option<Token> {
    let st = &p["stats"];
    let base = &p["base"];
    let quote = &p["quote"];
    // The brain's bars and trades are the base token's; a pool whose traded
    // token is the quote can't be drawn from them.
    if p["token_side"].as_str() == Some("quote") {
        return None;
    }
    let mint = s(&base["mint"])?;
    let sym = s(&base["symbol"])?;
    let price = f(&st["price_usd"]).unwrap_or(0.0);
    let liq = f(&st["reserve_usd"]).unwrap_or(0.0);
    // No Solana pool holds billions; such figures are broken or fake pools.
    if liq < MIN_LIQUIDITY_USD || liq > 3.0e9 || price <= 0.0 {
        return None;
    }
    // The brain describes every pool from its base token, and its bars and
    // trades are the base token's. A stablecoin base (USDC/SOL, USDT/USDC)
    // is not a token in the flock. SOL/USDC is SOL's own pool; SOL paired
    // with something else would be about the other token, which the brain's
    // base-side series cannot show, so it is skipped too.
    if is_stable(&sym, price) {
        return None;
    }
    let qsym = s(&quote["symbol"]).unwrap_or_default();
    let quote_stable = is_stable(&qsym, f(&st["quote_price_usd"]).unwrap_or(1.0));
    if mint == WSOL && !quote_stable {
        return None;
    }
    if f(&p["volume_h24_usd"]).or_else(|| f(&st["volume_h24_usd"])).unwrap_or(0.0) <= 0.0 {
        return None;
    }
    // A pool deeper than the whole token is worth is a broken listing.
    let fdv = f(&st["fdv_usd"]);
    if let Some(v) = fdv {
        if v > 0.0 && liq > v * 2.5 && mint != WSOL {
            return None;
        }
    }
    let mut sources: Vec<String> = p["sources"]
        .as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str()).map(source_name).collect())
        .unwrap_or_default();
    sources.dedup();
    let buyers = st["buyers_h24"].as_u64().unwrap_or(0);
    let sellers = st["sellers_h24"].as_u64().unwrap_or(0);
    Some(Token {
        id: mint,
        symbol: sym,
        name: s(&base["name"]).unwrap_or_default(),
        image: s(&base["image_url"]).filter(|u| u.starts_with("http") && !u.contains("missing")),
        pool: s(&p["address"])?,
        pool_name: s(&p["name"]).unwrap_or_default(),
        side: "base".into(),
        dex: s(&p["dex"]),
        pool_created_at: unix_secs(&p["created_at"]),
        liquidity_usd: liq,
        volume_24h: f(&p["volume_h24_usd"]).or_else(|| f(&st["volume_h24_usd"])).unwrap_or(0.0),
        fdv_usd: fdv,
        market_cap_usd: f(&st["market_cap_usd"]),
        price_usd: price,
        change_24h: f(&st["change_h24"]),
        buys_24h: st["buys_h24"].as_u64().unwrap_or(0),
        sells_24h: st["sells_h24"].as_u64().unwrap_or(0),
        traders_24h: buyers + sellers,
        sources,
        tier: s(&p["tier"]),
        tier_reason: s(&p["tier_reason"]),
    })
}

/// Who is in the flock right now: the brain's hot and warm pools, one pool
/// per token (the deepest), ranked so both whales and sparks make it.
pub async fn universe(brain: &Brain, max: usize) -> Result<Vec<Token>> {
    let v = brain.get("/universe", &[("tier", "hot,warm".into())]).await?;
    let mut by_id: HashMap<String, Token> = HashMap::new();
    for p in v["pools"].as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let Some(t) = token_of(p) else { continue };
        match by_id.get_mut(&t.id) {
            Some(cur) => {
                let mut srcs = cur.sources.clone();
                for s in &t.sources {
                    if !srcs.contains(s) {
                        srcs.push(s.clone());
                    }
                }
                // A hot pool is better seen than a deeper warm one.
                let hotter = t.tier.as_deref() == Some("hot") && cur.tier.as_deref() != Some("hot");
                let colder = cur.tier.as_deref() == Some("hot") && t.tier.as_deref() != Some("hot");
                if hotter || (!colder && t.liquidity_usd > cur.liquidity_usd) {
                    *cur = t;
                }
                cur.sources = srcs;
            }
            None => {
                by_id.insert(t.id.clone(), t);
            }
        }
    }
    let mut toks: Vec<Token> = by_id.into_values().collect();
    toks.sort_by(|a, b| {
        let sa = a.liquidity_usd.max(1.0).ln() + a.volume_24h.max(1.0).ln();
        let sb = b.liquidity_usd.max(1.0).ln() + b.volume_24h.max(1.0).ln();
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });
    toks.truncate(max);
    Ok(toks)
}

/// Bars for many pools at once, keyed by pool address, oldest first.
pub async fn bars(brain: &Brain, pools: &[String], tf: &str, span_secs: i64) -> Result<HashMap<String, Series>> {
    let from = (Utc::now().timestamp() - span_secs).to_string();
    let mut out = HashMap::new();
    for chunk in pools.chunks(BATCH) {
        let v = brain
            .get("/bars", &[("pools", chunk.join(",")), ("tf", tf.into()), ("from", from.clone())])
            .await?;
        if let Some(m) = v["bars"].as_object() {
            for (pool, rows) in m {
                out.insert(pool.clone(), parse_bars(pool, rows));
            }
        }
    }
    Ok(out)
}

/// `[[t, open, high, low, close, volume_usd], …]` as a Series.
fn parse_bars(id: &str, rows: &Value) -> Series {
    let mut r: Vec<(i64, f64, f64)> = rows
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|row| {
                    let row = row.as_array()?;
                    Some((unix_secs(row.first()?)?, f(row.get(4)?)?, row.get(5).and_then(f).unwrap_or(0.0)))
                })
                .filter(|x| x.1 > 0.0)
                .collect()
        })
        .unwrap_or_default();
    r.sort_by_key(|x| x.0);
    r.dedup_by_key(|x| x.0);
    Series {
        id: id.to_string(),
        t: r.iter().map(|x| x.0).collect(),
        close: r.iter().map(|x| x.1).collect(),
        volume: r.iter().map(|x| x.2).collect(),
    }
}

/// Five-minute bars over the last 48 hours for one token's pool.
pub async fn fine(brain: &Brain, t: &Token) -> Result<Series> {
    let mut m = bars(brain, std::slice::from_ref(&t.pool), "5m", 48 * 3600).await?;
    let mut s = m.remove(&t.pool).unwrap_or_default();
    s.id = t.id.clone();
    Ok(s)
}

fn parse_trade(x: &Value) -> Option<Trade> {
    let wallet = s(&x["trader"])?;
    let t = f(&x["at"]).map(|a| (a * 1000.0) as i64).or_else(|| unix_secs(&x["at"]).map(|t| t * 1000))?;
    Some(Trade {
        wallet,
        // The brain reports trades from the base token's side, which is the
        // token's side for every pool in the flock.
        buy: x["side"].as_str().map(|s| s.eq_ignore_ascii_case("buy")).unwrap_or(false),
        usd: f(&x["volume_usd"]).unwrap_or(0.0),
        price_usd: f(&x["price_usd"]).unwrap_or(0.0),
        t,
        tx: s(&x["tx"]).unwrap_or_default(),
        evidence: evidence_hex(&x["evidence"]),
    })
}

/// The most recent trades (up to `limit` per pool) with the signer of each.
pub async fn trades(brain: &Brain, tokens: &[Token], limit: usize) -> Result<Vec<TokenTrades>> {
    let by_pool: HashMap<&str, &Token> = tokens.iter().map(|t| (t.pool.as_str(), t)).collect();
    let pools: Vec<String> = tokens.iter().map(|t| t.pool.clone()).collect();
    let since = (Utc::now().timestamp() - 24 * 3600).to_string();
    let mut out = Vec::new();
    for chunk in pools.chunks(BATCH) {
        let v = brain
            .get(
                "/trades",
                &[("pools", chunk.join(",")), ("since", since.clone()), ("limit", limit.to_string())],
            )
            .await?;
        let Some(m) = v["trades"].as_object() else { continue };
        for (pool, rows) in m {
            let Some(tok) = by_pool.get(pool.as_str()) else { continue };
            let trades: Vec<Trade> =
                rows.as_array().map(|a| a.iter().filter_map(parse_trade).collect()).unwrap_or_default();
            out.push(TokenTrades { id: tok.id.clone(), pool: pool.clone(), trades });
        }
    }
    Ok(out)
}

/// One token's holders as the brain reports them.
fn parse_holding(id: &str, h: &Value) -> Option<Holding> {
    let info = &h["info"];
    // Top holders: `{holders: [{address, pct, label}]}` (or older `{top: [[address, pct, label]]}`).
    let top = h["top"]["holders"].as_array().or_else(|| h["top"]["top"].as_array());
    if info.is_null() && top.is_none() {
        return None;
    }
    // Percent held by each top holder that is a wallet, in rank order. A
    // labelled holder (the pool itself, a program) is not someone
    // concentrating supply.
    let wallets: Vec<f64> = top
        .map(|a| {
            a.iter()
                .filter_map(|r| {
                    let (pct, label) = match r {
                        Value::Array(x) => (x.get(1).and_then(f), x.get(2).cloned().unwrap_or(Value::Null)),
                        _ => (f(&r["pct"]), r["label"].clone()),
                    };
                    (label.is_null()).then_some(pct).flatten()
                })
                .collect()
        })
        .unwrap_or_default();
    let band = |a: usize, b: usize| -> Option<f64> {
        (wallets.len() >= b).then(|| wallets[a..b].iter().sum())
    };
    let top10 = f(&info["top10_pct"]).or_else(|| (wallets.len() >= 10).then(|| wallets[..10].iter().sum()));
    let top11_20 = band(10, 20);
    let top21_40 = band(20, 40);
    let rest = match (top10, top11_20, top21_40) {
        (Some(a), Some(b), Some(c)) => Some((100.0 - a - b - c).max(0.0)),
        _ => None,
    };
    let mut out = Holding {
        id: id.to_string(),
        taken_at: unix_secs(&info["at"])
            .or_else(|| unix_secs(&info["available_at"]))
            .or_else(|| unix_secs(&h["top"]["at"]))
            .unwrap_or(0),
        holders: info["holders"].as_u64(),
        top10,
        top11_20,
        top21_40,
        rest,
        dev_pct: f(&info["dev_pct"]),
        gt_score: f(&info["gt_score"]),
        ..Default::default()
    };
    // Holder history and top traders by realized profit, when the brain has them.
    for key in ["history", "chart", "holders_chart"] {
        if let Some(rows) = h[key].as_array().or_else(|| h[key]["points"].as_array()) {
            for r in rows {
                let (t, n) = match r {
                    Value::Array(a) => (a.first().and_then(unix_secs), a.get(1).and_then(|x| x.as_u64())),
                    _ => (unix_secs(&r["t"]), r["holders"].as_u64().or_else(|| r["count"].as_u64())),
                };
                if let (Some(t), Some(n)) = (t, n) {
                    out.holder_history.push((t, n));
                }
            }
            out.holder_history.sort_by_key(|x| x.0);
            break;
        }
    }
    for key in ["top_traders", "traders", "winners"] {
        if let Some(rows) = h[key].as_array().or_else(|| h[key]["traders"].as_array()) {
            for r in rows {
                let (w, p) = match r {
                    Value::Array(a) => (a.first().and_then(s), a.get(1).and_then(f)),
                    _ => (s(&r["address"]).or_else(|| s(&r["wallet"])), f(&r["realized_pnl_usd"])),
                };
                if let (Some(w), Some(p)) = (w, p) {
                    if p > 0.0 {
                        out.winners.push((w, p));
                    }
                }
            }
            break;
        }
    }
    Some(out)
}

/// Holders for every token in the flock.
pub async fn holdings(brain: &Brain, tokens: &[Token]) -> Result<Vec<Holding>> {
    let by_pool: HashMap<&str, &Token> = tokens.iter().map(|t| (t.pool.as_str(), t)).collect();
    let pools: Vec<String> = tokens.iter().map(|t| t.pool.clone()).collect();
    let mut out = Vec::new();
    for chunk in pools.chunks(BATCH) {
        let v = brain.get("/holders", &[("pools", chunk.join(","))]).await?;
        let Some(m) = v["pools"].as_object() else { continue };
        for (pool, row) in m {
            let Some(tok) = by_pool.get(pool.as_str()) else { continue };
            if let Some(h) = parse_holding(&tok.id, &row["holders"]) {
                out.push(h);
            }
        }
    }
    Ok(out)
}

/// Re-key pool-keyed series by token id.
fn by_token(tokens: &[Token], mut m: HashMap<String, Series>) -> Vec<Series> {
    tokens
        .iter()
        .filter_map(|t| {
            let mut s = m.remove(&t.pool)?;
            s.id = t.id.clone();
            Some(s)
        })
        .collect()
}

/// One full gathering pass.
pub async fn harvest(brain: &Brain, max: usize) -> Result<Harvest> {
    let before = brain.calls.load(Ordering::Relaxed);
    let tokens = universe(brain, max).await?;
    tracing::info!(n = tokens.len(), "universe gathered");
    let pools: Vec<String> = tokens.iter().map(|t| t.pool.clone()).collect();
    let (h1, m5, tr, hold) = tokio::join!(
        bars(brain, &pools, "1h", HISTORY_HOURS as i64 * 3600),
        bars(brain, &pools, "5m", 48 * 3600),
        trades(brain, &tokens, 300),
        holdings(brain, &tokens),
    );
    let series = by_token(&tokens, h1?);
    let fine = match m5 {
        Ok(m) => by_token(&tokens, m),
        Err(e) => {
            tracing::warn!(error = %e, "5m bars failed");
            vec![]
        }
    };
    let trades = tr.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "trades failed");
        vec![]
    });
    let holdings = hold.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "holders failed");
        vec![]
    });
    Ok(Harvest {
        taken_at: Utc::now().timestamp(),
        tokens,
        series,
        trades,
        fine,
        holdings,
        calls_spent: brain.calls.load(Ordering::Relaxed) - before,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pool(base_sym: &str, mint: &str, quote_sym: &str, reserve: f64) -> Value {
        json!({
            "address": format!("pool-{base_sym}-{quote_sym}"),
            "base": { "mint": mint, "symbol": base_sym, "name": base_sym, "image_url": "https://x/y.png" },
            "quote": { "mint": "q", "symbol": quote_sym },
            "dex": "orca", "name": format!("{base_sym} / {quote_sym}"), "tier": "warm",
            "sources": ["top_volume"], "created_at": "2026-12-03T02:04:57+00:00",
            "volume_h24_usd": 1000.0,
            "stats": { "price_usd": 2.0, "reserve_usd": reserve, "fdv_usd": 1e7, "buyers_h24": 3, "sellers_h24": 4 }
        })
    }

    #[test]
    fn stable_base_pools_are_not_tokens() {
        assert!(token_of(&pool("USDC", "usdc", "SOL", 1e6)).is_none());
        assert!(token_of(&pool("USDT", "usdt", "USDC", 1e6)).is_none());
    }

    #[test]
    fn sol_counts_only_against_a_stable() {
        assert!(token_of(&pool("SOL", WSOL, "USDC", 1e6)).is_some());
        assert!(token_of(&pool("SOL", WSOL, "BONK", 1e6)).is_none());
    }

    #[test]
    fn a_token_row_maps_cleanly() {
        let t = token_of(&pool("JUP", "jup", "SOL", 1e6)).unwrap();
        assert_eq!(t.sources, vec!["top"]);
        assert_eq!(t.traders_24h, 7);
        assert_eq!(t.pool_created_at, Some(1796263497));
        assert!(token_of(&pool("JUP", "jup", "SOL", 1e3)).is_none(), "too shallow");
    }

    #[test]
    fn bars_and_trades_parse() {
        let s = parse_bars("p", &json!([[200, 1, 1, 1, 2.5, 9], [100, 1, 1, 1, 2.0, 3], [300, 1, 1, 1, 0, 1]]));
        assert_eq!(s.t, vec![100, 200]);
        assert_eq!(s.close, vec![2.0, 2.5]);
        let t = parse_trade(&json!({
            "at": 1796274847.5, "side": "sell", "trader": "W", "tx": "T", "volume_usd": 12.0,
            "price_usd": 0.1, "evidence": "\\x616b66b20c006b6ecc11f72e82c0fd4380b0cc92c8d82b2f591bcd998422fedc"
        }))
        .unwrap();
        assert!(!t.buy);
        assert_eq!(t.t, 1796274847500);
        assert_eq!(t.evidence.as_deref(), Some("616b66b20c006b6ecc11f72e82c0fd4380b0cc92c8d82b2f591bcd998422fedc"));
    }

    #[test]
    fn holders_skip_labelled_and_band() {
        let mut top = vec![json!(["LP", 50.0, "LP"])];
        for i in 0..40 {
            top.push(json!([format!("w{i}"), 1.0, null]));
        }
        let h = parse_holding("m", &json!({ "info": { "holders": 99, "top10_pct": null }, "top": { "top": top } }))
            .unwrap();
        assert_eq!(h.holders, Some(99));
        assert_eq!(h.top10, Some(10.0));
        assert_eq!(h.top11_20, Some(10.0));
        assert_eq!(h.top21_40, Some(20.0));
        assert_eq!(h.rest, Some(60.0));
        assert!(parse_holding("m", &json!({ "info": null, "top": null })).is_none());
    }

    #[test]
    fn holders_current_shape() {
        let h = parse_holding(
            "m",
            &json!({
                "info": { "at": "2026-12-03T03:51:34+00:00", "holders": 825274, "top10_pct": 64.6, "gt_score": 89.6 },
                "top": { "holders": [ { "address": "P", "pct": 80.0, "label": "LP" }, { "address": "A", "pct": 2.0, "label": null } ] },
                "history": { "points": [[1793750400, 830010], [1793664000, 830014]] },
                "top_traders": { "traders": [
                    { "address": "W1", "realized_pnl_usd": 183.0 }, { "address": "W2", "realized_pnl_usd": -5.0 } ] }
            }),
        )
        .unwrap();
        assert_eq!(h.top10, Some(64.6));
        assert_eq!(h.holder_history, vec![(1793664000, 830014), (1793750400, 830010)]);
        assert_eq!(h.winners, vec![("W1".to_string(), 183.0)]);
        assert_eq!(h.taken_at, 1796269894);
    }
}
