//! A small per-visitor rate limiter for the endpoints that reach outside
//! services (Solana RPC, CoinGecko), so one visitor can't spend them for all.

use axum::http::HeaderMap;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub struct Limiter {
    per_window: u32,
    window: Duration,
    seen: Mutex<(HashMap<String, (Instant, u32)>, Instant)>,
}

impl Limiter {
    pub fn new(per_window: u32, window: Duration) -> Self {
        Limiter { per_window, window, seen: Mutex::new((HashMap::new(), Instant::now())) }
    }

    /// True when this visitor may go ahead.
    pub fn allow(&self, who: &str) -> bool {
        let now = Instant::now();
        let mut guard = self.seen.lock().unwrap();
        let (seen, pruned) = &mut *guard;
        // Prune expired visitors at most once a second, and refuse new ones
        // outright if the table is still huge (a flood of addresses).
        if seen.len() > 50_000 && now.duration_since(*pruned) > Duration::from_secs(1) {
            seen.retain(|_, (t, _)| now.duration_since(*t) < self.window);
            *pruned = now;
        }
        if seen.len() > 200_000 && !seen.contains_key(who) {
            return false;
        }
        let e = seen.entry(who.to_string()).or_insert((now, 0));
        if now.duration_since(e.0) >= self.window {
            *e = (now, 0);
        }
        e.1 += 1;
        e.1 <= self.per_window
    }
}

/// The visitor's address. On Fly.io (FLY_APP_NAME is set) the edge proxy
/// sets Fly-Client-IP and overwrites any value a client sends; anywhere else
/// that header is client-controlled, so only the socket address counts.
pub fn visitor(headers: &HeaderMap, addr: &SocketAddr) -> String {
    static ON_FLY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let on_fly = *ON_FLY.get_or_init(|| std::env::var_os("FLY_APP_NAME").is_some());
    let ip: Option<std::net::IpAddr> = if on_fly {
        headers.get("fly-client-ip").and_then(|v| v.to_str().ok()).and_then(|s| s.trim().parse().ok())
    } else {
        None
    };
    key(ip.unwrap_or(addr.ip()))
}

/// One key per visitor: an IPv4 address, or an IPv6 /64 (one household or
/// host can hold a whole /64, so finer keys would let it dodge the limit).
fn key(ip: std::net::IpAddr) -> String {
    match ip {
        std::net::IpAddr::V4(v4) => v4.to_string(),
        std::net::IpAddr::V6(v6) => {
            let s = v6.segments();
            format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_up_to_the_limit_then_refuses() {
        let l = Limiter::new(3, Duration::from_secs(60));
        assert!(l.allow("a") && l.allow("a") && l.allow("a"));
        assert!(!l.allow("a"));
        assert!(l.allow("b"));
    }

    #[test]
    fn ipv6_visitors_are_keyed_by_their_64() {
        let a: std::net::IpAddr = "2001:db8:1:2:aaaa::1".parse().unwrap();
        let b: std::net::IpAddr = "2001:db8:1:2:bbbb::9".parse().unwrap();
        assert_eq!(key(a), key(b));
    }
}
