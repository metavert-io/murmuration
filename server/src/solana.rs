//! Reads a Solana wallet's token balances over JSON-RPC, so a visitor can
//! see where their own holdings fly in the flock. Read-only; no signing.

use serde_json::{json, Value};

pub enum WalletError {
    BadAddress,
    Upstream(UpstreamError),
}

/// An RPC failure, kept without the request URL (a provider's URL can
/// carry its API key).
pub struct UpstreamError(String);

impl UpstreamError {
    pub fn without_url_text(&self) -> &str {
        &self.0
    }
}

impl From<reqwest::Error> for WalletError {
    fn from(e: reqwest::Error) -> Self {
        WalletError::Upstream(UpstreamError(e.without_url().to_string()))
    }
}

type Result<T> = std::result::Result<T, WalletError>;

const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022: &str = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

pub fn looks_like_address(a: &str) -> bool {
    (32..=44).contains(&a.len())
        && a.chars().all(|c| c.is_ascii_alphanumeric() && !matches!(c, '0' | 'O' | 'I' | 'l'))
}

async fn rpc(http: &reqwest::Client, url: &str, method: &str, params: Value) -> Result<Value> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    let v: Value = http.post(url).json(&body).send().await?.json().await?;
    if let Some(e) = v.get("error") {
        return Err(WalletError::Upstream(UpstreamError(format!("solana rpc: {}", e["message"].as_str().unwrap_or("error")))));
    }
    Ok(v["result"].clone())
}

pub async fn holdings(http: &reqwest::Client, url: &str, owner: &str) -> Result<Value> {
    if !looks_like_address(owner) {
        return Err(WalletError::BadAddress);
    }
    let lamports = rpc(http, url, "getBalance", json!([owner]))
        .await?
        .get("value")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let mut tokens = Vec::new();
    for program in [TOKEN_PROGRAM, TOKEN_2022] {
        let r = rpc(
            http,
            url,
            "getTokenAccountsByOwner",
            json!([owner, { "programId": program }, { "encoding": "jsonParsed" }]),
        )
        .await?;
        for acc in r["value"].as_array().cloned().unwrap_or_default() {
            let info = &acc["account"]["data"]["parsed"]["info"];
            let amount = info["tokenAmount"]["uiAmount"].as_f64().unwrap_or(0.0);
            if amount > 0.0 {
                if let Some(mint) = info["mint"].as_str() {
                    tokens.push(json!({ "mint": mint, "amount": amount }));
                }
            }
        }
    }
    Ok(json!({ "owner": owner, "sol": lamports as f64 / 1e9, "tokens": tokens }))
}
