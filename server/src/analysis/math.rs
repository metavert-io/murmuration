//! Numerical primitives. Everything here is plain, deterministic and tested.

use nalgebra::{DMatrix, DVector, SymmetricEigen};
use rustfft::{num_complex::Complex, FftPlanner};

pub fn mean(x: &[f64]) -> f64 {
    if x.is_empty() {
        return 0.0;
    }
    x.iter().sum::<f64>() / x.len() as f64
}

pub fn std(x: &[f64]) -> f64 {
    if x.len() < 2 {
        return 0.0;
    }
    let m = mean(x);
    (x.iter().map(|v| (v - m).powi(2)).sum::<f64>() / (x.len() - 1) as f64).sqrt()
}

/// Standardise and clip at ±k sigma, so one rug-pull candle can't own a correlation.
pub fn zscore_winsor(x: &[f64], k: f64) -> Vec<f64> {
    let m = mean(x);
    let s = std(x);
    if s <= 1e-12 {
        return vec![0.0; x.len()];
    }
    let z: Vec<f64> = x.iter().map(|v| ((v - m) / s).clamp(-k, k)).collect();
    // Re-standardise after clipping.
    let m2 = mean(&z);
    let s2 = std(&z).max(1e-12);
    z.iter().map(|v| (v - m2) / s2).collect()
}

/// Correlation matrix of already-standardised rows (each row length T).
pub fn correlation(z: &[Vec<f64>]) -> DMatrix<f64> {
    let n = z.len();
    let t = z.first().map(|r| r.len()).unwrap_or(0);
    let mut c = DMatrix::<f64>::identity(n, n);
    if t < 2 {
        return c;
    }
    for i in 0..n {
        for j in (i + 1)..n {
            let r: f64 = z[i].iter().zip(&z[j]).map(|(a, b)| a * b).sum::<f64>() / (t - 1) as f64;
            let r = r.clamp(-1.0, 1.0);
            c[(i, j)] = r;
            c[(j, i)] = r;
        }
    }
    c
}

/// Eigen-decomposition, sorted by eigenvalue descending.
pub fn eigen_desc(c: &DMatrix<f64>) -> (Vec<f64>, Vec<DVector<f64>>) {
    let e = SymmetricEigen::new(c.clone());
    let mut idx: Vec<usize> = (0..e.eigenvalues.len()).collect();
    idx.sort_by(|&a, &b| e.eigenvalues[b].partial_cmp(&e.eigenvalues[a]).unwrap_or(std::cmp::Ordering::Equal));
    let vals = idx.iter().map(|&i| e.eigenvalues[i]).collect();
    let vecs = idx.iter().map(|&i| e.eigenvectors.column(i).into_owned()).collect();
    (vals, vecs)
}

/// Marchenko-Pastur bounds for an N x N correlation matrix from T samples
/// of pure noise. Eigenvalues above `max` carry real structure.
pub fn marchenko_pastur(n: usize, t: usize) -> (f64, f64, f64) {
    let q = t as f64 / n.max(1) as f64;
    let r = (1.0 / q).sqrt();
    (q, (1.0 - r).powi(2), (1.0 + r).powi(2))
}

/// Classical (Torgerson) multidimensional scaling to `dims` coordinates.
pub fn classical_mds(d: &DMatrix<f64>, dims: usize) -> Vec<[f64; 3]> {
    let n = d.nrows();
    if n == 0 {
        return vec![];
    }
    let d2 = d.map(|x| x * x);
    let j = DMatrix::<f64>::identity(n, n) - DMatrix::<f64>::from_element(n, n, 1.0 / n as f64);
    let b = -0.5 * &j * d2 * &j;
    let (vals, vecs) = eigen_desc(&b);
    let mut out = vec![[0.0; 3]; n];
    for k in 0..dims.min(3).min(n) {
        let s = vals[k].max(0.0).sqrt();
        for i in 0..n {
            out[i][k] = vecs[k][i] * s;
        }
    }
    out
}

