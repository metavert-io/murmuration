import { useEffect, useState } from 'react'
import { clock, useUI } from '../state'
import { fmtUsd, kin, priceAt, short } from '../lib/sky'
import { useShape } from '../scene/Attractor'
import type { LiveTrade, Sky } from '../types'
import { BrainView } from './BrainView'
import { Icon } from './icons'

/** The path walked with the arrow keys, so the left arrow can retrace it. */
const trail: number[] = []
const trailSky: { current: Sky | null } = { current: null }

function memoryWords(h: number | null) {
  if (h == null) return 'not enough history'
  if (h > 0.6) return 'moves tend to continue'
  if (h < 0.4) return 'moves tend to reverse'
  return 'close to a random walk'
}

function orderWords(e: number | null) {
  if (e == null) return 'not enough history'
  if (e > 0.97) return 'indistinguishable from noise'
  if (e > 0.9) return 'mostly noise, some pattern'
  return 'visible order in its ups and downs'
}

function SectionHead({ title, info }: { title: string; info: string }) {
  const setInfo = useUI((s) => s.setInfo)
  return (
    <div className="section-head">
      <p className="eyebrow">{title}</p>
      <button className="linklike" onClick={() => setInfo(info)} aria-label={`About ${title}`}>
        <Icon name="info" />
      </button>
    </div>
  )
}

function Row({ k, v, note, info }: { k: string; v: string; note?: string; info?: string }) {
  const setInfo = useUI((s) => s.setInfo)
  return (
    <div className="row">
      <span className="row-k">
        {k}
        {info && (
          <button className="linklike" onClick={() => setInfo(info)} aria-label={`About ${k}`}>
            <Icon name="info" />
          </button>
        )}
      </span>
      <span className="row-v mono">{v}</span>
      {note && <span className="row-note">{note}</span>}
    </div>
  )
}

