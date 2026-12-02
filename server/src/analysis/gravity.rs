//! Gravity wells: who holds the flock.
//!
//! Each token's supply is split among its holders. When a handful of wallets
//! hold most of it, the token sits in a deep well: a few hands can move it.
//! When it is widely held, its well is shallow. Holder counts over 30 days
//! show whether a token is gathering holders or shedding them. And a few
//! wallets rank among the top 50 by realized profit on several tokens at
//! once: the "apex" wallets, quietly linking distant corners of the flock.
//!
//! Top-holder shares are as reported on-chain, so they include pools,
//! exchanges and lockers; they describe where tokens sit, not who owns them.

use crate::model::Holding;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Well {
    pub index: usize,
    pub holders: Option<u64>,
    /// Share of supply (0..1) held by the top 10 and the top 40.
    pub top10: Option<f64>,
    pub top40: Option<f64>,
    pub dev_pct: Option<f64>,
    /// Change in holder count over 7 and 30 days (fraction).
    pub change7: Option<f64>,
    pub change30: Option<f64>,
    pub gt_score: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Apex {
    pub wallet: String,
    pub tokens: Vec<usize>,
    pub realized_usd: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WinnerLink {
    pub a: usize,
    pub b: usize,
    pub shared: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Gravity {
    pub wells: Vec<Well>,
    pub apex: Vec<Apex>,
    pub links: Vec<WinnerLink>,
    pub median_top10: Option<f64>,
    /// Spearman correlation between top-10 share and market-following |beta|,
    /// with a permutation p-value.
    pub conc_beta_rho: Option<f64>,
    pub conc_beta_p: Option<f64>,
    pub conc_beta_n: usize,
}

fn change_over(h: &[(i64, u64)], secs: i64) -> Option<f64> {
    let &(t_last, n_last) = h.last()?;
    let (_, n0) = h.iter().rev().find(|(t, _)| t_last - t >= secs)?;
    if *n0 == 0 {
        return None;
    }
    Some(n_last as f64 / *n0 as f64 - 1.0)
}

fn ranks(x: &[f64]) -> Vec<f64> {
    let mut idx: Vec<usize> = (0..x.len()).collect();
    idx.sort_by(|&a, &b| x[a].partial_cmp(&x[b]).unwrap());
    let mut r = vec![0.0; x.len()];
    let mut i = 0;
    while i < idx.len() {
        let mut j = i;
        while j + 1 < idx.len() && x[idx[j + 1]] == x[idx[i]] {
            j += 1;
        }
        let avg = (i + j) as f64 / 2.0;
        for k in i..=j {
            r[idx[k]] = avg;
        }
        i = j + 1;
    }
    r
}

fn pearson(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len() as f64;
    let (ma, mb) = (a.iter().sum::<f64>() / n, b.iter().sum::<f64>() / n);
    let (mut sab, mut saa, mut sbb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        sab += (x - ma) * (y - mb);
        saa += (x - ma).powi(2);
        sbb += (y - mb).powi(2);
    }
    if saa > 0.0 && sbb > 0.0 { sab / (saa * sbb).sqrt() } else { 0.0 }
}

/// `index`: token id -> Sky index; `beta`: market-following per Sky index.
pub fn build(holdings: &[Holding], index: &HashMap<&str, usize>, beta: &[Option<f64>]) -> Option<Gravity> {
    if holdings.is_empty() {
        return None;
    }
    let mut wells = Vec::new();
    let mut winners: HashMap<&str, Vec<(usize, f64)>> = HashMap::new();
    for h in holdings {
        let Some(&i) = index.get(h.id.as_str()) else { continue };
        // Wrapped-SOL accounts open and close with every swap; their holder
        // counts and concentration mean nothing about ownership.
        if h.id == crate::ingest::WSOL {
            continue;
        }
        let top40 = match (h.top10, h.top11_20, h.top21_40) {
            (Some(a), Some(b), Some(c)) => Some((a + b + c) / 100.0),
            _ => None,
        };
        wells.push(Well {
            index: i,
            holders: h.holders,
            top10: h.top10.map(|x| (x / 100.0).clamp(0.0, 1.0)),
            top40: top40.map(|x| x.clamp(0.0, 1.0)),
            dev_pct: h.dev_pct,
            change7: change_over(&h.holder_history, 7 * 86_400 - 3600),
            change30: change_over(&h.holder_history, 28 * 86_400),
            gt_score: h.gt_score,
        });
        for (w, p) in &h.winners {
            winners.entry(w.as_str()).or_default().push((i, *p));
        }
    }
    let n_tok = wells.len().max(1);

    // A wallet among the top winners on a large share of the flock is
    // infrastructure (a router or market maker), not a trader with a story.
    let machine_cut = ((n_tok as f64 * 0.10).ceil() as usize).max(6);
    let mut apex: Vec<Apex> = winners
        .iter()
        .filter(|(_, v)| v.len() >= 3 && v.len() < machine_cut)
        .map(|(w, v)| {
            let mut t: Vec<usize> = v.iter().map(|x| x.0).collect();
            t.sort();
            t.dedup();
            Apex { wallet: w.to_string(), tokens: t, realized_usd: v.iter().map(|x| x.1).sum() }
        })
        .collect();
    apex.sort_by(|a, b| b.tokens.len().cmp(&a.tokens.len()).then(b.realized_usd.partial_cmp(&a.realized_usd).unwrap()));

    let mut pair: HashMap<(usize, usize), usize> = HashMap::new();
    for (_, v) in winners.iter().filter(|(_, v)| v.len() >= 2 && v.len() < machine_cut) {
        let mut t: Vec<usize> = v.iter().map(|x| x.0).collect();
        t.sort();
        t.dedup();
        for x in 0..t.len() {
            for y in (x + 1)..t.len() {
                *pair.entry((t[x], t[y])).or_default() += 1;
            }
        }
    }
    let mut links: Vec<WinnerLink> = pair.into_iter().map(|((a, b), shared)| WinnerLink { a, b, shared }).collect();
    links.sort_by(|a, b| b.shared.cmp(&a.shared));
    let mut per: HashMap<usize, usize> = HashMap::new();
    links.retain(|l| {
        let (ca, cb) = (*per.get(&l.a).unwrap_or(&0), *per.get(&l.b).unwrap_or(&0));
        if ca >= 4 || cb >= 4 {
            return false;
        }
        *per.entry(l.a).or_default() += 1;
        *per.entry(l.b).or_default() += 1;
        true
    });
    links.truncate(80);
    apex.truncate(20);

    let mut t10: Vec<f64> = wells.iter().filter_map(|w| w.top10).collect();
    t10.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median_top10 = t10.get(t10.len() / 2).copied();

    // Does concentration go with following the market? A permutation test
    // on Spearman's rank correlation.
    let pairs: Vec<(f64, f64)> =
        wells.iter().filter_map(|w| Some((w.top10?, beta.get(w.index).copied().flatten()?.abs()))).collect();
    let (mut rho, mut p) = (None, None);
    if pairs.len() >= 20 {
        let ra = ranks(&pairs.iter().map(|x| x.0).collect::<Vec<_>>());
        let rb = ranks(&pairs.iter().map(|x| x.1).collect::<Vec<_>>());
        let r = pearson(&ra, &rb);
        let mut perm = rb.clone();
        let mut seed = 0x9e37_79b9u64;
        let mut beat = 0usize;
        const N: usize = 2000;
        for _ in 0..N {
            for i in (1..perm.len()).rev() {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let j = ((seed >> 33) as usize) % (i + 1);
                perm.swap(i, j);
            }
            if pearson(&ra, &perm).abs() >= r.abs() {
                beat += 1;
            }
        }
        rho = Some(r);
        p = Some((beat as f64 + 1.0) / (N as f64 + 1.0));
    }

    Some(Gravity { wells, apex, links, median_top10, conc_beta_rho: rho, conc_beta_p: p, conc_beta_n: pairs.len() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holder_change_reads_the_right_span() {
        let day = 86_400;
        let h: Vec<(i64, u64)> = (0..31).map(|d| (d * day, 1000 + d as u64 * 10)).collect();
        let c7 = change_over(&h, 7 * day - 3600).unwrap();
        assert!((c7 - (1300.0 / 1230.0 - 1.0)).abs() < 1e-9, "{c7}");
    }

    #[test]
    fn spearman_ranks_handle_ties() {
        assert_eq!(ranks(&[3.0, 1.0, 3.0, 2.0]), vec![2.5, 0.0, 2.5, 1.0]);
    }
}