/// Orthogonal Procrustes: the rotation (or reflection) that best maps
/// `from` onto `to`. Neither set is translated: the origin means something.
pub fn procrustes(from: &[[f64; 3]], to: &[[f64; 3]]) -> nalgebra::Matrix3<f64> {
    let mut m = nalgebra::Matrix3::<f64>::zeros();
    for (a, b) in from.iter().zip(to) {
        for r in 0..3 {
            for c in 0..3 {
                m[(r, c)] += a[r] * b[c];
            }
        }
    }
    let svd = m.svd(true, true);
    match (svd.u, svd.v_t) {
        (Some(u), Some(vt)) => u * vt,
        _ => nalgebra::Matrix3::identity(),
    }
}

pub fn apply(r: &nalgebra::Matrix3<f64>, p: [f64; 3]) -> [f64; 3] {
    // Row vector p times R.
    [
        p[0] * r[(0, 0)] + p[1] * r[(1, 0)] + p[2] * r[(2, 0)],
        p[0] * r[(0, 1)] + p[1] * r[(1, 1)] + p[2] * r[(2, 1)],
        p[0] * r[(0, 2)] + p[1] * r[(1, 2)] + p[2] * r[(2, 2)],
    ]
}

/// Minimum spanning tree (Kruskal) over a distance matrix. Returns (i, j).
pub fn mst(d: &DMatrix<f64>) -> Vec<(usize, usize)> {
    let n = d.nrows();
    let mut edges = Vec::with_capacity(n * n / 2);
    for i in 0..n {
        for j in (i + 1)..n {
            edges.push((d[(i, j)], i, j));
        }
    }
    edges.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(p: &mut Vec<usize>, x: usize) -> usize {
        let mut r = x;
        while p[r] != r {
            r = p[r];
        }
        let mut c = x;
        while p[c] != r {
            let nx = p[c];
            p[c] = r;
            c = nx;
        }
        r
    }
    let mut out = Vec::with_capacity(n.saturating_sub(1));
    for (_, i, j) in edges {
        let (a, b) = (find(&mut parent, i), find(&mut parent, j));
        if a != b {
            parent[a] = b;
            out.push((i, j));
            if out.len() + 1 == n {
                break;
            }
        }
    }
    out
}

/// Centred moving average with a window of `w` (edges use what exists).
pub fn moving_average(x: &[f64], w: usize) -> Vec<f64> {
    let n = x.len();
    let h = w / 2;
    let mut pre = vec![0.0; n + 1];
    for i in 0..n {
        pre[i + 1] = pre[i] + x[i];
    }
    (0..n)
        .map(|i| {
            let a = i.saturating_sub(h);
            let b = (i + h + 1).min(n);
            (pre[b] - pre[a]) / (b - a) as f64
        })
        .collect()
}

/// Band-pass a log-price series: slow swell minus fast noise.
pub fn swell(logp: &[f64], fast: usize, slow: usize) -> Vec<f64> {
    let a = moving_average(logp, fast);
    let b = moving_average(logp, slow);
    a.iter().zip(&b).map(|(x, y)| x - y).collect()
}

/// Instantaneous phase from the analytic signal (FFT Hilbert transform).
pub fn hilbert_phase(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n < 4 {
        return vec![0.0; n];
    }
    let m = mean(x);
    let mut buf: Vec<Complex<f64>> = x.iter().map(|v| Complex::new(v - m, 0.0)).collect();
    let mut planner = FftPlanner::<f64>::new();
    planner.plan_fft_forward(n).process(&mut buf);
    for (k, c) in buf.iter_mut().enumerate() {
        let h = if k == 0 || (n % 2 == 0 && k == n / 2) {
            1.0
        } else if k < (n + 1) / 2 {
            2.0
        } else {
            0.0
        };
        *c *= h;
    }
    planner.plan_fft_inverse(n).process(&mut buf);
    buf.iter().map(|c| c.im.atan2(c.re)).collect()
}

/// Kuramoto order parameter of a set of phases: 0 = scattered, 1 = one beat.
pub fn order_parameter(phases: &[f64]) -> f64 {
    if phases.is_empty() {
        return 0.0;
    }
    let (s, c) = phases.iter().fold((0.0, 0.0), |(s, c), p| (s + p.sin(), c + p.cos()));
    ((s * s + c * c).sqrt()) / phases.len() as f64
}

