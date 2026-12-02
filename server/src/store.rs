//! MongoDB persistence: the latest sky (so a restart serves at once), a
//! compact log of every run (so the flock's history accumulates), and the
//! raw series and trades behind them.

use crate::analysis::Sky;
use crate::model::Harvest;
use anyhow::Result;
use mongodb::bson::{doc, Document};
use mongodb::options::ReplaceOptions;
use mongodb::{Client, Collection, Database};

#[derive(Clone)]
pub struct Store {
    db: Database,
}

impl Store {
    pub async fn connect(uri: &str, db: &str) -> Result<Self> {
        let client = Client::with_uri_str(uri).await?;
        let db = client.database(db);
        db.run_command(doc! { "ping": 1 }).await?;
        Ok(Store { db })
    }

    fn col(&self, name: &str) -> Collection<Document> {
        self.db.collection(name)
    }

    /// The whole sky is stored as one JSON string: it is read whole and
    /// never queried by field, and this keeps f32 arrays compact.
    pub async fn save_sky(&self, sky: &Sky) -> Result<()> {
        let json = serde_json::to_string(sky)?;
        self.col("sky").replace_one(doc! { "_id": "latest" }, doc! { "_id": "latest", "generated_at": sky.generated_at, "json": json })
            .with_options(ReplaceOptions::builder().upsert(true).build())
            .await?;
        let modes: Vec<Document> = sky
            .modes
            .iter()
            .map(|m| doc! { "eigenvalue": m.eigenvalue, "explained": m.explained, "significant": m.significant, "positive": m.positive.clone(), "negative": m.negative.clone() })
            .collect();
        let insights: Vec<Document> =
            sky.insights.iter().map(|i| doc! { "kind": &i.kind, "title": &i.title, "body": &i.body }).collect();
        self.col("runs")
            .insert_one(doc! {
                "generated_at": sky.generated_at,
                "tokens": sky.tokens.len() as i64,
                "flock": sky.flock_size as i64,
                "absorption": sky.absorption,
                "mp_max": sky.mp_max,
                "modes": modes,
                "machines": sky.machines as i64,
                "wallets_seen": sky.wallets_seen as i64,
                "currents": sky.currents.len() as i64,
                "calls_spent": sky.calls_spent as i64,
                "insights": insights,
            })
            .await?;
        Ok(())
    }

    pub async fn load_sky(&self) -> Result<Option<Sky>> {
        let Some(d) = self.col("sky").find_one(doc! { "_id": "latest" }).await? else { return Ok(None) };
        let json = d.get_str("json")?;
        Ok(Some(serde_json::from_str(json)?))
    }

    pub async fn save_harvest(&self, h: &Harvest) -> Result<()> {
        let up = ReplaceOptions::builder().upsert(true).build();
        for s in &h.series {
            let d = doc! { "_id": &s.id, "t": s.t.clone(), "close": s.close.clone(), "volume": s.volume.clone(), "taken_at": h.taken_at };
            self.col("series").replace_one(doc! { "_id": &s.id }, d).with_options(up.clone()).await?;
        }
        for s in &h.fine {
            let d = doc! { "_id": &s.id, "t": s.t.clone(), "close": s.close.clone(), "volume": s.volume.clone(), "taken_at": h.taken_at };
            self.col("fine").replace_one(doc! { "_id": &s.id }, d).with_options(up.clone()).await?;
        }
        for t in &h.tokens {
            let mut d = mongodb::bson::to_document(t)?;
            d.insert("_id", &t.id);
            d.insert("seen_at", h.taken_at);
            self.col("tokens").replace_one(doc! { "_id": &t.id }, d).with_options(up.clone()).await?;
        }
        for tt in &h.trades {
            let trades: Vec<Document> = tt
                .trades
                .iter()
                .map(|x| doc! { "w": &x.wallet, "b": x.buy, "usd": x.usd, "p": x.price_usd, "t": x.t, "tx": &x.tx })
                .collect();
            self.col("trades")
                .replace_one(doc! { "_id": &tt.id }, doc! { "_id": &tt.id, "pool": &tt.pool, "taken_at": h.taken_at, "trades": trades })
                .with_options(up.clone())
                .await?;
        }
        Ok(())
    }

