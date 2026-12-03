//! Murmuration server: reads Solana's long tail from matrioshka-brain, finds
//! the shape hidden in it, and serves that shape (and live trades) to the sky.
//! It keeps no store of its own: the brain holds the data, and the sky is
//! rebuilt from it on start and on every harvest.

mod analysis;
mod brain;
mod ingest;
mod limit;
mod live;
mod model;
mod solana;

use analysis::{math, Sky};
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

struct Config {
    bind: String,
    port: u16,
    brain_url: String,
    brain_token: Option<String>,
    interval_min: u64,
    universe_max: usize,
    live_pools: usize,
    solana_rpc: String,
    static_dir: Option<String>,
}

fn env_or(k: &str, d: &str) -> String {
    std::env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| d.to_string())
}

impl Config {
    fn from_env() -> anyhow::Result<Self> {
        Ok(Config {
            bind: env_or("BIND", "127.0.0.1"),
            port: env_or("PORT", "4331").parse()?,
            brain_url: env_or("MB_BASE_URL", "http://127.0.0.1:4361/api/v1"),
            brain_token: std::env::var("MB_CLIENT_TOKEN").ok().filter(|v| !v.is_empty()),
            interval_min: env_or("HARVEST_EVERY_MINUTES", "15").parse()?,
            universe_max: env_or("UNIVERSE_MAX", "160").parse()?,
            live_pools: env_or("LIVE_POOLS", "40").parse()?,
            solana_rpc: env_or("SOLANA_RPC_URL", "https://api.mainnet-beta.solana.com"),
            static_dir: std::env::var("STATIC_DIR").ok().filter(|v| !v.is_empty()),
        })
    }
}

struct Fine {
    at: Instant,
    body: serde_json::Value,
}

struct AppState {
    brain: brain::Brain,
    sky: RwLock<Option<Arc<Sky>>>,
    sky_json: RwLock<Option<Arc<String>>>,
    harvesting: RwLock<bool>,
    live: live::Live,
    fine: RwLock<HashMap<String, Fine>>,
    /// Five-minute series from the last harvest, so a dive costs no call.
    harvested_fine: RwLock<(i64, HashMap<String, model::Series>)>,
    http: reqwest::Client,
    cfg: Config,
    /// Per-visitor limits on the endpoints that reach outside services.
    wallet_limit: limit::Limiter,
    fine_limit: limit::Limiter,
    /// Asking the brain to track a pool is the one write: keep it rare.
    pin_limit: limit::Limiter,
    /// Looking up pools for a wallet's tokens can cost the brain a provider call each.
    resolve_limit: limit::Limiter,
}

/// At most this many browsers on the live relay at once.
const MAX_LISTENERS: usize = 500;

