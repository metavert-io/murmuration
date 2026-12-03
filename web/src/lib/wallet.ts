import { getWallets } from '@wallet-standard/app'
import type { Wallet } from '@wallet-standard/base'
import type { WalletView } from '../state'
import type { Sky } from '../types'

interface LegacyProvider {
  isPhantom?: boolean
  isSolflare?: boolean
  isBackpack?: boolean
  connect: () => Promise<{ publicKey: { toString(): string } } | void>
  publicKey?: { toString(): string } | null
}

declare global {
  interface Window {
    phantom?: { solana?: LegacyProvider }
    solana?: LegacyProvider
    solflare?: LegacyProvider
    backpack?: LegacyProvider
  }
}

export interface WalletChoice {
  name: string
  icon: string | null
  connect: () => Promise<string>
}

type ConnectFeature = { connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly { address: string }[] }> }

function isSolanaWallet(w: Wallet) {
  return w.chains.some((c) => c.startsWith('solana:')) && 'standard:connect' in w.features
}

/**
 * Every Solana wallet this browser offers: Wallet Standard wallets first
 * (Phantom, Solflare, Backpack and most others register there), then any
 * older injected providers not already listed. Looked up when asked, not
 * at page load, because extensions inject themselves late.
 */
export function listWallets(): WalletChoice[] {
  const out: WalletChoice[] = []
  const seen = new Set<string>()
  for (const w of getWallets().get()) {
    if (!isSolanaWallet(w)) continue
    seen.add(w.name.toLowerCase())
    out.push({
      name: w.name,
      icon: w.icon ?? null,
      connect: async () => {
        const f = w.features['standard:connect'] as ConnectFeature
        const r = await f.connect()
        const a = r.accounts.find((x) => x.address) ?? w.accounts[0]
        if (!a) throw new Error(`${w.name} did not share an address.`)
        return a.address
      },
    })
  }
  const legacy: [string, LegacyProvider | undefined][] = [
    ['Phantom', window.phantom?.solana],
    ['Solflare', window.solflare],
    ['Backpack', window.backpack],
    ['Solana wallet', window.solana],
  ]
  for (const [name, p] of legacy) {
    if (!p || seen.has(name.toLowerCase())) continue
    if (name === 'Solana wallet' && out.length) continue
    seen.add(name.toLowerCase())
    out.push({
      name,
      icon: null,
      connect: async () => {
        const r = await p.connect()
        const key = (r && 'publicKey' in r ? r.publicKey : p.publicKey)?.toString()
        if (!key) throw new Error(`${name} did not share an address.`)
        return key
      },
    })
  }
  return out
}

/** Calls back whenever a wallet registers after the page has loaded. */
export function onWalletsChange(cb: () => void) {
  return getWallets().on('register', cb)
}

export async function readWallet(sky: Sky, owner: string): Promise<WalletView> {
  const r = await fetch(`/api/wallet/${encodeURIComponent(owner)}`)
  const body = await r.json()
  if (!r.ok) throw new Error(body.error ?? 'Could not read that wallet.')
  const byMint = new Map(sky.tokens.map((t, i) => [t.id, i]))
  const held: WalletView['held'] = []
  let unseen = 0
  const outside: { mint: string; amount: number }[] = []
  for (const t of body.tokens as { mint: string; amount: number }[]) {
    const i = byMint.get(t.mint)
    if (i == null) {
      unseen++
      outside.push(t)
      continue
    }
    held.push({ index: i, amount: t.amount, usd: t.amount * sky.tokens[i].price_usd })
  }
  const solIndex = byMint.get('So11111111111111111111111111111111111111112')
  if (solIndex != null && body.sol > 0) {
    held.push({ index: solIndex, amount: body.sol, usd: body.sol * sky.tokens[solIndex].price_usd })
  }
  // One row per token: native and wrapped SOL, or several accounts of the
  // same mint, add up.
  const merged = new Map<number, WalletView['held'][number]>()
  for (const h of held) {
    const cur = merged.get(h.index)
    if (cur) {
      cur.amount += h.amount
      cur.usd += h.usd
    } else merged.set(h.index, { ...h })
  }
  held.splice(0, held.length, ...merged.values())
  held.sort((a, b) => b.usd - a.usd)
  const totalUsd = held.reduce((s, h) => s + h.usd, 0)
  // Value-weighted correlation with the market mode, over holdings that have one.
  let num = 0
  let den = 0
  for (const h of held) {
    const b = sky.tokens[h.index].beta
    if (b != null) {
      num += h.usd * b
      den += h.usd
    }
  }
  // Value-weighted timing: 0 = the flock's very first movers, 1 = its last echoes.
  let tn = 0
  let td = 0
  const wind = sky.wind
  if (wind && wind.members > 1) {
    const rank = new Map(wind.tokens.map((w) => [w.index, (w.rank - 1) / (wind.members - 1)]))
    for (const h of held) {
      const r = rank.get(h.index)
      if (r != null) {
        tn += h.usd * r
        td += h.usd
      }
    }
  }
  // No prices for tokens outside the sky; the biggest balances come first.
  const unseenMints = outside.sort((a, b) => b.amount - a.amount).map((t) => t.mint)
  return { owner, sol: body.sol, held, unseen, unseenMints, totalUsd, beta: den > 0 ? num / den : null, timing: td > 0 ? tn / td : null }
}
