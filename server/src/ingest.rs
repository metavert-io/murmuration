//! Gathers the flock: which Solana tokens are alive right now, their hourly
//! history, and the wallets behind their most recent trades.

use crate::cg::{f, s, strip_network, CoinGecko, NETWORK};
use crate::model::{Harvest, Holding, Series, Token, TokenTrades, Trade};
use anyhow::Result;
use chrono::{DateTime, Utc};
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

struct PoolPick {
    token: Token,
}

fn parse_pools(v: &Value, source: &str, out: &mut Vec<PoolPick>) {
    let mut meta: HashMap<String, (String, String, Option<String>)> = HashMap::new();
    if let Some(inc) = v["included"].as_array() {
        for i in inc {
            if i["type"] == "token" {
                let a = &i["attributes"];
                meta.insert(
                    s(&a["address"]).unwrap_or_default(),
                    (
                        s(&a["symbol"]).unwrap_or_default(),
                        s(&a["name"]).unwrap_or_default(),
                        s(&a["image_url"]).filter(|u| u.starts_with("http") && !u.contains("missing")),
                    ),
                );
            }
        }
    }
    let Some(rows) = v["data"].as_array() else { return };
    for p in rows {
        let a = &p["attributes"];
        let r = &p["relationships"];
        let base = strip_network(r["base_token"]["data"]["id"].as_str().unwrap_or(""));
        let quote = strip_network(r["quote_token"]["data"]["id"].as_str().unwrap_or(""));
        let liq = f(&a["reserve_in_usd"]).unwrap_or(0.0);
        // No Solana pool holds billions; such figures are broken or fake pools.
        if liq < MIN_LIQUIDITY_USD || liq > 3.0e9 || base.is_empty() {
            continue;
        }
        if f(&a["volume_usd"]["h24"]).unwrap_or(0.0) <= 0.0 {
            continue;
        }
        let base_price = f(&a["base_token_price_usd"]).unwrap_or(0.0);
        let quote_price = f(&a["quote_token_price_usd"]).unwrap_or(0.0);
        let (bsym, bname, bimg) = meta.get(&base).cloned().unwrap_or_default();
        let (qsym, qname, qimg) = meta.get(&quote).cloned().unwrap_or_default();

        // The interesting side is usually the base token. Take the quote
        // instead when the base is a stablecoin, or SOL paired with
        // something that isn't (a SOL/X pool is really about X). SOL/USDC
        // stays SOL's own pool; stable/stable and stable/SOL are skipped.
        let base_stable = is_stable(&bsym, base_price);
        let quote_stable = is_stable(&qsym, quote_price);
        let take_quote = !quote_stable && quote != WSOL && (base_stable || base == WSOL);
        let (id, sym, name, img, price, side) = if take_quote {
            (quote.clone(), qsym, qname, qimg, quote_price, "quote")
        } else if base_stable {
            continue;
        } else {
            (base.clone(), bsym, bname, bimg, base_price, "base")
        };
        if sym.is_empty() || price <= 0.0 {
            continue;
        }
        // A pool deeper than the whole token is worth is a broken listing.
        if let Some(fdv) = f(&a["fdv_usd"]).filter(|_| side == "base") {
            if fdv > 0.0 && liq > fdv * 2.5 && id != WSOL {
                continue;
            }
        }
        let tx = &a["transactions"]["h24"];
        let created = s(&a["pool_created_at"])
            .and_then(|c| DateTime::parse_from_rfc3339(&c).ok())
            .map(|d| d.timestamp());
        out.push(PoolPick {
            token: Token {
                id,
                symbol: sym,
                name,
                image: img,
                pool: s(&a["address"]).unwrap_or_default(),
                pool_name: s(&a["name"]).unwrap_or_default(),
                side: side.to_string(),
                dex: r["dex"]["data"]["id"].as_str().map(|x| x.to_string()),
                pool_created_at: created,
                liquidity_usd: liq,
                volume_24h: f(&a["volume_usd"]["h24"]).unwrap_or(0.0),
                // These pool fields describe the base token; for a quote-side
                // token they would be someone else's numbers.
                fdv_usd: if side == "base" { f(&a["fdv_usd"]) } else { None },
                market_cap_usd: if side == "base" { f(&a["market_cap_usd"]) } else { None },
                price_usd: price,
                change_24h: if side == "base" { f(&a["price_change_percentage"]["h24"]) } else { None },
                buys_24h: tx["buys"].as_u64().unwrap_or(0),
                sells_24h: tx["sells"].as_u64().unwrap_or(0),
                traders_24h: tx["unique_traders"]
                    .as_u64()
                    .unwrap_or(tx["buyers"].as_u64().unwrap_or(0) + tx["sellers"].as_u64().unwrap_or(0)),
                sources: vec![source.to_string()],
            },
        });
    }
}