type S = Arc<AppState>;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "murmuration_server=info".into()),
        )
        .init();
    // Two crates bring different rustls backends; pick one for the process.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let cfg = Config::from_env()?;
    let once = std::env::args().any(|a| a == "--harvest-once");

    let brain = brain::Brain::new(cfg.brain_url.clone(), cfg.brain_token.clone());
    tracing::info!(url = %brain.base, client = brain.has_token(), "reading from matrioshka-brain");
    let live = live::Live::new();

    let state: S = Arc::new(AppState {
        brain: brain.clone(),
        sky: RwLock::new(None),
        sky_json: RwLock::new(None),
        harvesting: RwLock::new(false),
        live: live.clone(),
        fine: RwLock::new(HashMap::new()),
        harvested_fine: RwLock::new((0, HashMap::new())),
        http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build()?,
        cfg,
        wallet_limit: limit::Limiter::new(12, Duration::from_secs(60)),
        fine_limit: limit::Limiter::new(40, Duration::from_secs(60)),
        pin_limit: limit::Limiter::new(6, Duration::from_secs(3600)),
        resolve_limit: limit::Limiter::new(4, Duration::from_secs(3600)),
    });

    if once {
        // Gather and build once, print what the sky found, and exit.
        let h = ingest::harvest(&state.brain, state.cfg.universe_max).await?;
        let usable = h.series.iter().filter(|s| s.close.len() >= 24).count();
        println!(
            "harvest: {} tokens, {} hourly series ({} with a day or more), {} fine, {} trade sets ({} trades), {} holdings, {} brain calls",
            h.tokens.len(), h.series.len(), usable, h.fine.len(), h.trades.len(),
            h.trades.iter().map(|t| t.trades.len()).sum::<usize>(), h.holdings.len(), h.calls_spent
        );
        let sky = analysis::build(&h);
        println!("sky: {} tokens, flock {}", sky.tokens.len(), sky.flock_size);
        for m in sky.modes.iter().take(3) {
            println!("mode {} λ={:.2} sig={} +{:?} -{:?}", m.index, m.eigenvalue, m.significant, m.positive, m.negative);
        }
        if let Some(w) = &sky.wind {
            println!("wind: members {} pairs {} edges {} cycles {} cascade {:.2} depth_slope {:.4}", w.members, w.pairs_tested, w.edges.len(), w.cycles.len(), w.cascade, w.depth_slope);
        }
        if let Some(g) = &sky.gravity {
            println!("gravity: {} wells, {} apex, {} links, median top10 {:?}, rho {:?} p {:?}", g.wells.len(), g.apex.len(), g.links.len(), g.median_top10, g.conc_beta_rho, g.conc_beta_p);
        }
        if let Some(c) = &sky.counterpoint {
            println!("counterpoint: {} found ({} shown) of {} pairs; chance {:.2}", c.found, c.duets.len(), c.pairs_tested, c.chance);
        }
        for i in &sky.insights {
            println!("* {} :: {}", i.title, i.body);
        }
        return Ok(());
    }

    // Harvest loop.
    {
        let st = state.clone();
        tokio::spawn(async move {
            // After a failed harvest (the brain restarting, say), wait a
            // little before trying again.
            let mut retry_at: Option<Instant> = None;
            loop {
                let age = st.sky.read().await.as_ref().map(|s| chrono::Utc::now().timestamp() - s.generated_at);
                let due = age.map(|a| a >= (st.cfg.interval_min * 60) as i64).unwrap_or(true);
                let waiting = retry_at.map(|t| Instant::now() < t).unwrap_or(false);
                if due && !waiting {
                    match harvest(&st).await {
                        Ok(()) => retry_at = None,
                        Err(e) => {
                            tracing::error!(error = %e, "harvest failed; keeping the last good sky");
                            retry_at = Some(Instant::now() + Duration::from_secs(120));
                        }
                    }
                }
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        });
    }
    tokio::spawn(live.clone().run(brain));

    let mut app = Router::new()
        .route("/api/sky", get(sky))
        .route("/api/status", get(status))
        .route("/api/token/{id}/fine", get(fine))
        .route("/api/token/{id}/trades", get(trades))
        .route("/api/token/{id}/features", get(features))
        .route("/api/token/{id}/features/series", get(feature_series))
        .route("/api/features/registry", get(registry))
        .route("/api/evidence/{hash}", get(evidence))
        .route("/api/pin", axum::routing::post(pin))
        .route("/api/resolve", get(resolve))
        .route("/api/wallet/{addr}", get(wallet))
        .route("/api/live", get(live_ws))
        .with_state(state.clone())
        .layer(CompressionLayer::new());
    if let Some(dir) = &state.cfg.static_dir {
        // The project page is the front door; the sky lives at /sky.
        let about = format!("{dir}/about.html");
        let sky = format!("{dir}/index.html");
        app = app
            .route_service("/", ServeFile::new(about.clone()))
            .route_service("/index.html", ServeFile::new(about.clone()))
            .route_service("/sky", ServeFile::new(sky.clone()))
            .route_service("/sky/", ServeFile::new(sky))
            .fallback_service(ServeDir::new(dir).fallback(ServeFile::new(about)));
    }

    let addr: SocketAddr = format!("{}:{}", state.cfg.bind, state.cfg.port).parse()?;
    tracing::info!(%addr, "listening");
    let app = app
        .layer(SetResponseHeaderLayer::if_not_present(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::if_not_present(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin")))
        .layer(SetResponseHeaderLayer::if_not_present(header::X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN")));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await?;
    Ok(())
}

async fn install(state: &S, sky: Sky) {
    // The live relay follows the busiest pools in the sky.
    let mut by_vol: Vec<&analysis::TokenOut> = sky.tokens.iter().collect();
    by_vol.sort_by(|a, b| b.token.volume_24h.partial_cmp(&a.token.volume_24h).unwrap());
    let pools: HashMap<String, String> = by_vol
        .iter()
        .take(state.cfg.live_pools)
        .map(|t| (t.token.pool.clone(), t.token.id.clone()))
        .collect();
    {
        let mut cur = state.live.pools.write().await;
        if *cur != pools {
            *cur = pools;
            state.live.generation.fetch_add(1, Ordering::Relaxed);
        }
    }
    let json = serde_json::to_string(&sky).unwrap_or_else(|_| "null".into());
    *state.sky_json.write().await = Some(Arc::new(json));
    *state.sky.write().await = Some(Arc::new(sky));
}

async fn harvest(state: &S) -> anyhow::Result<()> {
    {
        let mut h = state.harvesting.write().await;
        if *h {
            return Ok(());
        }
        *h = true;
    }
    let t0 = Instant::now();
    let result = async {
        let h = ingest::harvest(&state.brain, state.cfg.universe_max).await?;
        // A harvest that came back thin (the brain restarting, still filling
        // its history) must not replace a good sky. Young tokens with less
        // than a day of bars are normal (they fly as fledglings), so ask for
        // enough seasoned ones to shape a flock rather than a ratio.
        let usable = h.series.iter().filter(|s| s.close.len() >= 24).count();
        if h.tokens.len() < 20 || usable < 30 {
            anyhow::bail!("harvest too thin: {} tokens, {} usable series", h.tokens.len(), usable);
        }
        tracing::info!(tokens = h.tokens.len(), series = h.series.len(), holdings = h.holdings.len(), calls = h.calls_spent, "harvest gathered");
        let sky = tokio::task::spawn_blocking(move || {
            let sky = analysis::build(&h);
            (sky, h)
        })
        .await?;
        let (sky, h) = sky;
        *state.harvested_fine.write().await =
            (h.taken_at, h.fine.iter().map(|s| (s.id.clone(), s.clone())).collect());
        tracing::info!(
            tokens = sky.tokens.len(),
            flock = sky.flock_size,
            frames = sky.frames.len(),
            currents = sky.currents.len(),
            secs = t0.elapsed().as_secs(),
            "sky built"
        );
        install(state, sky).await;
        anyhow::Ok(())
    }
    .await;
    *state.harvesting.write().await = false;
    result
}

// ---- handlers -------------------------------------------------------------

fn json_text(body: Arc<String>) -> Response {
    ([(header::CONTENT_TYPE, "application/json")], body.as_ref().clone()).into_response()
}

async fn sky(State(st): State<S>) -> Response {
    match st.sky_json.read().await.clone() {
        Some(j) => json_text(j),
        None => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "The first harvest is still running. Try again in a minute or two." }))).into_response(),
    }
}

async fn status(State(st): State<S>) -> Response {
    let sky = st.sky.read().await.clone();
    Json(json!({
        "generated_at": sky.as_ref().map(|s| s.generated_at),
        "harvesting": *st.harvesting.read().await,
        "every_minutes": st.cfg.interval_min,
        "source": "matrioshka-brain",
        "brain_calls_this_process": st.brain.calls.load(Ordering::Relaxed),
        "live": *st.live.status.read().await,
        "live_listeners": st.live.listeners.load(Ordering::Relaxed),
        "live_messages_today": st.live.messages_today.load(Ordering::Relaxed),
    }))
    .into_response()
}

fn find_token(sky: &Sky, id: &str) -> Option<model::Token> {
    sky.tokens.iter().find(|t| t.token.id == id).map(|t| t.token.clone())
}

/// Five-minute closes for one token plus its Takens delay, for the dive.
fn too_many() -> Response {
    (StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": "Too many requests. Try again in a minute." }))).into_response()
}

async fn fine(
    State(st): State<S>,
    Path(id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.fine_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    if let Some(f) = st.fine.read().await.get(&id) {
        if f.at.elapsed() < Duration::from_secs(600) {
            return Json(f.body.clone()).into_response();
        }
    }
    let Some(sky) = st.sky.read().await.clone() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "no sky yet").into_response();
    };
    let Some(tok) = find_token(&sky, &id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "That token is not in the current sky." }))).into_response();
    };
    let stored = {
        let hf = st.harvested_fine.read().await;
        (chrono::Utc::now().timestamp() - hf.0 < 75 * 60).then(|| hf.1.get(&id).cloned()).flatten()
    };
    let s = match stored {
        Some(s) => s,
        None => match ingest::fine(&st.brain, &tok).await {
            Ok(s) => s,
            Err(e) => {
                tracing::warn!(error = %e, "5m bars failed");
                return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Couldn't reach the brain just now. Try again in a moment." }))).into_response();
            }
        },
    };
    // Put the candles on a fixed five-minute grid (a gap keeps the last
    // price) so the delay, the shape and the Hurst estimate are in clock time.
    let lp: Vec<f64> = {
        let mut out = Vec::new();
        if let (Some(&t0), Some(&t1)) = (s.t.first(), s.t.last()) {
            let mut k = 0;
            let mut last = s.close[0].ln();
            let mut t = t0;
            while t <= t1 {
                while k < s.t.len() && s.t[k] <= t {
                    last = s.close[k].ln();
                    k += 1;
                }
                out.push(last);
                t += 300;
            }
        }
        out
    };
    let sw = if lp.len() >= 48 { math::swell(&lp, 7, 97) } else { lp.clone() };
    let tau = math::ami_delay(&sw, 72).max(1);
    let body = json!({
        "id": id,
        "t": s.t,
        "close": s.close,
        "volume": s.volume,
        "swell": sw,
        "tau": tau,
        "hurst": math::dfa_hurst(&lp.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>()),
        "entropy": math::permutation_entropy(&lp),
    });
    let mut cache = st.fine.write().await;
    if cache.len() > 200 {
        cache.clear();
    }
    cache.insert(id, Fine { at: Instant::now(), body: body.clone() });
    Json(body).into_response()
}