/// Hurst exponent by detrended fluctuation analysis of a return series.
/// ~0.5 random walk, >0.5 persistent (it remembers), <0.5 anti-persistent.
pub fn dfa_hurst(r: &[f64]) -> Option<f64> {
    let n = r.len();
    if n < 64 {
        return None;
    }
    let m = mean(r);
    let mut y = Vec::with_capacity(n);
    let mut acc = 0.0;
    for v in r {
        acc += v - m;
        y.push(acc);
    }
    let mut pts = Vec::new();
    for &s in &[4usize, 6, 8, 12, 16, 24, 32, 48, 64] {
        if s * 4 > n {
            break;
        }
        let segs = n / s;
        let mut f2 = 0.0;
        for k in 0..segs {
            let seg = &y[k * s..(k + 1) * s];
            // Linear fit over the segment.
            let xm = (s as f64 - 1.0) / 2.0;
            let ym = mean(seg);
            let (mut sxy, mut sxx) = (0.0, 0.0);
            for (i, v) in seg.iter().enumerate() {
                let dx = i as f64 - xm;
                sxy += dx * (v - ym);
                sxx += dx * dx;
            }
            let b = if sxx > 0.0 { sxy / sxx } else { 0.0 };
            let res: f64 = seg.iter().enumerate().map(|(i, v)| (v - (ym + b * (i as f64 - xm))).powi(2)).sum();
            f2 += res / s as f64;
        }
        let f = (f2 / segs as f64).sqrt();
        if f > 0.0 {
            pts.push(((s as f64).ln(), f.ln()));
        }
    }
    if pts.len() < 3 {
        return None;
    }
    let xm = pts.iter().map(|p| p.0).sum::<f64>() / pts.len() as f64;
    let ym = pts.iter().map(|p| p.1).sum::<f64>() / pts.len() as f64;
    let sxy: f64 = pts.iter().map(|p| (p.0 - xm) * (p.1 - ym)).sum();
    let sxx: f64 = pts.iter().map(|p| (p.0 - xm).powi(2)).sum();
    Some((sxy / sxx).clamp(0.0, 1.5))
}

/// Normalised permutation entropy (Bandt-Pompe), order 4.
/// 1.0 = indistinguishable from noise, lower = more hidden order.
pub fn permutation_entropy(x: &[f64]) -> Option<f64> {
    const D: usize = 4;
    if x.len() < D + 20 {
        return None;
    }
    let mut counts = std::collections::HashMap::<[u8; D], usize>::new();
    let mut total = 0usize;
    for w in x.windows(D) {
        let mut idx = [0u8, 1, 2, 3];
        idx.sort_by(|&a, &b| w[a as usize].partial_cmp(&w[b as usize]).unwrap_or(std::cmp::Ordering::Equal));
        *counts.entry(idx).or_default() += 1;
        total += 1;
    }
    let h: f64 = counts
        .values()
        .map(|&c| {
            let p = c as f64 / total as f64;
            -p * p.ln()
        })
        .sum();
    Some(h / (24f64).ln())
}

