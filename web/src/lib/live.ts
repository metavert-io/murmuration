import { clock, useUI } from '../state'
import type { LiveTrade } from '../types'
import { sound } from './audio'

/** Listens to the server's relay of the brain's live trade stream. */
export function startLive() {
  let ws: WebSocket | null = null
  let delay = 1000
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const connect = () => {
    if (stopped) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    ws = new WebSocket(`${proto}://${location.host}/api/live`)
    ws.onopen = () => {
      delay = 1000
    }
    ws.onmessage = (ev) => {
      let msg: { type: string; trade?: LiveTrade; status?: string }
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.type === 'status' && msg.status) {
        if (useUI.getState().liveStatus !== msg.status) useUI.getState().setLiveStatus(msg.status)
        return
      }
      if (msg.type !== 'trade' || !msg.trade) return
      const tr = msg.trade
      if (clock.sparks.length < 2000) clock.sparks.push(tr)
      const sky = useUI.getState().sky
      if (!sky) return
      const i = sky.tokens.findIndex((t) => t.id === tr.id)
      if (i < 0) return
      const list = clock.recent.get(i) ?? []
      list.push(tr)
      if (list.length > 40) list.shift()
      clock.recent.set(i, list)
      if (useUI.getState().sound) sound.trade(sky.tokens[i], tr)
      // A very large trade may be written across the sky.
      if (tr.usd >= 25_000 && (!clock.recentBig || tr.usd > clock.recentBig.usd)) {
        clock.recentBig = { index: i, buy: tr.buy, usd: tr.usd, seenAt: performance.now() / 1000 }
      }
    }
    ws.onclose = () => {
      if (stopped) return
      useUI.getState().setLiveStatus('reconnecting')
      timer = setTimeout(connect, delay)
      delay = Math.min(30000, delay * 2)
    }
  }
  connect()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    ws?.close()
  }
}