fn brain_down(e: anyhow::Error) -> Response {
    if let Some(nf) = e.downcast_ref::<brain::NotFound>() {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": nf.0 }))).into_response();
    }
    tracing::warn!(error = %e, "brain read failed");
    (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Couldn't reach the brain just now. Try again in a moment." }))).into_response()
}

async fn pool_of(st: &S, id: &str) -> Option<String> {
    let sky = st.sky.read().await.clone()?;
    find_token(&sky, id).map(|t| t.pool)
}

fn not_in_sky() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "That token is not in the current sky." }))).into_response()
}

/// The latest trades in a token's pool, each with the brain's evidence hash.
async fn trades(
    State(st): State<S>,
    Path(id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.fine_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    let Some(pool) = pool_of(&st, &id).await else { return not_in_sky() };
    match st.brain.get(&format!("/pools/{pool}/trades"), &[("limit", "60".into())]).await {
        Ok(v) => {
            let list = v["trades"][&pool].as_array().or_else(|| v["trades"].as_array()).cloned().unwrap_or_default();
            let trades: Vec<_> = list
                .iter()
                .map(|x| {
                    json!({
                        "t": brain::f(&x["at"]).map(|a| (a * 1000.0) as i64),
                        "buy": x["side"].as_str().map(|s| s.eq_ignore_ascii_case("buy")),
                        "usd": x["volume_usd"],
                        "price_usd": x["price_usd"],
                        "wallet": x["trader"],
                        "tx": x["tx"],
                        "evidence": brain::evidence_hex(&x["evidence"]),
                    })
                })
                .collect();
            Json(json!({ "id": id, "pool": pool, "trades": trades, "source": v["source"] })).into_response()
        }
        Err(e) => brain_down(e),
    }
}

#[derive(serde::Deserialize)]
struct AtQ {
    at: Option<String>,
}

/// The brain's feature vector for a token's pool, now or as it stood at `at`
/// (never including anything the brain learned after that moment).
async fn features(
    State(st): State<S>,
    Path(id): Path<String>,
    axum::extract::Query(q): axum::extract::Query<AtQ>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.fine_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    let Some(pool) = pool_of(&st, &id).await else { return not_in_sky() };
    let query: Vec<(&str, String)> = q.at.filter(|a| a.len() < 40).map(|a| vec![("at", a)]).unwrap_or_default();
    match st.brain.get(&format!("/pools/{pool}/features"), &query).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => brain_down(e),
    }
}

