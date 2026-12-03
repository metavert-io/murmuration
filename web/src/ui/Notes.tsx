import { clock, useUI } from '../state'
import type { Sky } from '../types'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']

/** The findings, as movements of the piece. Each one lights up its part of the sky. */
export function Notes({ sky }: { sky: Sky }) {
  const label = useUI((s) => s.highlightLabel)
  const setHighlight = useUI((s) => s.setHighlight)
  const select = useUI((s) => s.select)

  return (
    <div className="panel-body">
      <p className="eyebrow">Liner notes</p>
      <h2>What the flock did this fortnight</h2>
      <p className="muted small">
        Every figure below is computed from Solana’s on-chain prices, trades and holders as matrioshka-brain perceives them, refreshed every quarter hour.
      </p>
      <ol className="notes">
        {sky.insights.map((ins, k) => {
          const on = label === ins.title
          return (
            <li key={ins.kind}>
              <button
                className={on ? 'note note-on' : 'note'}
                aria-pressed={on}
                onClick={() => {
                  select(null)
                  if (on) {
                    setHighlight([], null)
                    return
                  }
                  setHighlight(ins.tokens, ins.title)
                  if (ins.hour != null) {
                    clock.hour = ins.hour
                    clock.playing = false
                    clock.live = false
                  }
                }}
              >
                <span className="note-num mono">{ROMAN[k] ?? k + 1}</span>
                <span>
                  <span className="note-title">{ins.title}</span>
                  <span className="note-body">{ins.body}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
