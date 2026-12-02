import { useEffect, useRef, useState } from 'react'
import { useUI } from '../state'
import { sound } from '../lib/audio'
import type { Sky } from '../types'

const BAND_NAMES = ['2–6 hour', '6–24 hour', 'over-24-hour']

/** Counterpoint: the duets, the chance check, and a tempo dial to see (and hear) each voice. */
export function DuetPanel({ sky }: { sky: Sky }) {
  const cp = sky.counterpoint
  const duet = useUI((s) => s.duet)
  const setDuet = useUI((s) => s.setDuet)
  const setHighlight = useUI((s) => s.setHighlight)
  const setInfo = useUI((s) => s.setInfo)
  const toggle = useUI((s) => s.toggle)
  const [tempo, setTempo] = useState<'together' | 'apart'>('together')
  const canvas = useRef<HTMLCanvasElement>(null)

  const d = cp && duet != null ? cp.duets[duet] : null

  useEffect(() => {
    if (cp && cp.duets.length && duet == null) setDuet(0)
  }, [cp, duet, setDuet])

  useEffect(() => {
    if (d) setHighlight([d.a, d.b], 'Counterpoint')
  }, [d, setHighlight])

  useEffect(() => {
    const c = canvas.current
    if (!c || !d) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    const h = c.clientHeight
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    const [ta, tb] = tempo === 'together' ? [d.traces[0], d.traces[1]] : [d.traces[2], d.traces[3]]
    const n = ta.length
    const max = Math.max(2.5, ...ta.map(Math.abs), ...tb.map(Math.abs))
    const y = (v: number) => h / 2 - (v / max) * (h / 2 - 6)
    g.strokeStyle = 'rgba(143,138,132,0.25)'
    g.beginPath()
    g.moveTo(0, h / 2)
    g.lineTo(w, h / 2)
    g.stroke()
    const line = (tr: number[], col: string) => {
      g.strokeStyle = col
      g.lineWidth = 1.4
      g.beginPath()
      tr.forEach((v, i) => (i ? g.lineTo((i / (n - 1)) * w, y(v)) : g.moveTo(0, y(v))))
      g.stroke()
    }
    line(ta, '#fff1d2')
    line(tb, tempo === 'together' ? '#c9a45a' : '#7fd4c8')
  }, [d, tempo])

  if (!cp) return null
  const beats = cp.found > 2 * cp.chance + 1

  return (
    <section className="duet" aria-label="Counterpoint">
      <div className="duet-head">
        <p className="eyebrow">Counterpoint</p>
        <button className="linklike small" onClick={() => setInfo('counterpoint')}>
          What this is
        </button>
        <button className="btn btn-icon" onClick={() => toggle('showCounter')} aria-label="Close Counterpoint">
          ✕
        </button>
      </div>
      <p className={beats ? 'small' : 'small duet-caveat'}>
        {cp.found} of {cp.pairs_tested.toLocaleString()} pairs form a duet; time-shifted copies of the same tokens
        produce about {cp.chance.toFixed(1)}.{' '}
        {beats ? 'More than chance would make.' : 'No more than chance would make: listen to these as curiosities, not structure.'}
      </p>
      {cp.duets.length === 0 ? (
        <p className="small muted">No duets this fortnight.</p>
      ) : (
        <>
          <div className="duet-list" role="tablist">
            {cp.duets.map((x, k) => (
              <button
                key={k}
                role="tab"
                aria-selected={duet === k}
                className={duet === k ? 'tool tool-on' : 'tool'}
                onClick={() => setDuet(k)}
              >
                {sky.tokens[x.a].symbol} · {sky.tokens[x.b].symbol}
              </button>
            ))}
          </div>
          {d && (
            <>
              <div className="duet-dial" role="radiogroup" aria-label="Tempo">
                <button
                  role="radio"
                  aria-checked={tempo === 'together'}
                  className={tempo === 'together' ? 'dial dial-on dial-gold' : 'dial'}
                  onClick={() => setTempo('together')}
                >
                  Together on {BAND_NAMES[d.together]} swings
                  <span className="mono"> {d.bands[d.together].rho.toFixed(2)}</span>
                </button>
                <button
                  role="radio"
                  aria-checked={tempo === 'apart'}
                  className={tempo === 'apart' ? 'dial dial-on dial-aqua' : 'dial'}
                  onClick={() => setTempo('apart')}
                >
                  Apart on {BAND_NAMES[d.apart]} swings
                  <span className="mono"> {d.bands[d.apart].rho.toFixed(2)}</span>
                </button>
              </div>
              <canvas ref={canvas} className="duet-canvas" aria-label="The two tokens' returns at this tempo" />
              <div className="duet-foot small">
                <span>
                  <span className="swatch" style={{ background: '#fff1d2' }} /> {sky.tokens[d.a].symbol}{' '}
                  <span className="swatch" style={{ background: tempo === 'together' ? '#c9a45a' : '#7fd4c8' }} />{' '}
                  {sky.tokens[d.b].symbol} · overall, market removed: <span className="mono">{d.rho_resid.toFixed(2)}</span>
                </span>
                <button
                  className="btn"
                  onClick={() => {
                    const [ta, tb] = tempo === 'together' ? [d.traces[0], d.traces[1]] : [d.traces[2], d.traces[3]]
                    sound.duet(ta, tb, 12, useUI.getState().sound)
                  }}
                >
                  Listen
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