#[derive(serde::Deserialize)]
struct SeriesQ {
    from: Option<String>,
    to: Option<String>,
    step: Option<i64>,
}

async fn feature_series(
    State(st): State<S>,
    Path(id): Path<String>,
    axum::extract::Query(q): axum::extract::Query<SeriesQ>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.fine_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    let Some(pool) = pool_of(&st, &id).await else { return not_in_sky() };
    let mut query: Vec<(&str, String)> = Vec::new();
    if let Some(f) = q.from.filter(|x| x.len() < 40) {
        query.push(("from", f));
    }
    if let Some(t) = q.to.filter(|x| x.len() < 40) {
        query.push(("to", t));
    }
    // At least ten seconds a step, so a series stays a reasonable size.
    query.push(("step", q.step.unwrap_or(60).clamp(10, 86_400).to_string()));
    match st.brain.get(&format!("/pools/{pool}/features/series"), &query).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => brain_down(e),
    }
}

async fn registry(State(st): State<S>) -> Response {
    match st.brain.get("/features/registry", &[]).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => brain_down(e),
    }
}

/// The exact provider response behind a number, as the brain recorded it.
async fn evidence(
    State(st): State<S>,
    Path(hash): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.fine_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    let Some(h) = brain::evidence_hex(&serde_json::Value::String(hash)) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "That is not an evidence hash." }))).into_response();
    };
    match st.brain.get_raw(&format!("/api/evidence/{h}")).await {
        Ok((ct, body)) => {
            // Evidence is the provider's JSON; anything else means the brain
            // answered with something we didn't ask for.
            if !ct.starts_with("application/json") {
                return brain_down(anyhow::anyhow!("evidence came back as {ct}"));
            }
            ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "public, max-age=86400, immutable".into())], body)
                .into_response()
        }
        Err(e) => brain_down(e),
    }
}

