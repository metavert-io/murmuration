//! Counterpoint: hidden duets.
//!
//! A correlation coefficient folds every timescale into one number, so two
//! tokens that move together on day-long swings and against each other on
//! hour-long wiggles can look like strangers. With the market mode removed,
//! each token's hourly returns are split by FFT into three tempo bands. By
//! Parseval, the band covariances add up exactly to the overall covariance,
//! so a pair's relationship can be read band by band.
//!
//! A duet is a pair that looks unrelated overall but has strong, opposite
//! relationships in two bands, carries real energy in both, and keeps those
//! signs in each week of the fortnight separately. It is descriptive: the
//! filter sees the whole window, so none of this is a live signal.

use nalgebra::DVector;
use rustfft::{num_complex::Complex, FftPlanner};
use serde::{Deserialize, Serialize};

/// Bands by period in hours: [lo, hi).
pub const BANDS: [(&str, f64, f64); 3] = [("2–6 h", 2.0, 6.0), ("6–24 h", 6.0, 24.0), ("over 24 h", 24.0, f64::INFINITY)];

const WEAK_OVERALL: f64 = 0.15;
const STRONG_BAND: f64 = 0.25;
const NULL_RUNS: usize = 20;
/// A band must carry at least this fraction of the energy white noise would
/// put in it (its share of the frequency axis), so wide and narrow bands are
/// judged fairly.
const MIN_ENERGY_VS_NOISE: f64 = 0.5;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BandStat {
    pub rho: f64,
    /// Covariance contribution (standardised units); the three sum to the total.
    pub cov: f64,
    /// Share of each token's residual variance in this band.
    pub share_a: f64,
    pub share_b: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Duet {
    pub a: usize,
    pub b: usize,
    /// Correlation of raw (market-included) returns, and of residuals.
    pub rho_raw: f64,
    pub rho_resid: f64,
    pub bands: Vec<BandStat>,
    /// The band where they move together, and the one where they oppose.
    pub together: usize,
    pub apart: usize,
    pub score: f64,
    /// Band-filtered residual returns, standardised, for the duet view:
    /// [a in together, b in together, a in apart, b in apart].
    pub traces: [Vec<f32>; 4],
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Counterpoint {
    pub pairs_tested: usize,
    /// Every qualifying pair, before the list is trimmed for display.
    pub found: usize,
    /// Average count the same filters find in time-rotated copies (chance).
    pub chance: f64,
    pub duets: Vec<Duet>,
    pub hours: usize,
}

fn band_split(x: &[f64]) -> [Vec<f64>; 3] {
    let n = x.len();
    let mut planner = FftPlanner::<f64>::new();
    let mut spec: Vec<Complex<f64>> = x.iter().map(|v| Complex::new(*v, 0.0)).collect();
    planner.plan_fft_forward(n).process(&mut spec);
    let inv = planner.plan_fft_inverse(n);
    let mut out: [Vec<f64>; 3] = Default::default();
    for (b, (_, lo, hi)) in BANDS.iter().enumerate() {
        let mut s = vec![Complex::new(0.0, 0.0); n];
        for k in 1..n {
            // Bin k and its mirror n-k share a frequency; keep both so the
            // inverse is real.
            let kk = k.min(n - k);
            let period = n as f64 / kk as f64;
            if period >= *lo && period < *hi {
                s[k] = spec[k];
            }
        }
        inv.process(&mut s);
        out[b] = s.iter().map(|c| c.re / n as f64).collect();
    }
    out
}

fn cov(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>() / a.len() as f64
}

fn corr(a: &[f64], b: &[f64]) -> f64 {
    let d = (cov(a, a) * cov(b, b)).sqrt();
    if d > 0.0 { cov(a, b) / d } else { 0.0 }
}

fn demean(x: &[f64]) -> Vec<f64> {
    let m = x.iter().sum::<f64>() / x.len() as f64;
    x.iter().map(|v| v - m).collect()
}

/// `z`: standardised hourly returns of the flock (rows), `l1`/`v1`: the
/// market mode, `index`: flock row -> Sky token index.
pub fn build(z: &[Vec<f64>], l1: f64, v1: &DVector<f64>, index: &[usize]) -> Counterpoint {
    let t = z.first().map(|r| r.len()).unwrap_or(0);
    // Market factor (unit variance) and each token's residual.
    let mut f = vec![0.0; t];
    for (j, row) in z.iter().enumerate() {
        for (k, v) in row.iter().enumerate() {
            f[k] += v1[j] * v;
        }
    }
    let fs = (cov(&f, &f)).sqrt().max(1e-12);
    let f: Vec<f64> = f.iter().map(|v| v / fs).collect();
    let _ = l1;
    let resid: Vec<Vec<f64>> = z
        .iter()
        .map(|row| {
            let beta = cov(row, &f);
            demean(&row.iter().zip(&f).map(|(x, m)| x - beta * m).collect::<Vec<_>>())
        })
        .collect();

    // White noise spreads its energy evenly across frequency bins.
    let mut bins = [0usize; 3];
    for k in 1..t {
        let kk = k.min(t - k);
        let period = t as f64 / kk as f64;
        for (b, (_, lo, hi)) in BANDS.iter().enumerate() {
            if period >= *lo && period < *hi {
                bins[b] += 1;
            }
        }
    }
    let floor: Vec<f64> = bins.iter().map(|&c| MIN_ENERGY_VS_NOISE * c as f64 / (t - 1).max(1) as f64).collect();

    let (mut duets, tested) = find(z, &resid, index, &floor);
    let found = duets.len();

    // The null: rotate every token's series by its own random offset. Each
    // keeps its spectrum (so its band energies), but the timing between
    // tokens is broken. Whatever the same filters find here is chance.
    let mut seed = 0x0c0f_fee5u64;
    let mut rand = |m: usize| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((seed >> 33) as usize) % m
    };
    let mut null_total = 0usize;
    for _ in 0..NULL_RUNS {
        let rot: Vec<Vec<f64>> = resid
            .iter()
            .map(|r| {
                let k = 24 + rand(t - 48);
                r[k..].iter().chain(&r[..k]).copied().collect()
            })
            .collect();
        null_total += find(z, &rot, index, &floor).0.len();
    }
    let chance = null_total as f64 / NULL_RUNS as f64;

    duets.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap());
    // One duet per token at most, so a single busy token can't fill the list.
    let mut used = std::collections::HashSet::new();
    duets.retain(|d| {
        if used.contains(&d.a) || used.contains(&d.b) {
            return false;
        }
        used.insert(d.a);
        used.insert(d.b);
        true
    });
    duets.truncate(10);
    Counterpoint { pairs_tested: tested, found, chance, duets, hours: t }
}

