//! First Wing: who turns first.
//!
//! Correlation is symmetric: it says who moves *with* whom. Lead-lag is the
//! antisymmetric half. For every pair of actively traded tokens we compare
//! how i's 5-minute returns line up with j's 5..30 minutes later against the
//! reverse. Simultaneous co-movement cancels exactly. Pairs that do no
//! better than circularly time-shifted copies of themselves are dropped
//! (Benjamini-Hochberg at 5%).
//!
//! Combinatorial Hodge decomposition then splits what remains into a
//! gradient (one lead potential per token: vanguards to echoes) and a
//! divergence-free part (leaderless loops: A before B before C before A).

use super::math::{mean, zscore_winsor};
use crate::model::Series;
use nalgebra::{DMatrix, DVector};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Five-minute bars in the window (48 hours).
pub const BARS: usize = 576;
const BAR_SECS: i64 = 300;
const MAX_LAG: usize = 6; // 30 minutes
const SURROGATES: usize = 40;
/// A token must trade in this share of bars, or sparse trading alone would
/// make it look like it lags (the Epps effect).
const MIN_ACTIVE: f64 = 0.6;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WindEdge {
    /// Leader and follower, as Sky token indices.
    pub lead: usize,
    pub follow: usize,
    /// Lead strength (antisymmetric correlation difference), > 0.
    pub strength: f64,
    /// Lag at which the follower echoes the leader most, in minutes.
    pub lag_min: u32,
    /// Share of this edge explained by the lead potential (0..1).
    pub gradient_share: f64,
    pub p: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WindCycle {
    /// a before b before c before a.
    pub tokens: [usize; 3],
    pub curl: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WindToken {
    pub index: usize,
    /// Lead potential, centred: > 0 turns earlier than the flock.
    pub potential: f64,
    /// 1 = earliest.
    pub rank: usize,
    /// Followers it leads significantly, and the median lag to them.
    pub leads: usize,
    pub follows: usize,
    pub median_lag_min: Option<u32>,
    /// Lead potential beyond what pool depth predicts, in standard deviations.
    pub updraft: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Wind {
    pub start: i64,
    pub end: i64,
    pub members: usize,
    pub pairs_tested: usize,
    pub edges: Vec<WindEdge>,
    pub cycles: Vec<WindCycle>,
    pub tokens: Vec<WindToken>,
    /// Share of lead-lag structure that is a clean cascade (0..1).
    pub cascade: f64,
    /// Slope of lead potential on log10 pool depth.
    pub depth_slope: f64,
}

/// Complementary error function (Numerical Recipes erfcc), relative error
/// below 1.2e-7 everywhere, so small p-values stay accurate.
fn erfc(x: f64) -> f64 {
    let z = x.abs();
    let t = 1.0 / (1.0 + 0.5 * z);
    let r = t * (-z * z - 1.26551223
        + t * (1.00002368
            + t * (0.37409196
                + t * (0.09678418
                    + t * (-0.18628806
                        + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))
        .exp();
    if x >= 0.0 { r } else { 2.0 - r }
}

struct Lcg(u64);
impl Lcg {
    fn next(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % n
    }
}

/// Correlation of a(t) with b(t + lag), for standardised series; `shift`
/// circularly rotates b first (0 = none).
#[inline]
fn lagged(a: &[f64], b: &[f64], lag: isize, shift: usize) -> f64 {
    let n = a.len();
    let mut s = 0.0;
    let mut k = 0usize;
    for t in 0..n {
        let u = t as isize + lag;
        if u < 0 || u >= n as isize {
            continue;
        }
        let bj = (u as usize + shift) % n;
        s += a[t] * b[bj];
        k += 1;
    }
    if k < 2 {
        0.0
    } else {
        s / k as f64
    }
}

const WEIGHTS: [f64; MAX_LAG] = [1.0, 0.5, 1.0 / 3.0, 0.25, 0.2, 1.0 / 6.0];

/// The antisymmetric lead of a over b: > 0 when a's moves show up in b later.
fn lead(a: &[f64], b: &[f64], shift: usize) -> f64 {
    let wsum: f64 = WEIGHTS.iter().sum();
    let mut l = 0.0;
    for (k, w) in WEIGHTS.iter().enumerate() {
        let tau = (k + 1) as isize;
        l += w * (lagged(a, b, tau, shift) - lagged(a, b, -tau, shift));
    }
    0.5 * l / wsum
}

fn best_lag(a: &[f64], b: &[f64]) -> u32 {
    let mut best = (f64::MIN, 1usize);
    for tau in 1..=MAX_LAG {
        let r = lagged(a, b, tau as isize, 0);
        if r > best.0 {
            best = (r, tau);
        }
    }
    (best.1 as i64 * BAR_SECS / 60) as u32
}

/// `fine` holds 5-minute series keyed by token id; `index` maps id -> Sky index;
/// `depth` is pool depth per Sky index.
pub fn build(fine: &[Series], index: &HashMap<&str, usize>, depth: &[f64]) -> Option<Wind> {
    let last = fine.iter().filter_map(|s| s.t.last().copied()).max()?;
    let last = last - last.rem_euclid(BAR_SECS);
    let start = last - (BARS as i64 - 1) * BAR_SECS;

    // Align, forward-fill, and keep only actively traded tokens.
    let mut members: Vec<(usize, Vec<f64>)> = Vec::new();
    for s in fine {
        let Some(&ti) = index.get(s.id.as_str()) else { continue };
        let mut px = vec![None; BARS];
        let mut active = 0usize;
        for (t, c) in s.t.iter().zip(&s.close) {
            let t = t - t.rem_euclid(BAR_SECS);
            if t < start || t > last || *c <= 0.0 {
                continue;
            }
            let k = ((t - start) / BAR_SECS) as usize;
            if px[k].is_none() {
                active += 1;
            }
            px[k] = Some(c.ln());
        }
        if (active as f64) < MIN_ACTIVE * BARS as f64 {
            continue;
        }
        let mut lastp = s
            .t
            .iter()
            .zip(&s.close)
            .filter(|(t, c)| **t < start && **c > 0.0)
            .max_by_key(|(t, _)| **t)
            .map(|(_, c)| c.ln());
        let mut filled = Vec::with_capacity(BARS);
        for p in px {
            if p.is_some() {
                lastp = p;
            }
            filled.push(lastp);
        }
        let first = filled.iter().position(|x| x.is_some()).unwrap_or(BARS);
        let r: Vec<f64> = (1..BARS)
            .map(|k| match (filled[k - 1], filled[k]) {
                (Some(a), Some(b)) if k > first => b - a,
                _ => 0.0,
            })
            .collect();
        members.push((ti, zscore_winsor(&r, 5.0)));
    }
    let n = members.len();
    if n < 8 {
        return None;
    }

    // Lead matrix with surrogate p-values.
    let mut l = DMatrix::<f64>::zeros(n, n);
    let mut w = DMatrix::<f64>::zeros(n, n);
    let mut tests: Vec<(usize, usize, f64, f64)> = Vec::new(); // i, j, L, p
    let len = members[0].1.len();
    let mut rng = Lcg(0x5eed_1ead);
    for i in 0..n {
        for j in (i + 1)..n {
            let (a, b) = (&members[i].1, &members[j].1);
            let lij = lead(a, b, 0);
            let r0 = lagged(a, b, 0, 0);
            // Every pair stays in the graph (a small floor keeps it connected);
            // co-moving pairs count for more.
            let wij = r0 * r0 + 0.01;
            w[(i, j)] = wij;
            w[(j, i)] = wij;
            // The pair's own null: its lead after circular time shifts, which
            // keep each series' autocorrelation but break their timing.
            let mut ss = 0.0;
            for _ in 0..SURROGATES {
                let shift = 48 + rng.next(len - 96);
                ss += lead(a, b, shift).powi(2);
            }
            let sd = (ss / SURROGATES as f64).sqrt().max(1e-9);
            let p = erfc((lij / sd).abs() / std::f64::consts::SQRT_2);
            tests.push((i, j, lij, p));
        }
    }
    // Benjamini-Hochberg.
    let m = tests.len();
    let mut order: Vec<usize> = (0..m).collect();
    order.sort_by(|&x, &y| tests[x].3.partial_cmp(&tests[y].3).unwrap());
    let mut cut = 0usize;
    for (rank, &k) in order.iter().enumerate() {
        if tests[k].3 <= 0.05 * (rank + 1) as f64 / m as f64 {
            cut = rank + 1;
        }
    }
    let kept: Vec<usize> = order[..cut].to_vec();
    if kept.is_empty() {
        // No lead beat chance: there is no ranking to report.
        return Some(Wind {
            start,
            end: last,
            members: n,
            pairs_tested: m,
            edges: vec![],
            cycles: vec![],
            tokens: vec![],
            cascade: 0.0,
            depth_slope: 0.0,
        });
    }
    for &k in &kept {
        let (i, j, lij, _) = tests[k];
        l[(i, j)] = lij;
        l[(j, i)] = -lij;
    }

    // Hodge: least-squares potential s with s_i - s_j ~ L_ij.
    let mut lap = DMatrix::<f64>::zeros(n, n);
    let mut div = DVector::<f64>::zeros(n);
    for i in 0..n {
        for j in 0..n {
            if i == j {
                continue;
            }
            lap[(i, i)] += w[(i, j)];
            lap[(i, j)] -= w[(i, j)];
            div[i] += w[(i, j)] * l[(i, j)];
        }
    }
    for i in 0..n {
        lap[(i, i)] += 1e-9;
    }
    let s = lap.lu().solve(&div)?;
    let sm = s.mean();
    let s: Vec<f64> = s.iter().map(|x| x - sm).collect();

    // The gradient is the weighted projection of L onto potentials, so the
    // two parts are orthogonal and their energies add up: this ratio is exact.
    let (mut grad2, mut total2) = (0.0, 0.0);
    for i in 0..n {
        for j in (i + 1)..n {
            grad2 += w[(i, j)] * (s[i] - s[j]).powi(2);
            total2 += w[(i, j)] * l[(i, j)].powi(2);
        }
    }
    let cascade = if total2 > 0.0 { (grad2 / total2).clamp(0.0, 1.0) } else { 0.0 };

    // Edges, leader first.
    let mut edges = Vec::new();
    let mut leads = vec![0usize; n];
    let mut follows = vec![0usize; n];
    let mut lags: Vec<Vec<u32>> = vec![vec![]; n];
    for &k in &kept {
        let (i, j, lij, p) = tests[k];
        let (a, b) = if lij > 0.0 { (i, j) } else { (j, i) };
        let strength = lij.abs();
        let g = s[a] - s[b];
        let share = (g / strength).clamp(0.0, 1.0);
        let lag = best_lag(&members[a].1, &members[b].1);
        leads[a] += 1;
        follows[b] += 1;
        lags[a].push(lag);
        edges.push(WindEdge { lead: members[a].0, follow: members[b].0, strength, lag_min: lag, gradient_share: share, p });
    }
    edges.sort_by(|x, y| y.strength.partial_cmp(&x.strength).unwrap());

    // Leaderless loops: oriented triangles of significant edges.
    let mut cycles = Vec::new();
    let sig = |i: usize, j: usize| l[(i, j)] != 0.0;
    for i in 0..n {
        for j in (i + 1)..n {
            if !sig(i, j) {
                continue;
            }
            for k in (j + 1)..n {
                if !sig(j, k) || !sig(i, k) {
                    continue;
                }
                let curl = l[(i, j)] + l[(j, k)] + l[(k, i)];
                // A true loop: every edge points the same way round.
                let same = [l[(i, j)], l[(j, k)], l[(k, i)]].iter().all(|x| x.signum() == curl.signum());
                if same {
                    let t = if curl > 0.0 { [i, j, k] } else { [i, k, j] };
                    cycles.push(WindCycle { tokens: t.map(|x| members[x].0), curl: curl.abs() });
                }
            }
        }
    }
    cycles.sort_by(|a, b| b.curl.partial_cmp(&a.curl).unwrap());
    cycles.truncate(8);

    // Updrafts: lead potential beyond what pool depth predicts.
    let x: Vec<f64> = members.iter().map(|(ti, _)| depth[*ti].max(1.0).log10()).collect();
    let (xm, ym) = (mean(&x), mean(&s));
    let sxx: f64 = x.iter().map(|v| (v - xm).powi(2)).sum();
    let sxy: f64 = x.iter().zip(&s).map(|(a, b)| (a - xm) * (b - ym)).sum();
    let slope = if sxx > 0.0 { sxy / sxx } else { 0.0 };
    let resid: Vec<f64> = x.iter().zip(&s).map(|(a, b)| b - (ym + slope * (a - xm))).collect();
    let rs = super::math::std(&resid).max(1e-12);

    let mut ranked: Vec<usize> = (0..n).collect();
    ranked.sort_by(|&a, &b| s[b].partial_cmp(&s[a]).unwrap());
    let mut rank = vec![0usize; n];
    for (r, &i) in ranked.iter().enumerate() {
        rank[i] = r + 1;
    }
    let tokens = (0..n)
        .map(|i| {
            let mut lg = lags[i].clone();
            lg.sort();
            WindToken {
                index: members[i].0,
                potential: s[i],
                rank: rank[i],
                leads: leads[i],
                follows: follows[i],
                median_lag_min: lg.get(lg.len() / 2).copied(),
                updraft: resid[i] / rs,
            }
        })
        .collect();

    Some(Wind {
        start,
        end: last,
        members: n,
        pairs_tested: m,
        edges,
        cycles,
        tokens,
        cascade,
        depth_slope: slope,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noise(seed: u64, n: usize) -> Vec<f64> {
        let mut s = seed;
        (0..n)
            .map(|_| {
                s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                ((s >> 11) as f64 / (1u64 << 53) as f64) - 0.5
            })
            .collect()
    }

    #[test]
    fn lead_sees_who_moves_first() {
        let a = zscore_winsor(&noise(1, 575), 5.0);
        // b echoes a two bars later, plus its own noise.
        let own = noise(2, 575);
        let b: Vec<f64> = (0..575).map(|t| if t >= 2 { a[t - 2] } else { 0.0 } + 0.5 * own[t]).collect();
        let b = zscore_winsor(&b, 5.0);
        assert!(lead(&a, &b, 0) > 0.05);
        assert!(lead(&b, &a, 0) < -0.05);
        assert_eq!(best_lag(&a, &b), 10);
        // Simultaneous co-movement alone gives no lead.
        let c: Vec<f64> = (0..575).map(|t| a[t] + 0.5 * own[t]).collect();
        let c = zscore_winsor(&c, 5.0);
        assert!(lead(&a, &c, 0).abs() < 0.03);
    }

    #[test]
    fn erfc_matches_known_values() {
        assert!((erfc(0.0) - 1.0).abs() < 1e-7);
        assert!((erfc(1.0) - 0.157_299_207).abs() < 1e-7);
        // Two-sided p at z = 4 is 6.334e-5.
        let p = erfc(4.0 / std::f64::consts::SQRT_2);
        assert!((p / 6.334e-5 - 1.0).abs() < 1e-3, "{p}");
    }
}
