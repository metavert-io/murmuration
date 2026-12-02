//! Murmuration server: gathers Solana's long tail from CoinGecko, finds the
//! shape hidden in it, and serves that shape (and live trades) to the sky.

mod analysis;
mod cg;
mod ingest;
mod limit;
mod live;
mod model;
mod solana;
mod store;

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
    mongo_uri: String,
    mongo_db: String,
    cg_key: String,
    cg_base: String,
    cg_per_minute: u32,
    interval_min: u64,
    universe_max: usize,
    live_pools: usize,
    live_credit_budget: u64,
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
            mongo_uri: std::env::var("MONGODB_URI").map_err(|_| anyhow::anyhow!("MONGODB_URI is not set"))?,
            mongo_db: env_or("MONGODB_DB", "murmuration"),
            cg_key: std::env::var("COINGECKO_API_KEY").map_err(|_| anyhow::anyhow!("COINGECKO_API_KEY is not set"))?,
            cg_base: env_or("COINGECKO_BASE", "https://pro-api.coingecko.com/api/v3"),
            cg_per_minute: env_or("COINGECKO_PER_MINUTE", "240").parse()?,
            interval_min: env_or("HARVEST_EVERY_MINUTES", "60").parse()?,
            universe_max: env_or("UNIVERSE_MAX", "160").parse()?,
            live_pools: env_or("LIVE_POOLS", "40").parse()?,
            live_credit_budget: env_or("LIVE_CREDITS_PER_DAY", "4000").parse()?,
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
    cg: cg::CoinGecko,
    store: store::Store,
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

    let store = store::Store::connect(&cfg.mongo_uri, &cfg.mongo_db).await?;
    tracing::info!(db = %cfg.mongo_db, "mongo connected");
    let cg = cg::CoinGecko::new(cfg.cg_key.clone(), cfg.cg_base.clone(), cfg.cg_per_minute);
    let live = live::Live::new(cfg.live_credit_budget);

    let state: S = Arc::new(AppState {
        cg,
        store,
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
    });

    if once {
        harvest(&state).await?;
        return Ok(());
    }
    if std::env::args().any(|a| a == "--rebuild") {
        let h = state.store.load_harvest().await?;
        tracing::info!(tokens = h.tokens.len(), series = h.series.len(), "rebuilding from stored harvest");
        let sky = analysis::build(&h);
        state.store.save_sky(&sky).await?;
        tracing::info!(tokens = sky.tokens.len(), flock = sky.flock_size, "sky rebuilt");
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
        let young: Vec<_> = sky.tokens.iter().filter(|t| t.role == "fledgling").map(|t| (&t.token.symbol, t.born)).collect();
        println!("fledglings {young:?}");
        return Ok(());
    }

    match state.store.load_sky().await {
        Ok(Some(sky)) => {
            tracing::info!(generated_at = sky.generated_at, tokens = sky.tokens.len(), "loaded stored sky");
            install(&state, sky).await;
        }
        Ok(None) => tracing::info!("no stored sky yet"),
        Err(e) => tracing::warn!(error = %e, "could not load stored sky"),
    }

    // Harvest loop.
    {
        let st = state.clone();
        tokio::spawn(async move {
            // After a failed harvest, wait before trying again rather than
            // spending a full harvest's API calls every minute.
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
                            retry_at = Some(Instant::now() + Duration::from_secs(600));
                        }
                    }
                }
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        });
    }
    tokio::spawn(live.clone().run(state.cfg.cg_key.clone()));

    let mut app = Router::new()
        .route("/api/sky", get(sky))
        .route("/api/status", get(status))
        .route("/api/runs", get(runs))
        .route("/api/token/{id}/fine", get(fine))
        .route("/api/token/{id}/trades", get(trades))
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
    let pools: HashMap<String, (String, String)> = by_vol
        .iter()
        .take(state.cfg.live_pools)
        .map(|t| (t.token.pool.clone(), (t.token.id.clone(), t.token.side.clone())))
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
        let mut h = ingest::harvest(&state.cg, state.cfg.universe_max).await?;
        // A harvest that came back thin (an outage, a rate limit) must not
        // replace a good sky.
        let usable = h.series.iter().filter(|s| s.close.len() >= 24).count();
        if h.tokens.len() < 20 || usable * 10 < h.tokens.len() * 6 {
            anyhow::bail!("harvest too thin: {} tokens, {} usable series", h.tokens.len(), usable);
        }
        // Holdings change slowly: refresh each token's at most every six hours.
        let mut cached: HashMap<String, model::Holding> =
            state.store.load_holdings().await.unwrap_or_default().into_iter().map(|x| (x.id.clone(), x)).collect();
        let now = chrono::Utc::now().timestamp();
        let stale: Vec<model::Token> = h
            .tokens
            .iter()
            .filter(|t| cached.get(&t.id).map(|x| now - x.taken_at > 6 * 3600).unwrap_or(true))
            .cloned()
            .collect();
        if !stale.is_empty() {
            let fresh = ingest::holdings(&state.cg, &stale).await;
            tracing::info!(refreshed = fresh.len(), "holdings refreshed");
            if let Err(e) = state.store.save_holdings(&fresh).await {
                tracing::warn!(error = %e, "saving holdings failed");
            }
            for x in fresh {
                cached.insert(x.id.clone(), x);
            }
        }
        h.holdings = h.tokens.iter().filter_map(|t| cached.get(&t.id).cloned()).collect();
        tracing::info!(tokens = h.tokens.len(), series = h.series.len(), calls = h.calls_spent, "harvest gathered");
        let sky = tokio::task::spawn_blocking(move || {
            let sky = analysis::build(&h);
            (sky, h)
        })
        .await?;
        let (sky, h) = sky;
        *state.harvested_fine.write().await =
            (h.taken_at, h.fine.iter().map(|s| (s.id.clone(), s.clone())).collect());
        if let Err(e) = state.store.save_harvest(&h).await {
            tracing::warn!(error = %e, "saving harvest failed");
        }
        if let Err(e) = state.store.save_sky(&sky).await {
            tracing::warn!(error = %e, "saving sky failed");
        }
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
        "calls_this_process": st.cg.calls.load(Ordering::Relaxed),
        "live": *st.live.status.read().await,
        "live_listeners": st.live.listeners.load(Ordering::Relaxed),
        "live_messages_today": st.live.messages_today.load(Ordering::Relaxed),
    }))
    .into_response()
}

async fn runs(State(st): State<S>) -> Response {
    match st.store.runs(96).await {
        Ok(r) => Json(json!({ "runs": r })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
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
        None => match ingest::fine(&st.cg, &tok).await {
            Ok(s) => s,
            Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))).into_response(),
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

async fn trades(State(st): State<S>, Path(id): Path<String>) -> Response {
    match st.store.trades(&id).await {
        Ok(Some(d)) => Json(d).into_response(),
        Ok(None) => (StatusCode::NOT_FOUND, Json(json!({ "error": "no trades stored" }))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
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