#[derive(serde::Deserialize)]
struct PinBody {
    pool: Option<String>,
    mint: Option<String>,
}

/// Ask the brain to watch a token (by mint) or a pool for a day. The brain
/// registers the interest and its universe picks it up within a couple of
/// minutes; the token joins the sky once it has a day of history.
async fn pin(
    State(st): State<S>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Result<Json<PinBody>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Ok(Json(b)) = body else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Send {\"mint\": \"<address>\"} or {\"pool\": \"<address>\"}." })))
            .into_response();
    };
    let (key, addr_in) = match (&b.mint, &b.pool) {
        (Some(m), _) => ("mints", m.clone()),
        (None, Some(p)) => ("pools", p.clone()),
        _ => return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Name a mint or a pool." }))).into_response(),
    };
    if !solana::looks_like_address(&addr_in) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "That is not a Solana address." }))).into_response();
    }
    if !st.pin_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    if !st.brain.has_token() {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "Pinning is off on this server." }))).into_response();
    }
    match st.brain.interest(key, std::slice::from_ref(&addr_in), 86_400).await {
        Ok(v) => Json(json!({ "ok": true, key: [addr_in], "brain": v })).into_response(),
        Err(e) => {
            tracing::warn!(error = %e, "pin failed");
            (StatusCode::BAD_GATEWAY, Json(json!({ "error": "The brain didn't take that pin. It may not find a pool for it." }))).into_response()
        }
    }
}

