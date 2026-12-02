import { clock, useUI } from '../state'
import { sound } from '../lib/audio'
import { fmtHour, short } from '../lib/sky'
import type { Sky } from '../types'
import { Icon } from './icons'

function minutesAgo(ts: number) {
  const m = Math.max(0, Math.round((Date.now() / 1000 - ts) / 60))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

/** Save what's on screen as a captioned PNG. */
function postcard(sky: Sky) {
  const src = document.querySelector<HTMLCanvasElement>('.scene canvas')
  if (!src) return
  const W = src.width
  const band = Math.round(W * 0.075)
  const out = document.createElement('canvas')
  out.width = W
  out.height = src.height + band
  const g = out.getContext('2d')!
  g.fillStyle = '#0c0a08'
  g.fillRect(0, 0, out.width, out.height)
  g.drawImage(src, 0, 0)
  const ui = useUI.getState()
  const s = band / 100
  g.fillStyle = '#ffffff'
  g.font = `400 ${Math.round(34 * s)}px "Schibsted Grotesk", sans-serif`
  const title =
    ui.selected != null ? `${sky.tokens[ui.selected].symbol} in the Solana flock` : ui.highlightLabel ?? 'Solana’s long tail, flying as one'
  g.fillText(title, 40 * s, src.height + 46 * s)
  g.fillStyle = '#8f8a84'
  g.font = `400 ${Math.round(20 * s)}px "JetBrains Mono", monospace`
  g.fillText(`Murmuration · ${fmtHour(sky, clock.hour)} · on-chain data by GeckoTerminal, powered by CoinGecko API`, 40 * s, src.height + 80 * s)
  const a = document.createElement('a')
  a.download = `murmuration-${new Date(sky.grid[Math.round(clock.hour)] * 1000).toISOString().slice(0, 13)}.png`
  a.href = out.toDataURL('image/png')
  a.click()
}

type LayerKey = 'showSkeleton' | 'showCurrents' | 'showWind' | 'showGravity' | 'showCounter' | 'showSky'

function Layer({ k, icon, label, info, available = true }: { k: LayerKey; icon: string; label: string; info: string; available?: boolean }) {
  const on = useUI((s) => s[k])
  const toggle = useUI((s) => s.toggle)
  const setInfo = useUI((s) => s.setInfo)
  if (!available) return null
  return (
    <div className={on ? 'chip chip-on' : 'chip'}>
      <button className="chip-main" aria-pressed={on} onClick={() => toggle(k)}>
        <Icon name={icon} />
        <span>{label}</span>
      </button>
      <button className="chip-info" onClick={() => setInfo(info)} aria-label={`What ${label} shows`}>
        <Icon name="info" />
      </button>
    </div>
  )
}

export function TopBar({ sky }: { sky: Sky }) {
  const panel = useUI((s) => s.panel)
  const setPanel = useUI((s) => s.setPanel)
  const soundOn = useUI((s) => s.sound)
  const toggle = useUI((s) => s.toggle)
  const setInfo = useUI((s) => s.setInfo)
  const wallet = useUI((s) => s.wallet)
  const setConnecting = useUI((s) => s.setConnecting)
  const live = useUI((s) => s.liveStatus)
  const tab = (p: typeof panel) => () => setPanel(panel === p ? null : p)
  const liveOn = live.startsWith('live')

  return (
    <header className="topbar">
      <div className="brand">
        <h1>
          <a className="brand-home" href="/" title="About Murmuration">
            Murmuration
          </a>{' '}
          <span className="muted">Solana’s long tail, flying as one flock</span>
        </h1>
        <p className="status small">
          <span className={liveOn ? 'pulse pulse-on' : 'pulse'} aria-hidden />
          <span>{liveOn ? 'Live trades' : live === 'idle' ? 'Waiting for trades' : live}</span>
          <button className="linklike" onClick={() => setInfo('sparks')} aria-label="What the sparks show">
            <Icon name="info" />
          </button>
          <span className="muted">
            · drawn {minutesAgo(sky.generated_at)}
          </span>
        </p>
      </div>

      <nav className="toolbar" aria-label="Views and layers">
        <div className="toolbar-row">
          <button className={panel === 'notes' ? 'tool tool-on' : 'tool'} aria-pressed={panel === 'notes'} onClick={tab('notes')}>
            <Icon name="notes" />
            <span>Notes</span>
          </button>
          <button className={panel === 'about' ? 'tool tool-on' : 'tool'} aria-pressed={panel === 'about'} onClick={tab('about')}>
            <Icon name="read" />
            <span>How to read it</span>
          </button>
          <span className="toolbar-sep" aria-hidden />
          <div className={soundOn ? 'chip chip-on chip-quiet' : 'chip chip-quiet'}>
            <button
              className="chip-main"
              aria-pressed={soundOn}
              onClick={() => {
                sound.playing = !soundOn
                if (soundOn) sound.stop()
                else sound.start()
                toggle('sound')
              }}
            >
              <Icon name="sound" />
              <span>Sound</span>
            </button>
            <button className="chip-info" onClick={() => setInfo('sound')} aria-label="What the sound means">
              <Icon name="info" />
            </button>
          </div>
          <button className="tool" onClick={() => postcard(sky)}>
            <Icon name="postcard" />
            <span>Postcard</span>
          </button>
          <button
            className={wallet ? 'tool tool-wallet tool-wallet-on' : 'tool tool-wallet'}
            onClick={() => (wallet ? setPanel(panel === 'wallet' ? null : 'wallet') : setConnecting(true))}
          >
            <Icon name="wallet" />
            <span>{wallet ? short(wallet.owner) : 'Connect wallet'}</span>
          </button>
        </div>
        <div className="toolbar-row toolbar-layers" role="group" aria-label="Layers">
          <span className="toolbar-label">Layers</span>
          <Layer k="showSky" icon="skywriting" label="Skywriting" info="skywriting" />
          <Layer k="showSkeleton" icon="skeleton" label="Skeleton" info="skeleton" />
          <Layer k="showCurrents" icon="currents" label="Currents" info="currents" />
          <Layer k="showWind" icon="first-wing" label="Who turns first" info="first-wing" available={!!sky.wind?.edges.length} />
          <Layer k="showGravity" icon="gravity" label="Gravity wells" info="gravity" available={!!sky.gravity?.wells.length} />
          <Layer k="showCounter" icon="counterpoint" label="Counterpoint" info="counterpoint" available={!!sky.counterpoint} />
        </div>
      </nav>
    </header>
  )
}