/** One token, up close: what it is, how it behaves, who it flies with. */
export function TokenPanel({ sky, index }: { sky: Sky; index: number }) {
  const t = sky.tokens[index]
  // The arrow-key trail holds indices into the sky it was walked in.
  if (trailSky.current !== sky) {
    trail.length = 0
    trailSky.current = sky
  }
  const select = useUI((s) => s.select)
  const { fine, shape, loading } = useShape(index)
  const [recent, setRecent] = useState<LiveTrade[]>([])
  const [price, setPrice] = useState<number | null>(t.price_usd)
  const neighbours = kin(sky, index)

  useEffect(() => {
    const tick = () => {
      setRecent([...(clock.recent.get(index) ?? [])].reverse().slice(0, 8))
      setPrice(clock.live ? t.price_usd : priceAt(t, clock.hour))
    }
    tick()
    const id = setInterval(tick, 700)
    return () => clearInterval(id)
  }, [index, t])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'Escape') select(null)
      if (e.key === 'ArrowRight' && neighbours.length) {
        // Follow the flock: the strongest tie you haven't just come from.
        const recent = new Set(trail.slice(-6))
        const ranked = [...neighbours].sort((a, b) => Math.abs(b.strength) - Math.abs(a.strength))
        const next = ranked.find((k) => !recent.has(k.index)) ?? ranked[0]
        trail.push(index)
        select(next.index)
      }
      if (e.key === 'ArrowLeft' && trail.length) select(trail.pop()!)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [neighbours, select, index])

  const tide = t.tide ? sky.modes[t.tide[0]] : null
  const wt = sky.wind?.tokens.find((w) => w.index === index) ?? null
  const gw = sky.gravity?.wells.find((w) => w.index === index) ?? null
  const apexHere = sky.gravity?.apex.filter((a) => a.tokens.includes(index)).length ?? 0
  const pool = `https://www.geckoterminal.com/solana/pools/${t.pool}`
  const role =
    t.role === 'sun'
      ? 'The sun: SOL itself, which most of the flock follows'
      : t.role === 'fledgling'
        ? 'A fledgling: less than two weeks of trading'
        : null

  return (
    <aside className="panel panel-right" aria-label={`${t.symbol} details`}>
      <div className="panel-body">
        <div className="token-head">
          {t.image && <img src={t.image} alt="" width={40} height={40} />}
          <div>
            <h2>{t.symbol}</h2>
            <p className="muted small">{t.name}</p>
          </div>
          <button className="btn btn-icon" onClick={() => select(null)} aria-label="Close token details">
            ✕
          </button>
        </div>
        {role && <p className="small gold">{role}</p>}

        <div className="rows">
          <Row k={clock.live ? 'Price' : 'Price then'} v={fmtUsd(price)} />
          <Row k="24h change" v={t.change_24h == null ? '–' : `${t.change_24h.toFixed(1)}%`} />
          <Row k="Pool depth" v={fmtUsd(t.liquidity_usd)} note={t.pool_name} />
          <Row k="24h volume" v={fmtUsd(t.volume_24h)} note={`${t.traders_24h.toLocaleString()} traders`} />
          {t.fdv_usd != null && <Row k="Fully diluted" v={fmtUsd(t.fdv_usd)} />}
        </div>

        <SectionHead title="Character" info="one-bet" />
        <div className="rows">
          <Row
            k="Follows the market"
            v={t.beta == null ? '–' : t.beta.toFixed(2)}
            note={t.beta == null ? 'needs two weeks of prices' : t.beta > 0.6 ? 'near the core' : t.beta < 0.25 ? 'at the rim' : 'in between'}
          />
          <Row
            k="Tide"
            v={tide ? `#${tide.index} ${t.tide![1] > 0 ? '+' : '−'}` : 'none'}
            note={
              tide
                ? `with ${(t.tide![1] > 0 ? tide.positive : tide.negative).filter((s) => s !== t.symbol).slice(0, 3).join(', ') || 'its side'}`
                : 'no hidden pattern pulls it'
            }
          />
          <Row k="Memory (Hurst)" v={t.hurst == null ? '–' : t.hurst.toFixed(2)} note={memoryWords(t.hurst)} info="memory" />
          <Row k="Order" v={t.entropy == null ? '–' : t.entropy.toFixed(3)} note={orderWords(t.entropy)} />
          <Row k="Hourly swing" v={t.vol == null ? '–' : `${(t.vol * 100).toFixed(2)}%`} />
        </div>

        <SectionHead title="Timing · last 48 hours" info="first-wing" />
        {wt ? (
          <div className="rows">
            <Row
              k="Turns first"
              v={`${wt.rank} of ${sky.wind!.members}`}
              note={wt.rank <= sky.wind!.members / 5 ? 'a vanguard' : wt.rank > (sky.wind!.members * 4) / 5 ? 'an echo' : 'mid-flock'}
            />
            <Row
              k="Moves ahead of"
              v={`${wt.leads} tokens`}
              note={wt.median_lag_min != null ? `by a median ${wt.median_lag_min} minutes` : undefined}
            />
            <Row k="Moves after" v={`${wt.follows} tokens`} />
            {wt.updraft > 1.5 && wt.potential > 0 && (
              <Row k="Updraft" v={`+${wt.updraft.toFixed(1)}σ`} note="turns earlier than its pool depth predicts" />
            )}
          </div>
        ) : (
          <p className="small muted">
            {sky.wind && sky.wind.edges.length === 0
              ? 'No lead beat chance in the last 48 hours, so nobody is ranked.'
              : 'Not traded in enough five-minute bars to rank fairly.'}
          </p>
        )}

        {gw && (
          <>
            <SectionHead title="Holders" info="gravity" />
            <div className="rows">
              {gw.holders != null && <Row k="Holders" v={gw.holders.toLocaleString()} />}
              {gw.change7 != null && <Row k="This week" v={`${gw.change7 >= 0 ? '+' : ''}${(gw.change7 * 100).toFixed(1)}%`} note={gw.change7 > 0.01 ? 'gathering holders' : gw.change7 < -0.01 ? 'shedding holders' : 'steady'} />}
              {gw.top10 != null && (
                <Row
                  k="Top 10 addresses hold"
                  v={`${(gw.top10 * 100).toFixed(0)}%`}
                  note={gw.top10 > 0.8 ? 'a deep well: few places hold the supply' : gw.top10 < 0.35 ? 'widely held' : 'moderately concentrated'}
                />
              )}
              {gw.dev_pct != null && gw.dev_pct > 0 && <Row k="Developer holds" v={`${gw.dev_pct.toFixed(1)}%`} />}
              {apexHere > 0 && <Row k="Apex winners" v={String(apexHere)} note="wallets among the top earners here and on several other tokens" />}
            </div>
          </>
        )}

        <SectionHead title="The brain’s view" info="brain" />
        <BrainView sky={sky} index={index} />

        <SectionHead title="Its shape" info="shape" />
        <p className="small muted">
          {shape
            ? `The glowing curve is this token's price swell plotted against itself ${shape.source === '5m' ? `${shape.tau * 5} minutes` : `${shape.tau} hours`} and twice that ago (a Takens embedding, ${shape.source === '5m' ? 'five-minute candles, last two days' : 'hourly candles, two weeks'}). Loops mean rhythm; a tangle means noise.`
            : loading
              ? 'Drawing its shape…'
              : 'Not enough history to draw a shape yet.'}
          {fine?.hurst != null && ` At five-minute scale its memory reads ${fine.hurst.toFixed(2)}.`}
        </p>

        {neighbours.length > 0 && (
          <>
            <p className="eyebrow">Flies with</p>
            <ul className="kin">
              {neighbours.slice(0, 10).map((k) => (
                <li key={`${k.via}-${k.index}`}>
                  <button className="kin-item" onClick={() => select(k.index)}>
                    <span className={`dot dot-${k.via}`} aria-hidden />
                    <span className="kin-sym">{sky.tokens[k.index].symbol}</span>
                    <span className="muted small">{k.label}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="small muted">→ follows the strongest tie to the next token, ← walks back.</p>
          </>
        )}

        <SectionHead title="Live trades" info="sparks" />
        {recent.length === 0 ? (
          <p className="small muted">None yet in this session. Sparks fly from the token as they arrive.</p>
        ) : (
          <ul className="trades">
            {recent.map((r, k) => (
              <li key={`${r.t}-${k}`} className={r.buy ? 'buy' : 'sell'}>
                <span>{r.buy ? 'Buy' : 'Sell'}</span>
                <span className="mono">{fmtUsd(r.usd)}</span>
                <a href={`https://solscan.io/account/${r.wallet}`} target="_blank" rel="noreferrer" className="mono">
                  {short(r.wallet)}
                </a>
              </li>
            ))}
          </ul>
        )}

        <p className="links small">
          <a href={pool} target="_blank" rel="noreferrer">
            Pool on GeckoTerminal
          </a>
          <a href={`https://solscan.io/token/${t.id}`} target="_blank" rel="noreferrer">
            Token on Solscan
          </a>
        </p>
      </div>
    </aside>
  )
}
