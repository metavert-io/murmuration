//! Turns a harvest into a Sky: where every token sits, which hidden tides
//! move it, when the flock beats as one, and which wallets tie it together.

pub mod counterpoint;
pub mod gravity;
pub mod math;
pub mod wind;

use crate::model::{Harvest, Series, Token};
use math::*;
use nalgebra::DMatrix;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Rolling window for the murmuration replay, in hours, and its step.
const FRAME_WINDOW: usize = 72;
const FRAME_STEP: usize = 6;
/// A token needs this share of hours present to join a window.
const MIN_COVERAGE: f64 = 0.85;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TokenOut {
    #[serde(flatten)]
    pub token: Token,
    /// Index into Sky.grid of the first hour with data.
    pub born: Option<usize>,
    /// "sun" (SOL), "flock" (full history) or "fledgling" (born in the window).
    pub role: String,
    /// Correlation with the market mode, -1..1.
    pub beta: Option<f64>,
    /// Which hidden tide pulls it most: (mode index, +1 / -1), if any.
    pub tide: Option<(usize, i8)>,
    pub tide_strength: Option<f64>,
    pub hurst: Option<f64>,
    pub entropy: Option<f64>,
    /// Hourly volatility of log returns.
    pub vol: Option<f64>,
    /// Takens delay in hours.
    pub tau: Option<usize>,
    /// log10 close per grid hour (None where no data).
    pub logp: Vec<Option<f32>>,
    /// Hilbert phase per grid hour (None where no data).
    pub phase: Vec<Option<f32>>,
    /// Hourly USD volume per grid hour.
    pub vol_usd: Vec<f32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Mode {
    pub index: usize,
    pub eigenvalue: f64,
    pub explained: f64,
    pub significant: bool,
    pub positive: Vec<String>,
    pub negative: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Frame {
    /// Grid index of the window's last hour.
    pub end: usize,
    /// Position per token (same order as Sky.tokens); None = not present.
    pub pos: Vec<Option<[f32; 3]>>,
    pub absorption: f64,
    pub members: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Current {
    pub a: usize,
    pub b: usize,
    pub shared: usize,
    pub jaccard: f64,
    pub rho: Option<f64>,
    pub surprise: f64,
    /// A few of the shared wallets.
    pub wallets: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Bridge {
    pub wallet: String,
    pub tokens: Vec<usize>,
    pub usd: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Insight {
    pub kind: String,
    pub title: String,
    pub body: String,
    pub tokens: Vec<usize>,
    /// Grid hour this insight points at, if any.
    pub hour: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Sky {
    pub generated_at: i64,
    pub calls_spent: u64,
    /// Unix seconds of each grid hour.
    pub grid: Vec<i64>,
    pub tokens: Vec<TokenOut>,
    pub flock_size: usize,
    pub mp_q: f64,
    pub mp_max: f64,
    pub modes: Vec<Mode>,
    pub absorption: f64,
    /// MST over the full window, as token index pairs plus correlation.
    pub skeleton: Vec<(usize, usize, f64)>,
    /// Kuramoto order parameter per grid hour, and the chance level.
    pub sync: Vec<Option<f32>>,
    pub sync_chance: f64,
    pub frames: Vec<Frame>,
    pub currents: Vec<Current>,
    pub bridges: Vec<Bridge>,
    pub machines: usize,
    pub wallets_seen: usize,
    pub insights: Vec<Insight>,
    /// First Wing: who turns first over the last 48 hours.
    #[serde(default)]
    pub wind: Option<wind::Wind>,
    /// Counterpoint: pairs that agree at one tempo and oppose at another.
    #[serde(default)]
    pub counterpoint: Option<counterpoint::Counterpoint>,
    /// Gravity wells: holder concentration, holder growth, apex winners.
    #[serde(default)]
    pub gravity: Option<gravity::Gravity>,
}

/// Put every series on one hourly grid (log10 price). An hour with no
/// trade has no candle; the price stands where the last trade left it.
/// A candle from before the grid starts carries in too, so a quiet but old
/// token is not mistaken for a newborn.
fn align(grid: &[i64], s: &Series) -> Vec<Option<f64>> {
    let mut at: HashMap<i64, f64> = HashMap::new();
    for (t, c) in s.t.iter().zip(&s.close) {
        at.insert(t - t.rem_euclid(3600), *c);
    }
    let start = grid.first().copied().unwrap_or(0);
    let mut last: Option<f64> = s
        .t
        .iter()
        .zip(&s.close)
        .filter(|(t, _)| **t < start)
        .max_by_key(|(t, _)| **t)
        .map(|(_, c)| c.log10());
    let mut out = vec![None; grid.len()];
    for (i, g) in grid.iter().enumerate() {
        if let Some(c) = at.get(g) {
            last = Some(c.log10());
        }
        out[i] = last;
    }
    out
}

/// Pegged assets (stablecoins, yield-bearing dollars) barely move; their
/// "dynamics" are rounding noise, so they stay out of the sky.
fn pegged(s: &Series) -> bool {
    // Percentiles, not extremes: one bad print shouldn't unpeg a stablecoin.
    let mut c: Vec<f64> = s.close.iter().copied().filter(|x| *x > 0.0).collect();
    if c.len() < 12 {
        return false;
    }
    c.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let lo = c[c.len() * 5 / 100];
    let hi = c[(c.len() * 95 / 100).min(c.len() - 1)];
    let range = hi / lo;
    let last = s.close.last().copied().unwrap_or(0.0);
    range < 1.015 || ((0.9..1.1).contains(&last) && range < 1.04)
}

fn returns(lp: &[Option<f64>], a: usize, b: usize) -> Option<Vec<f64>> {
    // Log returns over grid[a..b]; missing hours count as 0 (flat), but a
    // token must be present for MIN_COVERAGE of the window.
    let present = lp[a..b].iter().filter(|x| x.is_some()).count();
    if (present as f64) < MIN_COVERAGE * (b - a) as f64 {
        return None;
    }
    let mut out = Vec::with_capacity(b - a - 1);
    let mut prev: Option<f64> = None;
    for x in &lp[a..b] {
        match (prev, x) {
            (Some(p), Some(v)) => out.push((v - p) * std::f64::consts::LN_10),
            (None, Some(_)) => {}
            _ => out.push(0.0),
        }
        if x.is_some() {
            prev = *x;
        }
    }
    if out.len() + 1 < (b - a) / 2 {
        return None;
    }
    // Pad leading hours so every row has the same length.
    while out.len() < b - a - 1 {
        out.insert(0, 0.0);
    }
    Some(out)
}

/// Lay one window out in 3-D: direction from the residual (market-removed)
/// correlation geometry, distance from the core by how little the token
/// follows the market mode.
fn layout(z: &[Vec<f64>]) -> (Vec<[f64; 3]>, f64, Vec<f64>) {
    let n = z.len();
    let c = correlation(z);
    let (vals, vecs) = eigen_desc(&c);
    let l1 = vals[0].max(1e-9);
    let mut v1 = vecs[0].clone();
    if v1.sum() < 0.0 {
        v1 = -v1;
    }
    let beta: Vec<f64> = (0..n).map(|i| (l1.sqrt() * v1[i]).clamp(-1.0, 1.0)).collect();
    let resid = &c - (&v1 * v1.transpose()) * l1;
    let d = DMatrix::from_fn(n, n, |i, j| {
        if i == j {
            return 0.0;
        }
        let den = (resid[(i, i)] * resid[(j, j)]).sqrt().max(1e-9);
        let r = (resid[(i, j)] / den).clamp(-1.0, 1.0);
        (2.0 * (1.0 - r)).sqrt()
    });
    let mds = classical_mds(&d, 3);
    let mut norms: Vec<f64> = mds.iter().map(|p| (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()).collect();
    norms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let med = norms.get(n / 2).cloned().unwrap_or(1.0).max(1e-9);
    let pos = mds
        .iter()
        .zip(&beta)
        .map(|(p, b)| {
            let q = [p[0] / med, p[1] / med, p[2] / med];
            let len = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt();
            let radius = 0.22 + 0.78 * (1.0 - b.max(0.0).powi(2)).sqrt();
            // Keep some of the MDS distance so the flock is a cloud, not a shell.
            let k = radius * (0.55 + 0.45 * len.min(2.2)) / len.max(0.35);
            [q[0] * k, q[1] * k, q[2] * k]
        })
        .collect();
    (pos, l1 / n as f64, beta)
}

pub fn build(h: &Harvest) -> Sky {
    // ---- the grid: the last HISTORY hours, on the hour ------------------
    let last = h
        .series
        .iter()
        .filter_map(|s| s.t.last().copied())
        .max()
        .unwrap_or(h.taken_at);
    let last = last - last.rem_euclid(3600);
    let hours = crate::ingest::HISTORY_HOURS;
    let grid: Vec<i64> = (0..hours).map(|i| last - ((hours - 1 - i) as i64) * 3600).collect();

    let series: HashMap<&str, &Series> = h.series.iter().map(|s| (s.id.as_str(), s)).collect();
    let mut toks: Vec<TokenOut> = Vec::new();
    let mut lps: Vec<Vec<Option<f64>>> = Vec::new();
    for t in &h.tokens {
        let Some(s) = series.get(t.id.as_str()) else { continue };
        if pegged(s) {
            continue;
        }
        let lp = align(&grid, s);
        let have = lp.iter().filter(|x| x.is_some()).count();
        if have < 12 {
            continue;
        }
        let born = lp.iter().position(|x| x.is_some());
        let mut vol_usd = vec![0f32; grid.len()];
        for (tt, v) in s.t.iter().zip(&s.volume) {
            if let Ok(i) = grid.binary_search(&(tt - tt.rem_euclid(3600))) {
                vol_usd[i] = *v as f32;
            }
        }
        toks.push(TokenOut {
            token: t.clone(),
            born,
            role: String::new(),
            beta: None,
            tide: None,
            tide_strength: None,
            hurst: None,
            entropy: None,
            vol: None,
            tau: None,
            logp: lp.iter().map(|x| x.map(|v| v as f32)).collect(),
            phase: vec![None; grid.len()],
            vol_usd,
        });
        lps.push(lp);
    }
    let n = toks.len();

    // ---- per-token character: memory, complexity, rhythm ----------------
    for i in 0..n {
        let start = toks[i].born.unwrap_or(0);
        let seg: Vec<f64> = {
            // Forward-fill the token's own segment for phase work.
            let mut v = Vec::new();
            let mut lastv = None;
            for x in &lps[i][start..] {
                if let Some(x) = x {
                    lastv = Some(*x);
                }
                v.push(lastv.unwrap_or(0.0));
            }
            v
        };
        if seg.len() >= 96 {
            let sw = swell(&seg, 5, 49);
            let ph = hilbert_phase(&sw);
            // Trim the first 12h, where the transform rings. The last hours stay
            // so the live sky has a pulse; synchrony leaves them out.
            for (k, p) in ph.iter().enumerate() {
                if k >= 12 {
                    toks[i].phase[start + k] = Some(*p as f32);
                }
            }
            toks[i].tau = Some(ami_delay(&sw, 48).max(1));
        }
        let r: Vec<f64> = seg.windows(2).map(|w| (w[1] - w[0]) * std::f64::consts::LN_10).collect();
        if r.len() >= 64 {
            toks[i].hurst = dfa_hurst(&r);
            toks[i].entropy = permutation_entropy(&seg);
            toks[i].vol = Some(std(&r));
        }
    }

    // ---- the full-window flock: modes, MST ------------------------------
    let full: Vec<(usize, Vec<f64>)> = (0..n).filter_map(|i| returns(&lps[i], 0, hours).map(|r| (i, r))).collect();
    let flock_idx: Vec<usize> = full.iter().map(|x| x.0).collect();
    let z: Vec<Vec<f64>> = full.iter().map(|x| zscore_winsor(&x.1, 5.0)).collect();
    let fset: HashSet<usize> = flock_idx.iter().copied().collect();
    for (i, t) in toks.iter_mut().enumerate() {
        t.role = if t.token.id == crate::ingest::WSOL {
            "sun".into()
        } else if fset.contains(&i) {
            "flock".into()
        } else {
            "fledgling".into()
        };
    }

    let mut modes = Vec::new();
    let mut skeleton = Vec::new();
    let (mut mp_q, mut mp_max, mut absorption) = (0.0, 0.0, 0.0);
    let mut corr_full: Option<DMatrix<f64>> = None;
    let mut counter: Option<counterpoint::Counterpoint> = None;
    if z.len() >= 8 {
        let c = correlation(&z);
        let (vals, vecs) = eigen_desc(&c);
        let m = z.len();
        let t_len = z[0].len();
        let (q, _lo, hi) = marchenko_pastur(m, t_len);
        mp_q = q;
        mp_max = hi;
        absorption = vals[0] / m as f64;
        let syms: Vec<String> = flock_idx.iter().map(|&i| toks[i].token.symbol.clone()).collect();
        let sym = |k: usize| syms[k].clone();
        for (k, (lam, v)) in vals.iter().zip(&vecs).enumerate().take(8) {
            let mut v = v.clone();
            if v.sum() < 0.0 {
                v = -v;
            }
            let mut order: Vec<usize> = (0..m).collect();
            order.sort_by(|&a, &b| v[b].partial_cmp(&v[a]).unwrap());
            let positive: Vec<String> = order.iter().take(5).filter(|&&i| v[i] > 0.05).map(|&i| sym(i)).collect();
            let negative: Vec<String> =
                order.iter().rev().take(5).filter(|&&i| v[i] < -0.05).map(|&i| sym(i)).collect();
            modes.push(Mode {
                index: k,
                eigenvalue: *lam,
                explained: lam / m as f64,
                significant: *lam > hi,
                positive,
                negative,
            });
            if k == 0 {
                for (j, &ti) in flock_idx.iter().enumerate() {
                    toks[ti].beta = Some((lam.sqrt() * v[j]).clamp(-1.0, 1.0));
                }
            }
        }
        // Tides: the significant modes after the market mode. Each token
        // joins the tide whose pull on it (lambda * loading^2) is greatest,
        // if that pull is a meaningful share of its variance.
        let sig: Vec<usize> = (1..vals.len().min(8)).filter(|&k| vals[k] > hi).collect();
        for (j, &ti) in flock_idx.iter().enumerate() {
            let mut best: Option<(usize, i8, f64)> = None;
            for &k in &sig {
                let mut v = vecs[k].clone();
                if v.sum() < 0.0 {
                    v = -v;
                }
                let pull = vals[k] * v[j] * v[j];
                if best.map(|b| pull > b.2).unwrap_or(true) {
                    best = Some((k, if v[j] >= 0.0 { 1 } else { -1 }, pull));
                }
            }
            if let Some((k, sgn, pull)) = best {
                if pull > 0.06 {
                    toks[ti].tide = Some((k, sgn));
                    toks[ti].tide_strength = Some(pull);
                }
            }
        }
        let d = c.map(|r| (2.0 * (1.0 - r)).max(0.0).sqrt());
        for (a, b) in mst(&d) {
            skeleton.push((flock_idx[a], flock_idx[b], c[(a, b)]));
        }
        let mut v1 = vecs[0].clone();
        if v1.sum() < 0.0 {
            v1 = -v1;
        }
        counter = Some(counterpoint::build(&z, vals[0], &v1, &flock_idx));
        corr_full = Some(c);
    }

    // ---- synchrony: Kuramoto R per hour ---------------------------------
    let mut sync = vec![None; grid.len()];
    let mut counts = Vec::new();
    for (hh, slot) in sync.iter_mut().enumerate() {
        let ph: Vec<f64> = toks.iter().filter_map(|t| t.phase[hh].map(|p| p as f64)).collect();
        if ph.len() >= 8 && hh + 12 < grid.len() {
            *slot = Some(order_parameter(&ph) as f32);
            counts.push(ph.len());
        }
    }
    let typical = if counts.is_empty() { 1.0 } else { counts.iter().sum::<usize>() as f64 / counts.len() as f64 };
    let sync_chance = (std::f64::consts::PI / (4.0 * typical)).sqrt(); // E|R| for random phases

    // ---- the murmuration: rolling windows, aligned frame to frame -------
    let mut frames: Vec<Frame> = Vec::new();
    let mut prev: Option<Vec<Option<[f64; 3]>>> = None;
    let mut end = FRAME_WINDOW;
    while end <= hours {
        let a = end - FRAME_WINDOW;
        let rows: Vec<(usize, Vec<f64>)> =
            (0..n).filter_map(|i| returns(&lps[i], a, end).map(|r| (i, zscore_winsor(&r, 5.0)))).collect();
        let mut pos: Vec<Option<[f64; 3]>> = vec![None; n];
        let mut absorb = 0.0;
        if rows.len() >= 8 {
            let zz: Vec<Vec<f64>> = rows.iter().map(|r| r.1.clone()).collect();
            let (p, ab, _beta) = layout(&zz);
            absorb = ab;
            for (k, (i, _)) in rows.iter().enumerate() {
                pos[*i] = Some(p[k]);
            }
            // Tokens already trading but too new to correlate wait at the rim,
            // each at its own fixed bearing, until they have enough history.
            for i in 0..n {
                if pos[i].is_none() && lps[i][end - 1].is_some() {
                    let a = i as f64 * 2.399_963; // golden angle
                    let y = ((i * 7919) % 100) as f64 / 100.0 * 0.8 - 0.4;
                    let r = 1.2 * (1.0 - y * y).sqrt();
                    pos[i] = Some([r * a.cos(), y, r * a.sin()]);
                }
            }
            if let Some(pv) = &prev {
                let (mut from, mut to) = (Vec::new(), Vec::new());
                for i in 0..n {
                    if let (Some(x), Some(y)) = (pos[i], pv[i]) {
                        from.push(x);
                        to.push(y);
                    }
                }
                if from.len() >= 4 {
                    let r = procrustes(&from, &to);
                    for p in pos.iter_mut().flatten() {
                        *p = apply(&r, *p);
                    }
                }
            }
        }
        frames.push(Frame {
            end: end - 1,
            pos: pos.iter().map(|p| p.map(|q| [q[0] as f32, q[1] as f32, q[2] as f32])).collect(),
            absorption: absorb,
            members: rows.len(),
        });
        // Carry forward last-known positions so a token missing one frame
        // still anchors the next alignment.
        let mut carry = prev.unwrap_or_else(|| vec![None; n]);
        for i in 0..n {
            if pos[i].is_some() {
                carry[i] = pos[i];
            }
        }
        prev = Some(carry);
        end += FRAME_STEP;
    }

    // ---- undercurrents: wallets that trade across tokens ---------------
    let index_of: HashMap<&str, usize> = toks.iter().enumerate().map(|(i, t)| (t.token.id.as_str(), i)).collect();
    let mut wallet_tokens: HashMap<&str, HashMap<usize, f64>> = HashMap::new();
    for tt in &h.trades {
        let Some(&i) = index_of.get(tt.id.as_str()) else { continue };
        for tr in &tt.trades {
            *wallet_tokens.entry(tr.wallet.as_str()).or_default().entry(i).or_default() += tr.usd;
        }
    }
    let wallets_seen = wallet_tokens.len();
    // A wallet active in a large share of the flock is a machine (router,
    // MEV bot, market maker), not a human bridge.
    let machine_cut = ((n as f64 * 0.15).ceil() as usize).max(8);
    let machines = wallet_tokens.values().filter(|m| m.len() >= machine_cut).count();
    let mut unique: Vec<usize> = vec![0; n];
    for m in wallet_tokens.values() {
        if m.len() < machine_cut {
            for &i in m.keys() {
                unique[i] += 1;
            }
        }
    }
    let mut pair: HashMap<(usize, usize), Vec<&str>> = HashMap::new();
    let mut bridges: Vec<Bridge> = Vec::new();
    for (w, m) in &wallet_tokens {
        if m.len() < 2 || m.len() >= machine_cut {
            continue;
        }
        let mut ks: Vec<usize> = m.keys().copied().collect();
        ks.sort();
        for x in 0..ks.len() {
            for y in (x + 1)..ks.len() {
                pair.entry((ks[x], ks[y])).or_default().push(w);
            }
        }
        if ks.len() >= 3 {
            bridges.push(Bridge { wallet: w.to_string(), tokens: ks, usd: m.values().sum() });
        }
    }
    bridges.sort_by(|a, b| b.tokens.len().cmp(&a.tokens.len()).then(b.usd.partial_cmp(&a.usd).unwrap()));
    bridges.truncate(24);

    let flock_pos: HashMap<usize, usize> = flock_idx.iter().enumerate().map(|(k, &i)| (i, k)).collect();
    let mut currents: Vec<Current> = pair
        .into_iter()
        .filter(|(_, ws)| ws.len() >= 3)
        .map(|((a, b), ws)| {
            let shared = ws.len();
            let jac = shared as f64 / (unique[a] + unique[b]).saturating_sub(shared).max(1) as f64;
            let rho = match (&corr_full, flock_pos.get(&a), flock_pos.get(&b)) {
                (Some(c), Some(&x), Some(&y)) => Some(c[(x, y)]),
                _ => None,
            };
            let mut wallets: Vec<String> = ws.iter().take(6).map(|w| w.to_string()).collect();
            wallets.sort();
            Current { a, b, shared, jaccard: jac, rho, surprise: 0.0, wallets }
        })
        .collect();
    // Keep the strongest few per token so the sky stays readable.
    currents.sort_by(|x, y| y.jaccard.partial_cmp(&x.jaccard).unwrap());
    let mut per: Vec<usize> = vec![0; n];
    currents.retain(|c| {
        if per[c.a] >= 6 || per[c.b] >= 6 {
            return false;
        }
        per[c.a] += 1;
        per[c.b] += 1;
        true
    });
    let m = currents.len().max(1) as f64;
    for (rank, c) in currents.iter_mut().enumerate() {
        let strength = 1.0 - rank as f64 / m;
        c.surprise = strength * (1.0 - c.rho.map(|r| r.abs()).unwrap_or(0.5));
    }

    let depth: Vec<f64> = toks.iter().map(|t| t.token.liquidity_usd).collect();
    let wind = wind::build(&h.fine, &index_of, &depth);
    let betas: Vec<Option<f64>> = toks.iter().map(|t| t.beta).collect();
    let grav = gravity::build(&h.holdings, &index_of, &betas);

    let mut sky = Sky {
        generated_at: h.taken_at,
        calls_spent: h.calls_spent,
        grid,
        flock_size: flock_idx.len(),
        tokens: toks,
        mp_q,
        mp_max,
        modes,
        absorption,
        skeleton,
        sync,
        sync_chance,
        frames,
        currents,
        bridges,
        machines,
        wallets_seen,
        insights: vec![],
        wind,
        counterpoint: counter,
        gravity: grav,
    };
    sky.insights = insights(&sky);
    sky
}

fn pct(x: f64) -> String {
    format!("{:.0}%", x * 100.0)
}

fn when(ts: i64) -> String {
    chrono::DateTime::from_timestamp(ts, 0)
        .map(|d| d.format("%a %d %b, %H:00 UTC").to_string())
        .unwrap_or_default()
}

/// Plain-language findings, every number taken from the sky itself.
fn insights(s: &Sky) -> Vec<Insight> {
    let mut out = Vec::new();
    let sym = |i: usize| s.tokens[i].token.symbol.clone();

    if let Some(m0) = s.modes.first() {
        out.push(Insight {
            kind: "market-mode".into(),
            title: "Mostly one bet".to_string(),
            body: format!(
                "One shared mode explains {} of all hourly movement across every token with two full weeks of history. \
                 Random noise would top out at an eigenvalue of {:.1}; this one is {:.1}, {:.0}× that ceiling. \
                 Tokens near the core of the flock follow it; the ones at the edge are on their own.",
                pct(m0.explained),
                s.mp_max,
                m0.eigenvalue,
                m0.eigenvalue / s.mp_max.max(1e-9)
            ),
            tokens: vec![],
            hour: None,
        });
    }
    let tides: Vec<&Mode> = s.modes.iter().skip(1).filter(|m| m.significant).collect();
    if let Some(t) = tides.first() {
        let members: Vec<usize> = s
            .tokens
            .iter()
            .enumerate()
            .filter(|(_, x)| x.tide.map(|(k, _)| k == t.index).unwrap_or(false))
            .map(|(i, _)| i)
            .collect();
        let neg = if t.negative.is_empty() {
            String::new()
        } else {
            format!(", and pushes {} the other way", t.negative.join(", "))
        };
        out.push(Insight {
            kind: "tides".into(),
            title: format!(
                "{} hidden tide{} under the market",
                tides.len(),
                if tides.len() == 1 { "" } else { "s" }
            ),
            body: format!(
                "After removing the market mode, {} more {} clear of the noise ceiling. \
                 The strongest moves {} together{}. No category label put them there: the price paths did.",
                tides.len(),
                if tides.len() == 1 { "pattern stands" } else { "patterns stand" },
                t.positive.join(", "),
                neg
            ),
            tokens: members,
            hour: None,
        });
    }
    // Peak synchrony, within the hours the replay can reach.
    let first = s.frames.first().map(|f| f.end).unwrap_or(0);
    if let Some((hh, r)) = s
        .sync
        .iter()
        .enumerate()
        .filter(|(i, _)| *i >= first)
        .filter_map(|(i, r)| r.map(|r| (i, r)))
        .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap())
    {
        out.push(Insight {
            kind: "sync".into(),
            title: "The hour the flock turned together".into(),
            body: format!(
                "On {} most of the flock's swells lined up: synchrony reached {:.2}, against {:.2} for random timing. \
                 Scrub the replay there and the lights pulse in step.",
                when(s.grid[hh]),
                r,
                s.sync_chance
            ),
            tokens: vec![],
            hour: Some(hh),
        });
    }
    // The most surprising current.
    if let Some(c) = s
        .currents
        .iter()
        .filter(|c| c.rho.is_some())
        .max_by(|a, b| a.surprise.partial_cmp(&b.surprise).unwrap())
    {
        out.push(Insight {
            kind: "current".into(),
            title: format!("{} and {} share traders, not prices", sym(c.a), sym(c.b)),
            body: format!(
                "{} wallets traded both in their latest 300 trades each, yet their hourly returns correlate at only {:.2}. \
                 The connection is people, not price: a current under the surface.",
                c.shared,
                c.rho.unwrap_or(0.0)
            ),
            tokens: vec![c.a, c.b],
            hour: None,
        });
    }
    // Loners.
    let mut loners: Vec<(usize, f64)> =
        s.tokens.iter().enumerate().filter_map(|(i, t)| t.beta.map(|b| (i, b.abs()))).collect();
    loners.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
    if loners.len() >= 3 {
        let names: Vec<String> = loners.iter().take(3).map(|x| sym(x.0)).collect();
        out.push(Insight {
            kind: "loners".into(),
            title: "Flying alone".into(),
            body: format!(
                "{} barely follow the market mode (|β| under {:.2}). They sit at the rim of the flock: \
                 whatever moves them is their own story.",
                names.join(", "),
                loners[2].1 + 0.005
            ),
            tokens: loners.iter().take(3).map(|x| x.0).collect(),
            hour: None,
        });
    }
    // Memory.
    let mut mem: Vec<(usize, f64)> =
        s.tokens.iter().enumerate().filter_map(|(i, t)| t.hurst.map(|h| (i, h))).collect();
    mem.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
    if mem.len() >= 2 {
        let (hi, lo) = (mem[0], mem[mem.len() - 1]);
        out.push(Insight {
            kind: "memory".into(),
            title: format!("{} remembers, {} forgets", sym(hi.0), sym(lo.0)),
            body: format!(
                "Detrended fluctuation analysis gives {} a Hurst exponent of {:.2}: its moves tend to continue. \
                 {} sits at {:.2}: its moves tend to reverse. A random walk would read 0.50.",
                sym(hi.0),
                hi.1,
                sym(lo.0),
                lo.1
            ),
            tokens: vec![hi.0, lo.0],
            hour: None,
        });
    }
    // Fledglings.
    let young: Vec<usize> = s.tokens.iter().enumerate().filter(|(_, t)| t.role == "fledgling").map(|(i, _)| i).collect();
    if !young.is_empty() {
        out.push(Insight {
            kind: "fledglings".into(),
            title: format!("{} joined the flock mid-flight", young.len()),
            body: "These tokens have less than two weeks of trading. In the replay they appear the hour their pool \
                   first traded and find their place among the others."
                .to_string(),
            tokens: young,
            hour: None,
        });
    }
    if let Some(w) = s.wind.as_ref().filter(|w| w.edges.is_empty()) {
        out.push(Insight {
            kind: "first-wing".into(),
            title: "Nobody turns first right now".into(),
            body: format!(
                "Across {} token pairs over the last 48 hours of five-minute trading, no lead beats time-shuffled copies of itself \
                 once false discoveries are controlled. The flock is moving in step, or not at all.",
                w.pairs_tested
            ),
            tokens: vec![],
            hour: None,
        });
    }
    if let Some(w) = s.wind.as_ref().filter(|w| !w.edges.is_empty()) {
        let mut order: Vec<&wind::WindToken> = w.tokens.iter().collect();
        order.sort_by_key(|t| t.rank);
        let van: Vec<String> = order.iter().take(3).map(|t| sym(t.index)).collect();
        let echo: Vec<String> = order.iter().rev().take(3).map(|t| sym(t.index)).collect();
        out.push(Insight {
            kind: "first-wing".into(),
            title: format!("Who turns first: {}", van.join(", ")),
            body: format!(
                "Over the last 48 hours of five-minute trading, {} of {} token pairs show a lead that beats time-shuffled copies of themselves. \
                 {:.0}% of that lead-lag is one clean cascade; the rest circulates in loops. {} tend to move ahead of the flock; {} tend to move after it. \
                 Ahead of, not causing: a lead is a pattern in timing, not a reason.",
                w.edges.len(),
                w.pairs_tested,
                w.cascade * 100.0,
                van.join(", "),
                echo.join(", ")
            ),
            tokens: order.iter().take(3).map(|t| t.index).collect(),
            hour: None,
        });
        if let Some(u) = w
            .tokens
            .iter()
            .filter(|t| t.updraft > 1.5 && t.potential > 0.0 && t.leads >= 2)
            .max_by(|a, b| a.updraft.partial_cmp(&b.updraft).unwrap())
        {
            let depth = s.tokens[u.index].token.liquidity_usd;
            out.push(Insight {
                kind: "updraft".into(),
                title: format!("Updraft: {} turns early for its size", sym(u.index)),
                body: format!(
                    "With a pool of ${:.1}M, {} would be expected to trail the deep pools. Instead it moves ahead of {} tokens{}, \
                     ranking {} of {} for lead, {:.1} standard deviations above what its depth predicts.",
                    depth / 1e6,
                    sym(u.index),
                    u.leads,
                    u.median_lag_min.map(|m| format!(" by a median {m} minutes")).unwrap_or_default(),
                    u.rank,
                    w.members,
                    u.updraft
                ),
                tokens: vec![u.index],
                hour: None,
            });
        }
        if let Some(c) = w.cycles.first() {
            let [a, b, d] = c.tokens;
            out.push(Insight {
                kind: "loop".into(),
                title: format!("A leaderless loop: {} → {} → {} → {}", sym(a), sym(b), sym(d), sym(a)),
                body: "Each of these moves ahead of the next, and the last moves ahead of the first. No ranking can explain a loop: \
                       it is the curl of the lead-lag field, the part of the market that chases its own tail."
                    .to_string(),
                tokens: vec![a, b, d],
                hour: None,
            });
        }
    }
    if let Some(cp) = &s.counterpoint {
        let beats_chance = cp.found as f64 > 2.0 * cp.chance + 1.0;
        if let (Some(d), true) = (cp.duets.first(), beats_chance) {
            let bt = &d.bands[d.together];
            let ba = &d.bands[d.apart];
            out.push(Insight {
                kind: "counterpoint".into(),
                title: format!("{} and {}: partners at one tempo, opponents at another", sym(d.a), sym(d.b)),
                body: format!(
                    "With the market taken out, their hourly returns correlate at only {:.2}. Split by tempo, they move together \
                     on {} swings ({:.2}) and against each other on {} swings ({:.2}), in each week separately. The two cancel. \
                     {} of {} pairs show a duet like this; time-shifted copies of the same tokens produce about {:.1}.",
                    d.rho_resid,
                    counterpoint::BANDS[d.together].0,
                    bt.rho,
                    counterpoint::BANDS[d.apart].0,
                    ba.rho,
                    cp.found,
                    cp.pairs_tested,
                    cp.chance
                ),
                tokens: vec![d.a, d.b],
                hour: None,
            });
        } else if cp.found > 0 {
            out.push(Insight {
                kind: "counterpoint".into(),
                title: "Duets, but no more than chance".into(),
                body: format!(
                    "{} pairs look unrelated overall yet move together at one tempo and against each other at another, in both weeks. \
                     Time-shifted copies of the same tokens produce about {:.1} such pairs, so this fortnight's duets are curiosities, \
                     not structure. A single number hides nothing here that chance wouldn't.",
                    cp.found, cp.chance
                ),
                tokens: cp.duets.iter().flat_map(|d| [d.a, d.b]).collect(),
                hour: None,
            });
        }
    }
    if let Some(g) = &s.gravity {
        let mut deep: Vec<&gravity::Well> =
            g.wells.iter().filter(|w| w.top10.is_some() && w.holders.unwrap_or(0) >= 500).collect();
        deep.sort_by(|a, b| b.top10.partial_cmp(&a.top10).unwrap());
        if let (Some(w), Some(med)) = (deep.first(), g.median_top10) {
            out.push(Insight {
                kind: "gravity".into(),
                title: format!("The deepest well: {}", sym(w.index)),
                body: format!(
                    "Among tokens with at least 500 holders, ten addresses hold {:.0}% of {}'s supply; across the flock the middle token's top ten hold {:.0}%. \
                     These are on-chain balances, so pools, exchanges and lockers count as holders: a deep well means few \
                     places hold the supply, not necessarily few people.",
                    w.top10.unwrap() * 100.0,
                    sym(w.index),
                    med * 100.0
                ),
                tokens: deep.iter().take(5).map(|w| w.index).collect(),
                hour: None,
            });
        }
        let mut grow: Vec<(usize, f64)> =
            g.wells.iter().filter(|w| w.holders.unwrap_or(0) >= 500).filter_map(|w| Some((w.index, w.change7?))).collect();
        grow.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        if grow.len() >= 2 {
            let (up, down) = (grow[0], grow[grow.len() - 1]);
            out.push(Insight {
                kind: "holders".into(),
                title: format!("{} gathers holders, {} sheds them", sym(up.0), sym(down.0)),
                body: format!(
                    "Over the last seven days {}'s holder count changed by {:+.1}% and {}'s by {:+.1}%, the widest spread among \
                     tokens with at least 500 holders.",
                    sym(up.0),
                    up.1 * 100.0,
                    sym(down.0),
                    down.1 * 100.0
                ),
                tokens: vec![up.0, down.0],
                hour: None,
            });
        }
        if let Some(a) = g.apex.first() {
            out.push(Insight {
                kind: "apex".into(),
                title: format!("One wallet wins in {} places", a.tokens.len()),
                body: format!(
                    "Wallet {}…{} ranks among the top 50 by realized profit on {}, about ${:.1}M realized across them. \
                     Wallets that rank on a tenth of the flock or more are set aside as market makers and routers.",
                    &a.wallet[..4.min(a.wallet.len())],
                    &a.wallet[a.wallet.len().saturating_sub(4)..],
                    a.tokens.iter().map(|&i| sym(i)).collect::<Vec<_>>().join(", "),
                    a.realized_usd / 1e6
                ),
                tokens: a.tokens.clone(),
                hour: None,
            });
        }
        if let (Some(r), Some(p)) = (g.conc_beta_rho, g.conc_beta_p) {
            if p < 0.05 {
                out.push(Insight {
                    kind: "gravity-beta".into(),
                    title: if r < 0.0 {
                        "Tightly held tokens fly alone".into()
                    } else {
                        "Tightly held tokens fly with the herd".into()
                    },
                    body: format!(
                        "Across {} tokens, the share held by the top ten and how closely a token follows the market have a rank \
                         correlation of {:.2} (permutation p = {:.3}). {}",
                        g.conc_beta_n,
                        r,
                        p,
                        if r < 0.0 {
                            "The deeper the well, the more a token moves to its own beat."
                        } else {
                            "The deeper the well, the more a token moves with everything else."
                        }
                    ),
                    tokens: vec![],
                    hour: None,
                });
            }
        }
    }
    if let Some(b) = s.bridges.first() {
        out.push(Insight {
            kind: "bridge".into(),
            title: format!("One wallet, {} tokens", b.tokens.len()),
            body: format!(
                "Wallet {}…{} appears in the recent trades of {}. {} other wallets trade across so much of the flock that we count them as machines and leave them out.",
                &b.wallet[..4.min(b.wallet.len())],
                &b.wallet[b.wallet.len().saturating_sub(4)..],
                b.tokens.iter().map(|&i| sym(i)).collect::<Vec<_>>().join(", "),
                s.machines
            ),
            tokens: b.tokens.clone(),
            hour: None,
        });
    }
    out
}
