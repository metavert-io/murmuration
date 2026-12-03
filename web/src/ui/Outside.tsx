import { useState } from 'react'
import { fmtUsd, short } from '../lib/sky'

interface Found {
  mint: string
  pool: string
  dex: string | null
  reserve_usd: number | null
  volume_h24_usd: number | null
  tier: string | null
  symbol: string | null
  name: string | null
  image: string | null
}

type Ask = 'asking' | 'asked' | 'failed'

/**
 * Tokens a wallet holds that aren't in tonight's sky. The brain looks for
 * each one's deepest pool; a visitor can ask it to start watching one, and
 * the token joins the flock once the brain has a day of its history.
 */
export function Outside({ mints }: { mints: string[] }) {
  const [state, setState] = useState<'idle' | 'looking' | 'done' | 'error'>('idle')
  const [found, setFound] = useState<Found[]>([])
  const [asks, setAsks] = useState<Record<string, Ask>>({})
  const [message, setMessage] = useState<string | null>(null)

  if (!mints.length) return null

  const look = async () => {
    setState('looking')
    try {
      const r = await fetch(`/api/resolve?mints=${mints.slice(0, 12).join(',')}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? String(r.status))
      setFound(j.found ?? [])
      setState('done')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The brain didn’t answer just now.')
      setState('error')
    }
  }

  const ask = async (mint: string) => {
    setAsks((a) => ({ ...a, [mint]: 'asking' }))
    try {
      const r = await fetch('/api/pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mint }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? String(r.status))
      setAsks((a) => ({ ...a, [mint]: 'asked' }))
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The brain didn’t take that pin.')
      setAsks((a) => ({ ...a, [mint]: 'failed' }))
    }
  }

  return (
    <div className="outside">
      <p className="eyebrow">Outside the sky</p>
      {state === 'idle' && (
        <>
          <p className="small muted">
            {mints.length === 1 ? 'One token here isn’t' : `${mints.length} tokens here aren’t`} in tonight’s flock. The brain
            can look for their pools and start watching the ones you choose.
          </p>
          <button className="btn" onClick={look}>
            Look for their pools
          </button>
        </>
      )}
      {state === 'looking' && <p className="small muted">Asking the brain…</p>}
      {state === 'error' && <p className="small muted">{message}</p>}
      {state === 'done' &&
        (found.length === 0 ? (
          <p className="small muted">The brain found no believable trading pool for these tokens.</p>
        ) : (
          <>
            <ul className="outside-list">
              {found.map((f) => {
                const a = asks[f.mint]
                const watched = f.tier === 'hot' || f.tier === 'warm'
                return (
                  <li key={f.mint}>
                    <a
                      href={`https://solscan.io/token/${f.mint}`}
                      target="_blank"
                      rel="noreferrer"
                      className="outside-token"
                      title={f.name ?? f.mint}
                    >
                      {f.image && <img src={f.image} alt="" width={18} height={18} />}
                      <span className={f.symbol ? 'kin-sym' : 'mono'}>{f.symbol ?? short(f.mint)}</span>
                    </a>
                    <span className="muted small">
                      {f.dex ?? 'pool'} · {fmtUsd(f.reserve_usd)} deep
                      {f.volume_h24_usd != null && ` · ${fmtUsd(f.volume_h24_usd)} a day`}
                    </span>
                    {watched && !a ? (
                      <span className="small gold">already watched</span>
                    ) : a === 'asked' ? (
                      <span className="small gold">watching</span>
                    ) : (
                      <button className="btn btn-small" disabled={a === 'asking'} onClick={() => ask(f.mint)}>
                        {a === 'asking' ? 'Asking…' : a === 'failed' ? 'Try again' : 'Ask the brain to watch'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="small muted">
              {Object.values(asks).includes('asked')
                ? 'The brain starts watching within a couple of minutes. A token joins the flock once the brain has a day of its history.'
                : 'Watched tokens join the flock once the brain has a day of their history.'}
            </p>
            {message && Object.values(asks).includes('failed') && <p className="small muted">{message}</p>}
          </>
        ))}
    </div>
  )
}