    /// Rebuild the last harvest from what is stored, so the analysis can be
    /// re-run without spending API calls.
    pub async fn load_harvest(&self) -> Result<Harvest> {
        use futures_util::TryStreamExt;
        let toks: Vec<Document> = self.col("tokens").find(doc! {}).sort(doc! { "seen_at": -1 }).await?.try_collect().await?;
        let newest = toks.first().and_then(|d| d.get_i64("seen_at").ok()).unwrap_or(0);
        let mut h = Harvest { taken_at: newest, ..Default::default() };
        for d in toks.into_iter().filter(|d| d.get_i64("seen_at").ok() == Some(newest)) {
            h.tokens.push(mongodb::bson::from_document(d)?);
        }
        let ids: Vec<&str> = h.tokens.iter().map(|t| t.id.as_str()).collect();
        for (col, fine) in [("series", false), ("fine", true)] {
        let series: Vec<Document> =
            self.col(col).find(doc! { "_id": { "$in": ids.clone() } }).await?.try_collect().await?;
        for d in series {
            let num = |k: &str| -> Vec<f64> {
                d.get_array(k).map(|a| a.iter().filter_map(|b| b.as_f64()).collect()).unwrap_or_default()
            };
            let s = crate::model::Series {
                id: d.get_str("_id")?.to_string(),
                t: d.get_array("t")?.iter().filter_map(|b| b.as_i64()).collect(),
                close: num("close"),
                volume: num("volume"),
            };
            if fine { h.fine.push(s) } else { h.series.push(s) }
        }
        }
        let trades: Vec<Document> = self.col("trades").find(doc! { "_id": { "$in": ids } }).await?.try_collect().await?;
        for d in trades {
            let mut tt = crate::model::TokenTrades {
                id: d.get_str("_id")?.to_string(),
                pool: d.get_str("pool").unwrap_or_default().to_string(),
                trades: vec![],
            };
            for x in d.get_array("trades")?.iter().filter_map(|b| b.as_document()) {
                tt.trades.push(crate::model::Trade {
                    wallet: x.get_str("w").unwrap_or_default().to_string(),
                    buy: x.get_bool("b").unwrap_or(false),
                    usd: x.get_f64("usd").unwrap_or(0.0),
                    price_usd: x.get_f64("p").unwrap_or(0.0),
                    t: x.get_i64("t").unwrap_or(0),
                    tx: x.get_str("tx").unwrap_or_default().to_string(),
                });
            }
            h.trades.push(tt);
        }
        let ids: std::collections::HashSet<String> = h.tokens.iter().map(|t| t.id.clone()).collect();
        h.holdings = self.load_holdings().await?.into_iter().filter(|x| ids.contains(&x.id)).collect();
        Ok(h)
    }

    pub async fn save_holdings(&self, hs: &[crate::model::Holding]) -> Result<()> {
        let up = ReplaceOptions::builder().upsert(true).build();
        for h in hs {
            let json = serde_json::to_string(h)?;
            self.col("holdings")
                .replace_one(doc! { "_id": &h.id }, doc! { "_id": &h.id, "taken_at": h.taken_at, "json": json })
                .with_options(up.clone())
                .await?;
        }
        Ok(())
    }

    pub async fn load_holdings(&self) -> Result<Vec<crate::model::Holding>> {
        use futures_util::TryStreamExt;
        let docs: Vec<Document> = self.col("holdings").find(doc! {}).await?.try_collect().await?;
        Ok(docs.iter().filter_map(|d| d.get_str("json").ok().and_then(|j| serde_json::from_str(j).ok())).collect())
    }

    pub async fn runs(&self, limit: i64) -> Result<Vec<Document>> {
        use futures_util::TryStreamExt;
        let cur = self
            .col("runs")
            .find(doc! {})
            .sort(doc! { "generated_at": -1 })
            .limit(limit)
            .projection(doc! { "_id": 0 })
            .await?;
        Ok(cur.try_collect().await?)
    }

    /// Recent trades for one token, as stored by the last harvest.
    pub async fn trades(&self, id: &str) -> Result<Option<Document>> {
        Ok(self.col("trades").find_one(doc! { "_id": id }).projection(doc! { "_id": 0 }).await?)
    }
}
