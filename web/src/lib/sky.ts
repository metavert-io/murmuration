import * as THREE from 'three'
import type { Sky, Token } from '../types'

/** World units per layout unit. */
export const SCALE = 9
/** Murmurations are wider than they are tall. */
const FLAT = 0.68

const EMBER = new THREE.Color('#b4532a')
const GOLD = new THREE.Color('#c9a45a')
const IVORY = new THREE.Color('#fff1d2')
const TIDE_UP = new THREE.Color('#7fd4c8')
const TIDE_DOWN = new THREE.Color('#e0785a')
const YOUNG = new THREE.Color('#e9e3d8')

/** A token's colour: heat from how much it follows the market, hue from its tide. */
export function tokenColor(t: Token, out = new THREE.Color()) {
  if (t.role === 'sun') return out.set('#fff6e0')
  if (t.role === 'fledgling' || t.beta == null) return out.copy(YOUNG)
  const b = Math.max(0, Math.min(1, t.beta))
  if (b < 0.5) out.copy(EMBER).lerp(GOLD, b / 0.5)
  else out.copy(GOLD).lerp(IVORY, (b - 0.5) / 0.5)
  if (t.tide) {
    const k = Math.min(1, 0.35 + (t.tide_strength ?? 0) * 2.5)
    out.lerp(t.tide[1] > 0 ? TIDE_UP : TIDE_DOWN, k)
  }
  return out
}

export function tokenSize(t: Token) {
  const l = Math.log10(Math.max(t.liquidity_usd, 1e4) / 2.5e4)
  const base = 0.09 + 0.045 * Math.max(0, l)
  return t.role === 'sun' ? base * 1.6 : base
}

const smooth = (x: number) => x * x * (3 - 2 * x)

/**
 * Position and presence of token i at a (fractional) grid hour, blended
 * between the two replay frames around it.
 */
export function positionAt(sky: Sky, i: number, hour: number, out: THREE.Vector4) {
  const fr = sky.frames
  if (!fr.length) return out.set(0, 0, 0, 0)
  const step = fr.length > 1 ? fr[1].end - fr[0].end : 1
  const f = Math.max(0, Math.min(fr.length - 1, (hour - fr[0].end) / step))
  const k = Math.min(fr.length - 2, Math.floor(f))
  if (fr.length === 1) {
    const p = fr[0].pos[i]
    return p ? out.set(p[0] * SCALE, p[1] * SCALE * FLAT, p[2] * SCALE, 1) : out.set(0, 0, 0, 0)
  }
  const u = smooth(Math.max(0, Math.min(1, f - k)))
  const a = fr[k].pos[i]
  const b = fr[k + 1].pos[i]
  if (a && b) {
    return out.set(
      (a[0] + (b[0] - a[0]) * u) * SCALE,
      (a[1] + (b[1] - a[1]) * u) * SCALE * FLAT,
      (a[2] + (b[2] - a[2]) * u) * SCALE,
      1,
    )
  }
  if (a) return out.set(a[0] * SCALE, a[1] * SCALE * FLAT, a[2] * SCALE, 1 - u)
  if (b) return out.set(b[0] * SCALE, b[1] * SCALE * FLAT, b[2] * SCALE, u)
  return out.set(0, 0, 0, 0)
}

/** Kuramoto synchrony at a fractional hour. */
export function syncAt(sky: Sky, hour: number) {
  const h = Math.max(0, Math.min(sky.sync.length - 1, Math.round(hour)))
  for (let d = 0; d < 24; d++) {
    const v = sky.sync[h - d]
    if (v != null) return v
  }
  return sky.sync_chance
}

export function phaseAt(t: Token, hour: number) {
  const h = Math.max(0, Math.min(t.phase.length - 1, Math.floor(hour)))
  return t.phase[h]
}

export function priceAt(t: Token, hour: number) {
  const h = Math.max(0, Math.min(t.logp.length - 1, Math.floor(hour)))
  const lp = t.logp[h]
  return lp == null ? null : Math.pow(10, lp)
}

export function fmtUsd(x: number | null | undefined) {
  if (x == null || !isFinite(x)) return '–'
  const a = Math.abs(x)
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `$${(x / 1e6).toFixed(2)}M`
  if (a >= 1e3) return `$${(x / 1e3).toFixed(1)}K`
  if (a >= 1) return `$${x.toFixed(2)}`
  if (a === 0) return '$0'
  const digits = Math.min(10, Math.max(2, -Math.floor(Math.log10(a)) + 2))
  return `$${x.toFixed(digits)}`
}

export function fmtHour(sky: Sky, hour: number) {
  const h = Math.max(0, Math.min(sky.grid.length - 1, Math.round(hour)))
  const d = new Date(sky.grid[h] * 1000)
  // UTC throughout, to match the findings.
  return `${d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false })} UTC`
}

export function short(addr: string) {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`
}

/** Neighbours of a token: its skeleton edges and its wallet currents. */
export function kin(sky: Sky, i: number) {
  const out: { index: number; via: 'skeleton' | 'current' | 'lead'; strength: number; label: string }[] = []
  for (const [a, b, rho] of sky.skeleton) {
    if (a === i || b === i) out.push({ index: a === i ? b : a, via: 'skeleton', strength: rho, label: `moves with it (ρ ${rho.toFixed(2)})` })
  }
  for (const e of sky.wind?.edges ?? []) {
    if (e.lead === i) out.push({ index: e.follow, via: 'lead', strength: e.strength * 4, label: `moves after it, ~${e.lag_min} min` })
    if (e.follow === i) out.push({ index: e.lead, via: 'lead', strength: e.strength * 4, label: `moves ahead of it, ~${e.lag_min} min` })
  }
  for (const c of sky.currents) {
    if (c.a === i || c.b === i)
      out.push({ index: c.a === i ? c.b : c.a, via: 'current', strength: c.jaccard, label: `${c.shared} shared wallets` })
  }
  return out
}