/// Every pair that passes the duet filters, for one set of residual series.
fn find(z: &[Vec<f64>], resid: &[Vec<f64>], index: &[usize], floor: &[f64]) -> (Vec<Duet>, usize) {
    let n = resid.len();
    let t = resid.first().map(|r| r.len()).unwrap_or(0);
    let full: Vec<[Vec<f64>; 3]> = resid.iter().map(|r| band_split(r)).collect();
    let half = t / 2;
    let first: Vec<[Vec<f64>; 3]> = resid.iter().map(|r| band_split(&demean(&r[..half]))).collect();
    let second: Vec<[Vec<f64>; 3]> = resid.iter().map(|r| band_split(&demean(&r[half..]))).collect();
    let var: Vec<f64> = resid.iter().map(|r| cov(r, r).max(1e-12)).collect();

    let mut duets = Vec::new();
    let mut tested = 0usize;
    for i in 0..n {
        for j in (i + 1)..n {
            tested += 1;
            let rho_resid = corr(&resid[i], &resid[j]);
            if rho_resid.abs() > WEAK_OVERALL {
                continue;
            }
            let bands: Vec<BandStat> = (0..3)
                .map(|b| BandStat {
                    rho: corr(&full[i][b], &full[j][b]),
                    cov: cov(&full[i][b], &full[j][b]),
                    share_a: cov(&full[i][b], &full[i][b]) / var[i],
                    share_b: cov(&full[j][b], &full[j][b]) / var[j],
                })
                .collect();
            // The strongest opposing pair of bands.
            let mut best: Option<(usize, usize, f64)> = None;
            for p in 0..3 {
                for q in 0..3 {
                    let (bp, bq) = (&bands[p], &bands[q]);
                    if p == q || bp.rho < STRONG_BAND || bq.rho > -STRONG_BAND {
                        continue;
                    }
                    if bp.share_a.min(bp.share_b) < floor[p] || bq.share_a.min(bq.share_b) < floor[q] {
                        continue;
                    }
                    // Same signs in each week on its own.
                    let holds = [&first, &second].iter().all(|h| {
                        corr(&h[i][p], &h[j][p]) > 0.0 && corr(&h[i][q], &h[j][q]) < 0.0
                    });
                    if !holds {
                        continue;
                    }
                    let score = bp.cov.abs().min(bq.cov.abs()) / (var[i] * var[j]).sqrt();
                    if best.map(|b| score > b.2).unwrap_or(true) {
                        best = Some((p, q, score));
                    }
                }
            }
            let Some((p, q, score)) = best else { continue };
            let std = |x: &Vec<f64>| -> Vec<f32> {
                let s = cov(x, x).sqrt().max(1e-12);
                x.iter().map(|v| (v / s) as f32).collect()
            };
            duets.push(Duet {
                a: index[i],
                b: index[j],
                rho_raw: corr(&z[i], &z[j]),
                rho_resid,
                bands,
                together: p,
                apart: q,
                score,
                traces: [std(&full[i][p]), std(&full[j][p]), std(&full[i][q]), std(&full[j][q])],
            });
        }
    }
    (duets, tested)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bands_add_up_to_the_whole() {
        let x: Vec<f64> = (0..335).map(|i| ((i * 7919) % 101) as f64 / 50.0 - 1.0).collect();
        let y: Vec<f64> = (0..335).map(|i| ((i * 104729) % 97) as f64 / 48.0 - 1.0).collect();
        let (x, y) = (demean(&x), demean(&y));
        let (bx, by) = (band_split(&x), band_split(&y));
        let total: f64 = (0..3).map(|b| cov(&bx[b], &by[b])).sum();
        assert!((total - cov(&x, &y)).abs() < 1e-9, "{total} vs {}", cov(&x, &y));
    }

    #[test]
    fn finds_a_cancelling_duet() {
        // Shared slow wave (together) and a shared fast wave with opposite sign (apart).
        let t = 335;
        let slow: Vec<f64> = (0..t).map(|k| (k as f64 * 2.0 * std::f64::consts::PI / 48.0).sin()).collect();
        let fast: Vec<f64> = (0..t).map(|k| (k as f64 * 2.0 * std::f64::consts::PI / 4.0).sin()).collect();
        let a: Vec<f64> = (0..t).map(|k| slow[k] + fast[k]).collect();
        let b: Vec<f64> = (0..t).map(|k| slow[k] - fast[k]).collect();
        let bx = band_split(&demean(&a));
        let by = band_split(&demean(&b));
        assert!(corr(&bx[2], &by[2]) > 0.9);
        assert!(corr(&bx[0], &by[0]) < -0.9);
        assert!(corr(&a, &b).abs() < 0.1);
    }
}
