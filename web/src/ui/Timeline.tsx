import { useEffect, useRef, useState } from 'react'
import { clock, firstHour, lastHour, useUI } from '../state'
import { fmtHour, syncAt } from '../lib/sky'
import { sound } from '../lib/audio'
import type { Sky } from '../types'

const SPEEDS = [
  { label: '2 h/s', v: 2 },
  { label: '6 h/s', v: 6 },
  { label: '1 day/s', v: 24 },
]

/**
 * Fourteen days of the flock's synchrony, drawn as one line. The playhead
 * moves the whole sky through time.
 */
export function Timeline({ sky }: { sky: Sky }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [, force] = useState(0)
  const [speed, setSpeed] = useState(1)
  const readout = useRef<HTMLSpanElement>(null)
  const syncOut = useRef<HTMLSpanElement>(null)
  const insights = useUI((s) => s.sky?.insights ?? [])
  const lo = firstHour(sky)
  const hi = lastHour(sky)

  useEffect(() => {
    clock.speed = SPEEDS[speed].v
  }, [speed])

  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const c = canvas.current
      if (!c) return
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      const h = c.clientHeight
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr)
        c.height = Math.round(h * dpr)
      }
      const g = c.getContext('2d')
      if (!g) return
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const n = sky.grid.length
      const x = (i: number) => (i / (n - 1)) * w
      const y = (r: number) => h - 14 - r * (h - 26)

      // Hours before the first replay window: the flock was still forming.
      g.fillStyle = 'rgba(255,255,255,0.025)'
      g.fillRect(0, 0, x(lo), h)

      // Day ticks.
      g.fillStyle = 'rgba(143,138,132,0.55)'
      g.font = '10px "JetBrains Mono", monospace'
      for (let i = 0; i < n; i++) {
        const d = new Date(sky.grid[i] * 1000)
        if (d.getUTCHours() === 0) {
          g.fillRect(x(i), h - 12, 1, 3)
          if (w > 520) g.fillText(d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), x(i) + 3, h - 1)
        }
      }

      // Chance level.
      g.strokeStyle = 'rgba(143,138,132,0.45)'
      g.setLineDash([3, 4])
      g.beginPath()
      g.moveTo(0, y(sky.sync_chance))
      g.lineTo(w, y(sky.sync_chance))
      g.stroke()
      g.setLineDash([])

      // Synchrony.
      const grad = g.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, 'rgba(201,164,90,0.35)')
      grad.addColorStop(1, 'rgba(201,164,90,0)')
      g.beginPath()
      let started = false
      let firstX = 0
      let lastX = 0
      sky.sync.forEach((r, i) => {
        if (r == null) return
        if (!started) {
          g.moveTo(x(i), y(r))
          firstX = x(i)
          started = true
        } else g.lineTo(x(i), y(r))
        lastX = x(i)
      })
      g.strokeStyle = '#c9a45a'
      g.lineWidth = 1.25
      g.stroke()
      g.lineTo(lastX, h - 14)
      g.lineTo(firstX, h - 14)
      g.closePath()
      g.fillStyle = grad
      g.fill()

      // Insight markers.
      for (const ins of insights) {
        if (ins.hour == null) continue
        g.fillStyle = '#fff1d2'
        g.beginPath()
        const px = x(ins.hour)
        g.moveTo(px, 4)
        g.lineTo(px + 4, 8)
        g.lineTo(px, 12)
        g.lineTo(px - 4, 8)
        g.fill()
      }

      // Playhead.
      const px = x(clock.hour)
      g.fillStyle = '#fff1d2'
      g.fillRect(px - 0.75, 0, 1.5, h - 10)

      const r = syncAt(sky, clock.hour)
      sound.sync(r)
      if (readout.current) readout.current.textContent = clock.live ? `Now · ${fmtHour(sky, clock.hour)}` : fmtHour(sky, clock.hour)
      if (syncOut.current) syncOut.current.textContent = r.toFixed(2)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [sky, insights, lo, hi])

  const scrub = (e: React.PointerEvent) => {
    const c = canvas.current
    if (!c) return
    const rect = c.getBoundingClientRect()
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    clock.hour = Math.max(lo, Math.min(hi, u * (sky.grid.length - 1)))
    clock.playing = false
    clock.live = clock.hour >= hi - 0.5
    force((k) => k + 1)
  }

  const play = () => {
    if (clock.playing) clock.playing = false
    else {
      if (clock.hour >= hi - 0.5) clock.hour = lo
      clock.playing = true
      clock.live = false
    }
    force((k) => k + 1)
  }

  const now = () => {
    clock.hour = hi
    clock.playing = false
    clock.live = true
    force((k) => k + 1)
  }

  // Keep the play button honest when the replay reaches the end by itself.
  useEffect(() => {
    const t = setInterval(() => force((k) => k + 1), 500)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="timeline">
      <div className="timeline-controls">
        <button className="btn btn-solid" onClick={play} aria-label={clock.playing ? 'Pause the replay' : 'Play the replay'}>
          {clock.playing ? 'Pause' : 'Replay 14 days'}
        </button>
        <button className="btn" onClick={() => setSpeed((s) => (s + 1) % SPEEDS.length)} aria-label="Change replay speed">
          {SPEEDS[speed].label}
        </button>
        <button className="btn" onClick={now} disabled={clock.live} aria-label="Jump to the present">
          Now
        </button>
      </div>
      <div className="timeline-track">
        <canvas
          ref={canvas}
          onPointerDown={(e) => {
            ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
            scrub(e)
          }}
          onPointerMove={(e) => e.buttons && scrub(e)}
          aria-label="Synchrony over the last fourteen days. Drag to move through time."
          role="slider"
          aria-valuemin={lo}
          aria-valuemax={hi}
          aria-valuenow={Math.round(clock.hour)}
        />
      </div>
      <div className="timeline-readout">
        <span ref={readout} className="mono" />
        <span className="muted">
          synchrony <span ref={syncOut} className="mono gold" /> · chance {sky.sync_chance.toFixed(2)}
        </span>
      </div>
    </div>
  )
}
