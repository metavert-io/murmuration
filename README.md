# Murmuration

**Solana's long tail, flying as one flock.** Live at **[murmuration.metavert.io](https://murmuration.metavert.io)**.

https://github.com/user-attachments/assets/414ce406-fa10-4b89-9151-8d2ca26c2607

Murmuration turns Solana’s long tail, its busiest, newest and longest-lived tokens, into a living 3D murmuration. It is an app built on **matrioshka-brain**, a system that watches Solana's markets and serves what it perceives through a data API: Murmuration gathers nothing itself and keeps no database, and every price, trade, wallet and holder it shows comes from the brain. Where each token flies is computed from how its price moves with every other token's. The threads between tokens come from correlation and from the wallets that trade them. Live trades arrive as sparks. Underneath is real mathematics: random matrix theory, spectral embedding, phase synchronisation, delay embeddings. Each of these answers a plain question about the market:

- **How much of the long tail is really one bet?** The first eigenmode of the correlation matrix (the "market mode") explains about a third of all hourly movement. Tokens that follow it fly at the core; loners fly at the rim.
- **Which tokens move together for reasons no category label names?** Eigenmodes that rise above the Marchenko–Pastur noise ceiling are real "tides". In the first run, tokenized stocks (TSLA, SPY, SpaceX tokens) formed their own tide, moving against a group of BTC wrappers and memecoins.
- **When did the whole flock turn at once?** Each token's price swell has a phase. The Kuramoto order parameter of those phases, hour by hour, shows when the flock beat in step.
- **Who turns first?** Correlation is symmetric; lead-lag is not. Over the last 48 hours of five-minute trading, some tokens' moves show up in others 5 to 30 minutes later. A Hodge decomposition splits that into one ranking from first movers to echoes, plus the loops that circulate. In the first run, a $2M pool (CTM) moved ahead of 22 tokens, 5 standard deviations earlier than its depth predicts.
- **Who holds the weight?** Some tokens sit in deep gravity wells: a handful of addresses hold most of the supply. Holder counts show which tokens are gathering holders and which are shedding them, and "apex" wallets that rank among the top earners on several tokens at once thread silver lines across the sky. This fortnight, tightly held tokens followed the market slightly more than widely held ones (Spearman ρ 0.22, permutation p ≈ 0.04).
- **Who ties tokens together?** Wallets that trade two tokens draw a current between them. The most interesting currents join tokens whose prices *don't* agree: the connection is people, not price.

![The flock at the present hour](docs/screenshots/sky.jpg)

## What you can do

- **Read the sky's own ticker.** With *Skywriting* on, the token that moved most in the last hour sends its starlings out to spell its name and its move across the dusk, then they fray back home; very large live trades write themselves too. In the replay, it writes what was moving at that hour.
- **Watch it live.** Trades from the brain's shared stream fly off their token as sparks: warm ones rise on buys, cool ones fall on sells. Each light pulses on its token's phase, so tokens in step blink together.
- **Replay two weeks.** The timeline is the flock's synchrony over 14 days. Press *Replay* and the flock re-forms every six hours from a rolling 72-hour window. Frames are Procrustes-aligned so the motion stays continuous. Tokens launched in the window appear the hour their pool first traded.
- **Fly to a token.** Click a light. The camera flies to it and draws its **attractor**: a Takens delay embedding of its own five-minute price swell, where rhythm draws loops and noise draws a tangle. The panel shows how much it follows the market, its tide, its memory (Hurst exponent by detrended fluctuation analysis) and its order (permutation entropy). **→** follows its strongest tie to the next token and **←** walks back, so you can travel the market token by token.
- **See who turns first.** *Who turns first* tilts the sky: first movers rise, echoes sink, and streams run from each leader to its followers (gold where the lead fits the overall cascade, aqua where it circulates). Choose a token with it on and its followers light up in the order they echoed it, one hop and then two, timed by the measured lags.
- **Feel the gravity.** *Gravity wells* pulls each token's starlings inward by how tightly it is held, and rings it with a halo: gold when its holder count is growing, ember when it is shrinking.
- **Hear the counterpoint.** *Counterpoint* winds gold and aqua strands between pairs of tokens that move together at one tempo and against each other at another. A tempo dial shows each voice, *Listen* plays them, and the panel states plainly whether this fortnight's duets beat chance (so far they don't).
- **Ask what anything means.** Every layer and section has an ⓘ: a short poem for what you're seeing, what it reveals about the market, how it's found, the mathematics underneath, and a short animation that shows the idea moving. The [project page](web/public/about.html) tells the same story for visitors.
- **See what the brain sees.** Each token's panel shows how closely the brain is watching its pool (hot pools are read live from their vaults on Solana; warm ones are swept on a schedule) and the brain's own readings: what a $1,000 swap would cost, buy pressure, trades a minute, new traders. In the replay these are the readings as the brain knew them at that hour, never anything it learned later. Its latest trades each link to the exact provider response the brain recorded, so any number can be checked.
- **Read the liner notes.** The Notes panel lists the current findings. Every number is computed from the live data, and clicking a finding lights up its tokens or moves the replay to its hour.
- **Bring your wallet.** Connect Phantom or Solflare, or paste any address. Your tokens light up in the flock, and you see your holdings' value-weighted correlation with the market mode: how much of your wallet is one bet. Tokens you hold outside the sky can be looked up and handed to the brain to watch; they join the flock once it has a day of their history. Read-only; nothing is signed.
- **Listen.** *Sound* turns each live trade into a plucked note (the tide picks the pitch, buys sound an octave up) over a drone that opens as synchrony rises.
- **Keep a moment.** *Save postcard* downloads the current view as a captioned PNG. Links share a token (`#t=<mint>`) or an hour (`?h=<hour>`).