/// Delay for a Takens embedding: the first local minimum of the average
/// mutual information between x(t) and x(t+tau).
pub fn ami_delay(x: &[f64], max_tau: usize) -> usize {
    let n = x.len();
    if n < 40 {
        return 1;
    }
    let lo = x.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = x.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    if !(hi > lo) {
        return 1;
    }
    const B: usize = 16;
    let bin = |v: f64| (((v - lo) / (hi - lo) * B as f64) as usize).min(B - 1);
    let bins: Vec<usize> = x.iter().map(|&v| bin(v)).collect();
    let top = max_tau.min(n / 4);
    let mut curve = Vec::with_capacity(top);
    for tau in 1..=top {
        let m = n - tau;
        let mut joint = vec![0f64; B * B];
        let mut pa = vec![0f64; B];
        let mut pb = vec![0f64; B];
        for i in 0..m {
            let (a, b) = (bins[i], bins[i + tau]);
            joint[a * B + b] += 1.0;
            pa[a] += 1.0;
            pb[b] += 1.0;
        }
        let mut mi = 0.0;
        for a in 0..B {
            for b in 0..B {
                let j = joint[a * B + b];
                if j > 0.0 {
                    mi += (j / m as f64) * ((j * m as f64) / (pa[a] * pb[b])).ln();
                }
            }
        }
        curve.push(mi);
    }
    if curve.len() < 3 {
        return 1;
    }
    // Binning makes the curve ripple; smooth it before looking for the
    // first true minimum.
    let sm: Vec<f64> = (0..curve.len())
        .map(|i| {
            let a = i.saturating_sub(1);
            let b = (i + 2).min(curve.len());
            curve[a..b].iter().sum::<f64>() / (b - a) as f64
        })
        .collect();
    for i in 1..sm.len() - 1 {
        if sm[i] < sm[i - 1] && sm[i] <= sm[i + 1] {
            return i + 1;
        }
    }
    // No minimum: the first delay where information falls below 1/e.
    let cut = curve[0] / std::f64::consts::E;
    curve.iter().position(|&m| m < cut).map(|i| i + 1).unwrap_or(top.max(1) / 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mp_bounds() {
        let (q, lo, hi) = marchenko_pastur(100, 400);
        assert!((q - 4.0).abs() < 1e-9);
        assert!((lo - 0.25).abs() < 1e-9);
        assert!((hi - 2.25).abs() < 1e-9);
    }

    #[test]
    fn hilbert_of_cosine_advances() {
        let x: Vec<f64> = (0..256).map(|i| (i as f64 * 2.0 * std::f64::consts::PI / 32.0).cos()).collect();
        let ph = hilbert_phase(&x);
        // Phase of cos(wt) is wt (mod 2pi): check at a quarter period.
        let d = (ph[72] - ph[64]).rem_euclid(2.0 * std::f64::consts::PI);
        assert!((d - std::f64::consts::FRAC_PI_2).abs() < 0.05, "{d}");
    }

    #[test]
    fn order_parameter_extremes() {
        assert!((order_parameter(&[0.3; 10]) - 1.0).abs() < 1e-9);
        let spread: Vec<f64> = (0..12).map(|i| i as f64 * std::f64::consts::PI / 6.0).collect();
        assert!(order_parameter(&spread) < 1e-9);
    }

    #[test]
    fn mst_has_n_minus_one_edges() {
        let d = DMatrix::from_fn(5, 5, |i, j| (i as f64 - j as f64).abs());
        let e = mst(&d);
        assert_eq!(e.len(), 4);
    }

    #[test]
    fn mds_recovers_line() {
        let pts: [f64; 4] = [0.0, 1.0, 3.0, 6.0];
        let d = DMatrix::from_fn(4, 4, |i, j| (pts[i] - pts[j]).abs());
        let x = classical_mds(&d, 3);
        let span = (x[3][0] - x[0][0]).abs();
        assert!((span - 6.0).abs() < 1e-6, "{span}");
    }

    #[test]
    fn procrustes_undoes_rotation() {
        let a: [[f64; 3]; 4] = [[1.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 3.0], [1.0, 1.0, 1.0]];
        let rot = nalgebra::Rotation3::from_euler_angles(0.4, -0.2, 1.1).into_inner();
        let b: Vec<[f64; 3]> = a.iter().map(|p| apply(&rot, *p)).collect();
        let r = procrustes(&b, &a);
        for (p, q) in b.iter().zip(&a) {
            let back = apply(&r, *p);
            for k in 0..3 {
                assert!((back[k] - q[k]).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn hurst_of_white_noise_is_near_half() {
        // Deterministic pseudo-random noise.
        let mut s = 12345u64;
        let r: Vec<f64> = (0..2048)
            .map(|_| {
                s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                ((s >> 11) as f64 / (1u64 << 53) as f64) - 0.5
            })
            .collect();
        let h = dfa_hurst(&r).unwrap();
        assert!((h - 0.5).abs() < 0.1, "{h}");
        let pe = permutation_entropy(&r).unwrap();
        assert!(pe > 0.97, "{pe}");
    }

    #[test]
    fn ami_delay_of_sine_is_near_quarter_period() {
        let x: Vec<f64> = (0..2000).map(|i| (i as f64 * 2.0 * std::f64::consts::PI / 40.0).sin()).collect();
        let tau = ami_delay(&x, 30);
        assert!((7..=13).contains(&tau), "{tau}");
    }
}
