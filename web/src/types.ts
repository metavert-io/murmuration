export interface Token {
  id: string
  symbol: string
  name: string
  image: string | null
  pool: string
  pool_name: string
  side: 'base' | 'quote'
  dex: string | null
  pool_created_at: number | null
  liquidity_usd: number
  volume_24h: number
  fdv_usd: number | null
  market_cap_usd: number | null
  price_usd: number
  change_24h: number | null
  buys_24h: number
  sells_24h: number
  traders_24h: number
  sources: string[]
  /** The brain's attention tier for this pool. */
  tier?: 'hot' | 'warm' | 'cold' | null
  tier_reason?: string | null
  born: number | null
  role: 'sun' | 'flock' | 'fledgling'
  beta: number | null
  tide: [number, number] | null
  tide_strength: number | null
  hurst: number | null
  entropy: number | null
  vol: number | null
  tau: number | null
  logp: (number | null)[]
  phase: (number | null)[]
  vol_usd: number[]
}

export interface Mode {
  index: number
  eigenvalue: number
  explained: number
  significant: boolean
  positive: string[]
  negative: string[]
}

export interface Frame {
  end: number
  pos: ([number, number, number] | null)[]
  absorption: number
  members: number
}

export interface Current {
  a: number
  b: number
  shared: number
  jaccard: number
  rho: number | null
  surprise: number
  wallets: string[]
}

export interface Bridge {
  wallet: string
  tokens: number[]
  usd: number
}

export interface Insight {
  kind: string
  title: string
  body: string
  tokens: number[]
  hour: number | null
}

export interface Sky {
  generated_at: number
  calls_spent: number
  grid: number[]
  tokens: Token[]
  flock_size: number
  mp_q: number
  mp_max: number
  modes: Mode[]
  absorption: number
  skeleton: [number, number, number][]
  sync: (number | null)[]
  sync_chance: number
  frames: Frame[]
  currents: Current[]
  bridges: Bridge[]
  machines: number
  wallets_seen: number
  insights: Insight[]
  wind: Wind | null
  counterpoint: Counterpoint | null
  gravity: Gravity | null
}

export interface BandStat {
  rho: number
  cov: number
  share_a: number
  share_b: number
}

export interface Duet {
  a: number
  b: number
  rho_raw: number
  rho_resid: number
  bands: BandStat[]
  together: number
  apart: number
  score: number
  traces: [number[], number[], number[], number[]]
}

export interface Counterpoint {
  pairs_tested: number
  found: number
  chance: number
  duets: Duet[]
  hours: number
}

export interface Well {
  index: number
  holders: number | null
  top10: number | null
  top40: number | null
  dev_pct: number | null
  change7: number | null
  change30: number | null
  gt_score: number | null
}

export interface Gravity {
  wells: Well[]
  apex: { wallet: string; tokens: number[]; realized_usd: number }[]
  links: { a: number; b: number; shared: number }[]
  median_top10: number | null
  conc_beta_rho: number | null
  conc_beta_p: number | null
  conc_beta_n: number
}

export interface WindEdge {
  lead: number
  follow: number
  strength: number
  lag_min: number
  gradient_share: number
  p: number
}

export interface WindToken {
  index: number
  potential: number
  rank: number
  leads: number
  follows: number
  median_lag_min: number | null
  updraft: number
}

export interface Wind {
  start: number
  end: number
  members: number
  pairs_tested: number
  edges: WindEdge[]
  cycles: { tokens: [number, number, number]; curl: number }[]
  tokens: WindToken[]
  cascade: number
  depth_slope: number
}

export interface LiveTrade {
  id: string
  buy: boolean
  usd: number
  price: number
  wallet: string
  t: number
}

export interface Fine {
  id: string
  t: number[]
  close: number[]
  volume: number[]
  swell: number[]
  tau: number
  hurst: number | null
  entropy: number | null
}
