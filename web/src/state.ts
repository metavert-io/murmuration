import { create } from 'zustand'
import type { Sky, LiveTrade } from './types'

/** UI state that React renders from. */
interface UI {
  sky: Sky | null
  error: string | null
  selected: number | null
  hovered: number | null
  /** Tokens lit up by an insight or a wallet. */
  highlight: number[]
  highlightLabel: string | null
  showSkeleton: boolean
  showCurrents: boolean
  /** First Wing: tilt the sky by who turns first, and show the lead streams. */
  showWind: boolean
  /** Gravity wells: concentration halos and apex-winner threads. */
  showGravity: boolean
  /** Skywriting: the flock writes its own ticker. */
  showSky: boolean
  /** Counterpoint: duets that agree at one tempo and oppose at another. */
  showCounter: boolean
  /** The chosen duet (index into sky.counterpoint.duets). */
  duet: number | null
  /** The concept whose info card is open. */
  info: string | null
  /** The wallet picker is open. */
  connecting: boolean
  sound: boolean
  liveStatus: string
  wallet: WalletView | null
  panel: 'notes' | 'wallet' | 'about' | null
  setSky: (s: Sky) => void
  setError: (e: string | null) => void
  select: (i: number | null) => void
  hover: (i: number | null) => void
  setHighlight: (ids: number[], label?: string | null) => void
  toggle: (k: 'showSkeleton' | 'showCurrents' | 'showWind' | 'showGravity' | 'showCounter' | 'showSky' | 'sound') => void
  setDuet: (d: number | null) => void
  setInfo: (id: string | null) => void
  setConnecting: (v: boolean) => void
  setLiveStatus: (s: string) => void
  setWallet: (w: WalletView | null) => void
  setPanel: (p: UI['panel']) => void
}

export interface WalletView {
  owner: string
  sol: number
  held: { index: number; amount: number; usd: number }[]
  unseen: number
  /** Mints this wallet holds that aren't in the sky, largest holdings first. */
  unseenMints: string[]
  totalUsd: number
  beta: number | null
  /** Value-weighted First Wing rank, 0 = first movers, 1 = last echoes. */
  timing: number | null
}

export const useUI = create<UI>((set) => ({
  sky: null,
  error: null,
  selected: null,
  hovered: null,
  highlight: [],
  highlightLabel: null,
  showSkeleton: true,
  showCurrents: true,
  showWind: false,
  showGravity: false,
  showSky: true,
  showCounter: false,
  duet: null,
  info: null,
  connecting: false,
  sound: false,
  liveStatus: 'connecting',
  wallet: null,
  panel: 'notes',
  setSky: (sky) =>
    set((s) => {
      if (!s.sky) return { sky }
      // Tokens are reordered every harvest: carry what the visitor chose
      // across by mint address, and drop anything that left the sky.
      const byId = new Map(sky.tokens.map((t, i) => [t.id, i]))
      const map = (i: number | null) => (i == null ? null : (byId.get(s.sky!.tokens[i]?.id ?? '') ?? null))
      const wallet = s.wallet && {
        ...s.wallet,
        held: s.wallet.held.flatMap((h) => {
          const index = map(h.index)
          return index == null ? [] : [{ ...h, index }]
        }),
      }
      clock.recent.clear()
      clock.ripples = []
      clock.recentBig = null
      return {
        sky,
        selected: map(s.selected),
        hovered: null,
        highlight: s.highlight.map(map).filter((i): i is number => i != null),
        wallet,
        duet: null,
      }
    }),
  setError: (error) => set({ error }),
  select: (selected) => set({ selected }),
  hover: (hovered) => set({ hovered }),
  setHighlight: (highlight, highlightLabel = null) => set({ highlight, highlightLabel }),
  toggle: (k) => set((s) => ({ [k]: !s[k] }) as Partial<UI>),
  setLiveStatus: (liveStatus) => set({ liveStatus }),
  setWallet: (wallet) => set({ wallet }),
  setPanel: (panel) => set({ panel }),
  setDuet: (duet) => set({ duet }),
  setInfo: (info) => set({ info }),
  setConnecting: (connecting) => set({ connecting }),
}))

/** Requests for the camera, consumed by the scene's camera rig. */
export const camera = {
  /** Multiply the viewing distance by this (1 = no change pending). */
  zoom: 1,
  /** Fly back to the whole-flock view. */
  reset: false,
}

/**
 * Per-frame values. These change sixty times a second, so they live
 * outside React; the scene and the timeline read them in their own loops.
 */
export const clock = {
  /** Grid hour under the playhead (float). */
  hour: 0,
  playing: false,
  /** Grid hours per second of replay. */
  speed: 6,
  /** True while the playhead sits at the present. */
  live: true,
  /** Trades waiting to become sparks. */
  sparks: [] as LiveTrade[],
  /** Recent live trades per token index, newest last (for the panel). */
  recent: new Map<number, LiveTrade[]>(),
  /** Seconds since the last trade per token, for the core's flash. */
  flash: new Float32Array(1024),
  /** How far the sky is tilted into First Wing altitude (eased 0..1). */
  wind: 0,
  /** The latest very large live trade, for Skywriting. */
  recentBig: null as { index: number; buy: boolean; usd: number; seenAt: number } | null,
  /** How strongly gravity pulls starlings into their wells (eased 0..1). */
  gravity: 0,
  /** Scheduled ripple flashes: token index and the time (s) it should light. */
  ripples: [] as { index: number; at: number }[],
}

export function firstHour(sky: Sky) {
  return sky.frames.length ? sky.frames[0].end : 0
}
export function lastHour(sky: Sky) {
  return sky.grid.length - 1
}