![Flying to a token: BOME's attractor and character](docs/screenshots/dive.jpg)

## Where the data comes from

Murmuration is a client of matrioshka-brain's data API (`/api/v1`). The brain gathers from CoinGecko's on-chain API (GeckoTerminal) and from Solana itself, records every raw response as evidence, and serves the result to any number of apps, so one set of provider calls feeds them all.

| Brain route | Used for |
|---|---|
| `GET /universe` | Who is in the flock: the brain's hot and warm pools (top volume, trending, established, new and pinned), with token metadata, 24 h statistics and attention tiers |
| `GET /bars?pools=…&tf=1h` | 14 days of hourly prices: correlation, eigenmodes, layout, phases, Hurst, entropy |
| `GET /bars?pools=…&tf=5m` | 48 hours of five-minute prices: who turns first, and the attractor you see when you fly to a token |
| `GET /trades?pools=…` | The latest 300 trades per pool, with signer wallets: currents and wallet bridges |
| `GET /holders?pools=…` | Holder counts, top holders, 30 days of holder history and the most profitable traders: gravity wells and apex wallets |
| `GET /pools/{pool}/features?at=` | The brain's point-in-time readings for a token, as of now or as of the replay's hour |
| `GET /api/evidence/{hash}` | The exact provider response behind a trade |
| `GET /resolve?mint=` and `POST /interest` | Finding a pool for a token in a visitor's wallet, and asking the brain to watch it |
| `GET /stream` (WebSocket) | Live trades for the busiest pools, relayed to browsers |

A harvest takes about a dozen requests to the brain and rebuilds the sky every 15 minutes. Murmuration holds a client token for the brain (never sent to the browser) and spends no provider credits of its own. The data underneath is CoinGecko's and is attributed wherever it is shown: "On-chain data provided by GeckoTerminal" and "Powered by CoinGecko API".

## How Solana is used

- **Solana on-chain data is the subject.** Every token, pool, candle, trade and wallet comes from Solana DEXes (Raydium, Orca, Meteora, PumpSwap and others), as perceived by the brain through CoinGecko's on-chain API and Solana RPC.
- **Wallets are first-class.** Currents are built from Solana signer addresses in recent trades. Wallets active across most of the flock are counted as machines (routers, bots, market makers) and left out. Every wallet and token links to Solscan.
- **Connect your own wallet.** Phantom or Solflare (or a pasted address) is read over Solana JSON-RPC (`getBalance`, `getTokenAccountsByOwner` for SPL Token and Token-2022), and your holdings are placed in the flock.

## The method, briefly

1. **Universe.** The brain's hot and warm Solana pools; one pool per token (a hot pool first, otherwise the deepest). Pools with under $25K reserve, implausible reserves or no volume are skipped, and pegged assets (stablecoins, yield dollars) are dropped by price behaviour.
2. **Returns.** Hourly log returns on a common 14-day grid. An hour without a trade keeps the last price. Returns are standardised and clipped at ±5σ so one rug-pull candle can't own a correlation.
3. **Market mode and tides.** Eigen-decomposition of the correlation matrix. Eigenvalues above the Marchenko–Pastur bound λ₊ = (1 + √(N/T))² are signal. Each token's correlation with the first mode is its *β*; later significant modes are tides.
4. **Layout.** The market mode is removed, the residual correlations are turned into distances √(2(1−ρ)), and classical MDS gives 3D directions. Radius grows as β shrinks. Rolling 72-hour windows, Procrustes-aligned frame to frame, make the replay.
5. **Skeleton.** Kruskal's minimum spanning tree on the full-window correlation distance.
6. **Synchrony.** Each token's log price is band-passed (5h minus 49h moving averages). The FFT Hilbert transform gives its phase, and the Kuramoto R(t) = |⟨e^{iφ}⟩| is compared with the random-phase expectation √(π/4N).
7. **Character.** Hurst exponent by DFA on returns; normalised Bandt–Pompe permutation entropy (order 4); the Takens delay from the first minimum of average mutual information.
8. **Currents.** A wallet × token incidence from recent trades, with machines removed. Pairs share ≥ 3 wallets; strength is Jaccard. "Surprise" ranks strong currents whose prices barely correlate.

9. **Who turns first.** Five-minute log returns over 48 hours, tokens active in at least 60% of bars only (so sparse trading can't masquerade as lag). For each pair, the lead is L = ½ Σ w_τ [ρ(+τ) − ρ(−τ)] over 5–30 minute lags, which cancels simultaneous co-movement exactly. Its null comes from 40 circular time-shifts of the follower; p-values from that spread are controlled with Benjamini–Hochberg at 5%. The weighted least-squares potential s (graph Laplacian solve, weights ρ(0)²) is the gradient part of the Hodge decomposition; the cascade share is its exact energy fraction. An updraft is lead potential above what log pool depth predicts. "Ahead of" never means "causes".
10. **Counterpoint.** With the market mode removed, each token's hourly returns are split by FFT into 2–6 h, 6–24 h and over-24 h bands. By Parseval, the band covariances add up exactly to the whole. A duet looks unrelated overall (|ρ| < 0.15) but correlates at ≥ 0.25 in one band and ≤ −0.25 in another. It must carry at least half the energy white noise would in both bands, and keep both signs in each week separately. The same filters are run on 20 sets of time-rotated copies to count what chance produces. The Counterpoint panel and the notes report whether real duets beat that count.

11. **Gravity wells.** Well depth is the share of supply in the ten largest on-chain holdings (pools, exchanges and lockers included, so it measures where supply sits, not who owns it). Holder growth compares today's count with 7 and 30 days ago. An apex wallet ranks in the top 50 by realized profit on at least three tokens; wallets that rank on a tenth of the flock or more are treated as market makers and routers. Wrapped SOL is excluded. Whether concentration goes with market-following is tested with Spearman's ρ against 2,000 shuffles, and stated only when chance rarely matches it.

The numerical core has unit tests (`cd server && cargo test`).

![Who turns first and gravity wells: first movers rise, and halos show how tightly each token is held](docs/screenshots/layers.jpg)

## Run it

You need Rust (1.85+), Node 22+ and a running matrioshka-brain to read from (its data API URL, and optionally a client token for pinning and higher rate limits).

```bash
cp .env.example .env          # set MB_BASE_URL (and MB_CLIENT_TOKEN)
./scripts/dev.sh              # API on 127.0.0.1:4331; project page at http://127.0.0.1:4330, the sky at /sky
```

The first sky is built a second or two after start. Other commands:

```bash
cd server
cargo test                                   # numerical and parsing unit tests
cargo run --release -- --harvest-once        # one harvest from the brain: print what the sky found, then exit
```

For production, build the web app (`cd web && npm run build`) and set `STATIC_DIR=web/dist`; the Rust server then serves the project page at `/`, the sky at `/sky` and the API, from one port. The `Dockerfile` builds both into one image; `fly.toml.example` is a starting point for Fly.io.

## Stack

- **Backend:** Rust: axum, tokio, reqwest, tokio-tungstenite, nalgebra (eigen-decomposition, SVD), rustfft (Hilbert transform). No database: the sky lives in memory and is rebuilt from the brain.
- **Frontend:** React 19, TypeScript, Three.js through react-three-fiber, custom GLSL for the starlings, currents and sparks; postprocessing bloom; Web Audio.
- **Data:** matrioshka-brain's `/api/v1`, over HTTPS and WebSocket.

## Built for

Murmuration was built from 1 December 2026 during Long Tail, the CoinGecko API hackathon on Solana, as the first app built on matrioshka-brain.

Data: [GeckoTerminal](https://www.geckoterminal.com) and the [CoinGecko API](https://www.coingecko.com/en/api).

## License

MIT. See [LICENSE](LICENSE).
