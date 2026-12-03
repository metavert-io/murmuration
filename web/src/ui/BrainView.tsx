import { useEffect, useState } from 'react'
import { clock } from '../state'
import { fmtUsd, short } from '../lib/sky'
import type { Sky } from '../types'

/** Features worth showing, in plain words, with how to print each. */
const SHOWN: { key: string; label: string; fmt: (x: number) => string; note?: (x: number) => string }[] = [
  {
    key: 'impact_1k_bps',
    label: 'Cost of a $1k swap',
    fmt: (x) => `${(x / 100).toFixed(2)}%`,
    note: () => 'price impact, from the pool’s on-chain reserves',
  },
  {
    key: 'flow_imbalance_5m',
    label: 'Buy pressure, 5 min',
    fmt: (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(0)}%`,
    note: (x) => (x > 0.15 ? 'buyers leading' : x < -0.15 ? 'sellers leading' : 'balanced'),
  },
  { key: 'trades_pm_5m', label: 'Trades a minute', fmt: (x) => x.toFixed(1) },
  { key: 'unique_traders_5m', label: 'Traders, last 5 min', fmt: (x) => x.toFixed(0) },
  { key: 'new_trader_share_5m', label: 'New faces', fmt: (x) => `${(x * 100).toFixed(0)}%`, note: () => 'traders the brain hadn’t seen here before' },
  { key: 'ret_60m', label: 'Last hour', fmt: (x) => `${((Math.exp(x) - 1) * 100).toFixed(1)}%` },
  { key: 'rvol_15m', label: 'Volatility, 15 min', fmt: (x) => `${(x * 100).toFixed(2)}%` },
  {
    key: 'cg_vs_chain_bps',
    label: 'Index vs chain',
    fmt: (x) => `${(x / 100).toFixed(2)}%`,
    note: () => 'CoinGecko’s price against the vaults’ own',
  },
  { key: 'chain_age_s', label: 'Last on-chain read', fmt: (x) => (x < 60 ? `${x.toFixed(0)} s ago` : `${(x / 60).toFixed(0)} min ago`) },
]

interface BrainTrade {
  t: number | null
  buy: boolean | null
  usd: number | null
  wallet: string | null
  tx: string | null
  evidence: string | null
}

function moment(sky: Sky): number | null {
  if (clock.live || !sky.grid.length) return null
  const h = Math.max(0, Math.min(sky.grid.length - 1, Math.floor(clock.hour)))
  return sky.grid[h]
}

function timeWords(unix: number) {
  return new Date(unix * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * What matrioshka-brain knows about this token's pool: its attention tier,
 * its point-in-time features (following the timeline, never peeking past
 * it), and its latest trades, each traced to the exact provider response.
 */
export function BrainView({ sky, index }: { sky: Sky; index: number }) {
  const t = sky.tokens[index]
  const [at, setAt] = useState<number | null>(moment(sky))
  const [values, setValues] = useState<Record<string, number | null> | null>(null)
  const [asOf, setAsOf] = useState<number | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'none' | 'error'>('loading')
  const [trades, setTrades] = useState<BrainTrade[]>([])

  // Follow the timeline hour by hour; refresh "now" every ten seconds.
  useEffect(() => {
    const id = setInterval(() => setAt(moment(sky)), 1000)
    return () => clearInterval(id)
  }, [sky])

  useEffect(() => {
    let alive = true
    const load = () => {
      const q = at == null ? '' : `?at=${at}`
      fetch(`/api/token/${t.id}/features${q}`)
        .then(async (r) => {
          if (r.status === 404) return null
          if (!r.ok) throw new Error(String(r.status))
          return r.json()
        })
        .then((j) => {
          if (!alive) return
          if (!j?.vector) {
            setValues(null)
            setState('none')
            return
          }
          setValues(j.vector.values)
          setAsOf(Math.round(j.vector.at / 1e6))
          setState('ok')
        })
        .catch(() => alive && setState('error'))
    }
    setState('loading')
    load()
    const id = at == null ? setInterval(load, 10_000) : null
    return () => {
      alive = false
      if (id) clearInterval(id)
    }
  }, [t.id, at])

  useEffect(() => {
    let alive = true
    fetch(`/api/token/${t.id}/trades`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && setTrades(j?.trades?.slice(0, 6) ?? []))
      .catch(() => alive && setTrades([]))
    return () => {
      alive = false
    }
  }, [t.id])

  const tier =
    t.tier === 'hot'
      ? 'Hot: its vaults are read live from Solana'
      : t.tier === 'warm'
        ? 'Warm: swept on a schedule'
        : t.tier === 'cold'
          ? 'Cold: checked now and then'
          : null
  const shown = values ? SHOWN.filter((s) => values[s.key] != null && isFinite(values[s.key] as number)) : []

  return (
    <>
      {tier && (
        <p className="small">
          <span className={`tier tier-${t.tier}`}>{tier}</span>
          {t.tier_reason && <span className="muted"> · {t.tier_reason}</span>}
        </p>
      )}
      {state === 'ok' && shown.length > 0 ? (
        <>
          <div className="rows">
            {shown.map((s) => {
              const x = values![s.key] as number
              return (
                <div className="row" key={s.key}>
                  <span className="row-k">{s.label}</span>
                  <span className="row-v mono">{s.fmt(x)}</span>
                  {s.note && <span className="row-note">{s.note(x)}</span>}
                </div>
              )
            })}
          </div>
          <p className="small muted">
            {at == null
              ? 'Computed by the brain from the events it has seen, as of now.'
              : `As the brain knew it at ${timeWords(asOf ?? at)}. Nothing it learned later is used.`}
          </p>
        </>
      ) : (
        <p className="small muted">
          {state === 'loading'
            ? 'Asking the brain…'
            : state === 'error'
              ? 'The brain didn’t answer just now.'
              : at == null
                ? 'The brain hasn’t computed features for this pool yet.'
                : `The brain wasn’t watching this pool yet at ${timeWords(at)}.`}
        </p>
      )}
      {trades.length > 0 && (
        <>
          <p className="eyebrow">Latest trades, with evidence</p>
          <ul className="trades">
            {trades.map((r, k) => (
              <li key={`${r.tx}-${k}`} className={r.buy ? 'buy' : 'sell'}>
                <span>{r.buy ? 'Buy' : 'Sell'}</span>
                <span className="mono">{fmtUsd(r.usd)}</span>
                {r.wallet && (
                  <a href={`https://solscan.io/account/${r.wallet}`} target="_blank" rel="noreferrer" className="mono">
                    {short(r.wallet)}
                  </a>
                )}
                {r.evidence && (
                  <a
                    href={`/api/evidence/${r.evidence}`}
                    target="_blank"
                    rel="noreferrer"
                    className="mono evidence"
                    title="The exact CoinGecko response the brain recorded for this trade, checked by its hash"
                  >
                    {r.evidence.slice(0, 8)}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="small muted">Each hash opens the exact provider response the brain recorded, so any number here can be checked.</p>
        </>
      )}
    </>
  )
}
