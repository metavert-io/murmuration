import { useEffect } from 'react'
import { clock, firstHour, lastHour, useUI } from './state'
import { startLive } from './lib/live'
import { Scene } from './scene/Scene'
import { Timeline } from './ui/Timeline'
import { TopBar } from './ui/TopBar'
import { Notes } from './ui/Notes'
import { TokenPanel } from './ui/TokenPanel'
import { WalletPanel } from './ui/WalletPanel'
import { About } from './ui/About'
import type { Sky } from './types'
import { InfoModal } from './ui/InfoModal'
import { ConnectModal } from './ui/ConnectModal'
import { ZoomControls } from './ui/ZoomControls'
import { DuetPanel } from './ui/DuetPanel'

async function loadSky(): Promise<Sky> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('/api/sky')
    if (r.ok) return r.json()
    if (r.status !== 503 || attempt > 60) throw new Error((await r.json().catch(() => ({}))).error ?? `The server answered ${r.status}.`)
    await new Promise((res) => setTimeout(res, 5000))
  }
}

export default function App() {
  const sky = useUI((s) => s.sky)
  const error = useUI((s) => s.error)
  const selected = useUI((s) => s.selected)
  const panel = useUI((s) => s.panel)
  const showWind = useUI((s) => s.showWind)
  const showCounter = useUI((s) => s.showCounter)

  // Leaving Counterpoint lets its duet go dark again.
  useEffect(() => {
    if (!showCounter && useUI.getState().highlightLabel === 'Counterpoint') useUI.getState().setHighlight([], null)
  }, [showCounter])

  useEffect(() => {
    let alive = true
    const pull = () =>
      loadSky()
        .then((s) => {
          if (!alive) return
          const cur = useUI.getState().sky
          if (!cur || cur.generated_at !== s.generated_at) useUI.getState().setSky(s)
        })
        .catch((e) => alive && useUI.getState().setError(e.message))
    void pull()
    // A new sky is drawn every hour; look for it every five minutes.
    const id = setInterval(pull, 5 * 60_000)
    const stop = startLive()
    return () => {
      alive = false
      clearInterval(id)
      stop()
    }
  }, [])

  // Deep links: #t=<mint> opens a token; ?h=<hour> opens the replay at an
  // hour of the grid; ?panel=none|notes|wallet|about picks the side panel.
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    const p = q.get('panel')
    if (p === 'none') useUI.getState().setPanel(null)
    else if (p === 'notes' || p === 'wallet' || p === 'about') useUI.getState().setPanel(p)
    if (q.get('wind') === '1' && !useUI.getState().showWind) useUI.getState().toggle('showWind')
    if (q.get('gravity') === '1' && !useUI.getState().showGravity) useUI.getState().toggle('showGravity')
    if (q.get('counterpoint') === '1' && !useUI.getState().showCounter) useUI.getState().toggle('showCounter')
    if (q.get('connect') === '1') useUI.getState().setConnecting(true)
    const info = q.get('info')
    if (info) useUI.getState().setInfo(info)
  }, [])
  useEffect(() => {
    if (!sky) return
    const h = Number(new URLSearchParams(location.search).get('h'))
    if (Number.isFinite(h) && h > 0) {
      clock.hour = Math.max(firstHour(sky), Math.min(lastHour(sky), h))
      clock.live = clock.hour >= lastHour(sky)
    }
  }, [sky])
  useEffect(() => {
    if (!sky) return
    const m = /t=([1-9A-HJ-NP-Za-km-z]{32,44})/.exec(location.hash)
    if (m) {
      const i = sky.tokens.findIndex((t) => t.id === m[1])
      if (i >= 0) useUI.getState().select(i)
    }
  }, [sky])
  useEffect(() => {
    if (!sky) return
    const hash = selected != null ? `#t=${sky.tokens[selected].id}` : ''
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`)
  }, [selected, sky])

  if (error && !sky) {
    return (
      <main className="splash">
        <h1>Murmuration</h1>
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!sky) {
    return (
      <main className="splash">
        <h1>Murmuration</h1>
        <p className="muted">Gathering the flock…</p>
      </main>
    )
  }

  return (
    <main className="app">
      <Scene sky={sky} />
      <TopBar sky={sky} />
      {panel && (
        <aside className="panel panel-left" aria-label="Side panel">
          {panel === 'notes' && <Notes sky={sky} />}
          {panel === 'wallet' && <WalletPanel sky={sky} />}
          {panel === 'about' && <About sky={sky} />}
        </aside>
      )}
      {showWind && sky.wind && (
        <div className={selected != null ? 'wind-scale wind-scale-shift' : 'wind-scale'} aria-hidden>
          <span>turns first</span>
          <i />
          <span>turns after</span>
        </div>
      )}
      {selected != null && <TokenPanel key={selected} sky={sky} index={selected} />}
      {showCounter && <DuetPanel sky={sky} />}
      <ZoomControls />
      <InfoModal />
      <ConnectModal sky={sky} />
      <footer className="bottom">
        <Timeline sky={sky} />
        <p className="attribution small">
          <a href="https://www.geckoterminal.com?utm_source=murmuration&utm_medium=referral" target="_blank" rel="noreferrer">
            On-chain data provided by GeckoTerminal
          </a>
          <span aria-hidden>·</span>
          <a href="https://www.coingecko.com/en/api?utm_source=murmuration&utm_medium=referral" target="_blank" rel="noreferrer">
            Powered by CoinGecko API
          </a>
          <span aria-hidden>·</span>
          <a href="https://metavert.io/terms-of-service" target="_blank" rel="noreferrer">
            Terms
          </a>
          <a href="https://metavert.io/privacy-policy" target="_blank" rel="noreferrer">
            Privacy
          </a>
          <a href="https://github.com/metavert-io/murmuration" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </p>
      </footer>
    </main>
  )
}