#[derive(serde::Deserialize)]
struct ResolveQ {
    mints: String,
}

/// The deepest pool the brain knows (or can find) for each of up to 12 mints.
async fn resolve(
    State(st): State<S>,
    axum::extract::Query(q): axum::extract::Query<ResolveQ>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let mints: Vec<String> = q.mints.split(',').map(|m| m.trim().to_string()).filter(|m| solana::looks_like_address(m)).take(12).collect();
    if mints.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "No mints given." }))).into_response();
    }
    if !st.resolve_limit.allow(&limit::visitor(&headers, &addr)) {
        return too_many();
    }
    let futs = mints.iter().map(|m| {
        let brain = st.brain.clone();
        let m = m.clone();
        async move { brain.get("/resolve", &[("mint", m)]).await }
    });
    let found: Vec<serde_json::Value> = futures_util::future::join_all(futs)
        .await
        .into_iter()
        .filter_map(|r| r.ok())
        .filter(|v| v["pool"].is_string())
        // A pool claiming over $1B of reserves for a token the brain doesn't
        // already track is almost always a broken or spoofed listing (spam
        // airdrops sit in such pools); don't offer it.
        .filter(|v| !v["tier"].is_null() || brain::f(&v["reserve_usd"]).map(|r| r <= 1.0e9).unwrap_or(true))
        .map(|v| json!({ "mint": v["mint"], "pool": v["pool"], "dex": v["dex"], "reserve_usd": v["reserve_usd"], "tier": v["tier"] }))
        .collect();
    Json(json!({ "found": found })).into_response()
}

async fn wallet(
    State(st): State<S>,
    Path(addr): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !st.wallet_limit.allow(&limit::visitor(&headers, &peer)) {
        return too_many();
    }
    match solana::holdings(&st.http, &st.cfg.solana_rpc, &addr).await {
        Ok(h) => Json(h).into_response(),
        Err(solana::WalletError::BadAddress) => {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": "That is not a Solana address." }))).into_response()
        }
        Err(solana::WalletError::Upstream(e)) => {
            tracing::warn!(error = %e.without_url_text(), "wallet read failed");
            (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Couldn't read that wallet from Solana just now. Try again in a moment." })))
                .into_response()
        }
    }
}

async fn live_ws(State(st): State<S>, ws: WebSocketUpgrade) -> Response {
    if st.live.listeners.load(Ordering::Relaxed) >= MAX_LISTENERS {
        return (StatusCode::SERVICE_UNAVAILABLE, "The live relay is full. Try again shortly.").into_response();
    }
    ws.on_upgrade(move |socket| relay(st, socket))
}

async fn relay(st: S, mut socket: WebSocket) {
    st.live.listeners.fetch_add(1, Ordering::Relaxed);
    let mut rx = st.live.tx.subscribe();
    let mut status_tick = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            m = rx.recv() => match m {
                Ok(t) => {
                    let Ok(txt) = serde_json::to_string(&json!({ "type": "trade", "trade": t })) else { continue };
                    if socket.send(WsMessage::Text(txt.into())).await.is_err() { break; }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            _ = status_tick.tick() => {
                let s = st.live.status.read().await.clone();
                if socket.send(WsMessage::Text(json!({ "type": "status", "status": s }).to_string().into())).await.is_err() { break; }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(WsMessage::Close(_))) | None | Some(Err(_)) => break,
                _ => {}
            }
        }
    }
    st.live.listeners.fetch_sub(1, Ordering::Relaxed);
}