/// Who is in the flock right now.
pub async fn universe(cg: &CoinGecko, max: usize) -> Result<Vec<Token>> {
    let inc = "include=base_token,quote_token,dex";
    let mut picks = Vec::new();
    let mut lists: Vec<(String, &str)> = Vec::new();
    for page in 1..=3 {
        lists.push((format!("/onchain/networks/{NETWORK}/trending_pools?{inc}&duration=24h&page={page}"), "trending"));
    }
    lists.push((format!("/onchain/networks/{NETWORK}/trending_pools?{inc}&duration=1h&page=1"), "trending"));
    for page in 1..=10 {
        lists.push((format!("/onchain/networks/{NETWORK}/pools?{inc}&sort=h24_volume_usd_desc&page={page}"), "top"));
    }
    // Established pools (two weeks or older, real depth): the flock's body.
    for page in 1..=10 {
        lists.push((
            format!(
                "/onchain/pools/megafilter?networks={NETWORK}&{inc}&sort=h24_volume_usd_desc\
                 &reserve_in_usd_min=50000&pool_created_hour_min={}&page={page}",
                HISTORY_HOURS
            ),
            "established",
        ));
    }
    for page in 1..=2 {
        lists.push((format!("/onchain/networks/{NETWORK}/new_pools?{inc}&page={page}"), "new"));
    }
    for (path, src) in &lists {
        match cg.get(path).await {
            Ok(v) => parse_pools(&v, src, &mut picks),
            Err(e) => tracing::warn!(error = %e, "list failed"),
        }
    }

    // One pool per token: the deepest. Keep every source that saw it.
    let mut by_id: HashMap<String, Token> = HashMap::new();
    for p in picks {
        let t = p.token;
        match by_id.get_mut(&t.id) {
            Some(cur) => {
                let mut srcs = cur.sources.clone();
                for s in &t.sources {
                    if !srcs.contains(s) {
                        srcs.push(s.clone());
                    }
                }
                if t.liquidity_usd > cur.liquidity_usd {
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
    // Rank by a blend of depth and activity so both whales and sparks make it.
    toks.sort_by(|a, b| {
        let sa = a.liquidity_usd.max(1.0).ln() + a.volume_24h.max(1.0).ln();
        let sb = b.liquidity_usd.max(1.0).ln() + b.volume_24h.max(1.0).ln();
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });
    toks.truncate(max);
    Ok(toks)
}

/// Hourly OHLCV for a token's pool, oldest first.
pub async fn hourly(cg: &CoinGecko, t: &Token) -> Result<Series> {
    let path = format!(
        "/onchain/networks/{NETWORK}/pools/{}/ohlcv/hour?aggregate=1&limit={}&currency=usd&token={}",
        t.pool, HISTORY_HOURS, t.side
    );
    let v = cg.get(&path).await?;
    Ok(parse_ohlcv(&t.id, &v))
}

/// Five-minute OHLCV over the last ~2 days, for a closer look at one token.
pub async fn fine(cg: &CoinGecko, t: &Token) -> Result<Series> {
    let path = format!(
        "/onchain/networks/{NETWORK}/pools/{}/ohlcv/minute?aggregate=5&limit=576&currency=usd&token={}",
        t.pool, t.side
    );
    let v = cg.get(&path).await?;
    Ok(parse_ohlcv(&t.id, &v))
}

fn parse_ohlcv(id: &str, v: &Value) -> Series {
    let mut rows: Vec<(i64, f64, f64)> = v["data"]["attributes"]["ohlcv_list"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| {
                    let r = r.as_array()?;
                    Some((r.first()?.as_i64()?, f(r.get(4)?)?, f(r.get(5)?).unwrap_or(0.0)))
                })
                .filter(|r| r.1 > 0.0)
                .collect()
        })
        .unwrap_or_default();
    rows.sort_by_key(|r| r.0);
    rows.dedup_by_key(|r| r.0);
    Series {
        id: id.to_string(),
        t: rows.iter().map(|r| r.0).collect(),
        close: rows.iter().map(|r| r.1).collect(),
        volume: rows.iter().map(|r| r.2).collect(),
    }
}

/// The last 300 trades in a token's pool, with the signer of each.
pub async fn trades(cg: &CoinGecko, t: &Token) -> Result<TokenTrades> {
    let path = format!("/onchain/networks/{NETWORK}/pools/{}/trades", t.pool);
    let v = cg.get(&path).await?;
    let mut out = Vec::new();
    if let Some(rows) = v["data"].as_array() {
        for r in rows {
            let a = &r["attributes"];
            let Some(wallet) = s(&a["tx_from_address"]) else { continue };
            // "buy" in GeckoTerminal is relative to the pool's base token.
            let base_buy = a["kind"] == "buy";
            let buy = if t.side == "base" { base_buy } else { !base_buy };
            let ts = s(&a["block_timestamp"])
                .and_then(|c| DateTime::parse_from_rfc3339(&c).ok())
                .map(|d| d.timestamp_millis())
                .unwrap_or(0);
            let price = if t.side == "base" {
                if base_buy { f(&a["price_to_in_usd"]) } else { f(&a["price_from_in_usd"]) }
            } else if base_buy {
                f(&a["price_from_in_usd"])
            } else {
                f(&a["price_to_in_usd"])
            };
            out.push(Trade {
                wallet,
                buy,
                usd: f(&a["volume_in_usd"]).unwrap_or(0.0),
                price_usd: price.unwrap_or(0.0),
                t: ts,
                tx: s(&a["tx_hash"]).unwrap_or_default(),
            });
        }
    }
    Ok(TokenTrades { id: t.id.clone(), pool: t.pool.clone(), trades: out })
}

/// Holder concentration, holder history and the top winners for a token.
pub async fn holding(cg: &CoinGecko, t: &Token) -> Result<Holding> {
    let base = format!("/onchain/networks/{NETWORK}/tokens/{}", t.id);
    let info = cg.get(&format!("{base}/info")).await?;
    let a = &info["data"]["attributes"];
    let d = &a["holders"]["distribution_percentage"];
    let mut h = Holding {
        id: t.id.clone(),
        taken_at: Utc::now().timestamp(),
        holders: a["holders"]["count"].as_u64(),
        top10: f(&d["top_10"]),
        top11_20: f(&d["11_20"]),
        top21_40: f(&d["21_40"]),
        rest: f(&d["rest"]),
        dev_pct: f(&a["developer_holding_percentage"]),
        gt_score: f(&a["gt_score"]),
        ..Default::default()
    };
    if let Ok(c) = cg.get(&format!("{base}/holders_chart?days=30")).await {
        if let Some(rows) = c["data"]["attributes"]["token_holders_list"].as_array() {
            for r in rows {
                let (Some(ts), Some(n)) = (r.get(0).and_then(|x| x.as_str()), r.get(1).and_then(|x| x.as_u64())) else { continue };
                if let Ok(d) = DateTime::parse_from_rfc3339(ts) {
                    h.holder_history.push((d.timestamp(), n));
                }
            }
            h.holder_history.sort_by_key(|x| x.0);
        }
    }
    if let Ok(tr) = cg.get(&format!("{base}/top_traders?traders=50&sort=realized_pnl_usd_desc")).await {
        if let Some(rows) = tr["data"]["attributes"]["traders"].as_array() {
            for r in rows {
                if let (Some(w), Some(p)) = (s(&r["address"]), f(&r["realized_pnl_usd"])) {
                    if p > 0.0 {
                        h.winners.push((w, p));
                    }
                }
            }
        }
    }
    Ok(h)
}

/// Holdings for every token, three calls each.
pub async fn holdings(cg: &CoinGecko, tokens: &[Token]) -> Vec<Holding> {
    let mut out = Vec::new();
    for chunk in tokens.chunks(8) {
        let futs = chunk.iter().map(|t| holding(cg, t));
        for r in futures_util::future::join_all(futs).await {
            match r {
                Ok(h) => out.push(h),
                Err(e) => tracing::warn!(error = %e, "holding failed"),
            }
        }
    }
    out
}

/// One full gathering pass.
pub async fn harvest(cg: &CoinGecko, max: usize) -> Result<Harvest> {
    let before = cg.calls.load(Ordering::Relaxed);
    let tokens = universe(cg, max).await?;
    tracing::info!(n = tokens.len(), "universe gathered");

    // Fetch in parallel; the client's limiter keeps us under the rate.
    let mut series = Vec::new();
    let mut tr = Vec::new();
    let mut fn5 = Vec::new();
    let chunks: Vec<_> = tokens.chunks(8).collect();
    for chunk in chunks {
        let futs = chunk
            .iter()
            .map(|t| async move { (hourly(cg, t).await, trades(cg, t).await, fine(cg, t).await) });
        for (h, x, f5) in futures_util::future::join_all(futs).await {
            match f5 {
                Ok(s) => fn5.push(s),
                Err(e) => tracing::warn!(error = %e, "5m ohlcv failed"),
            }
            match h {
                Ok(s) => series.push(s),
                Err(e) => tracing::warn!(error = %e, "ohlcv failed"),
            }
            match x {
                Ok(x) => tr.push(x),
                Err(e) => tracing::warn!(error = %e, "trades failed"),
            }
        }
    }
    Ok(Harvest {
        taken_at: Utc::now().timestamp(),
        tokens,
        series,
        trades: tr,
        fine: fn5,
        holdings: vec![],
        calls_spent: cg.calls.load(Ordering::Relaxed) - before,
    })
}
