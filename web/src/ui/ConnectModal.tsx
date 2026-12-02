import { useEffect, useState } from 'react'
import { useUI } from '../state'
import { listWallets, onWalletsChange, readWallet, type WalletChoice } from '../lib/wallet'
import type { Sky } from '../types'

/** Pick a Solana wallet to connect, or paste any address. Nothing is signed. */
export function ConnectModal({ sky }: { sky: Sky }) {
  const open = useUI((s) => s.connecting)
  const setConnecting = useUI((s) => s.setConnecting)
  const setWallet = useUI((s) => s.setWallet)
  const setPanel = useUI((s) => s.setPanel)
  const setInfo = useUI((s) => s.setInfo)
  const [wallets, setWallets] = useState<WalletChoice[]>([])
  const [addr, setAddr] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setErr(null)
    setWallets(listWallets())
    const off = onWalletsChange(() => setWallets(listWallets()))
    // Some extensions inject a moment after the page asks.
    const t = setTimeout(() => setWallets(listWallets()), 600)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setConnecting(false)
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      clearTimeout(t)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, setConnecting])

  if (!open) return null

  const finish = async (label: string, getAddress: () => Promise<string>) => {
    setBusy(label)
    setErr(null)
    try {
      const owner = (await getAddress()).trim()
      setWallet(await readWallet(sky, owner))
      setConnecting(false)
      setPanel('wallet')
    } catch (e) {
      setErr((e as Error).message || 'That did not work.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => setConnecting(false)}>
      <div className="modal modal-narrow" role="dialog" aria-modal="true" aria-labelledby="connect-title" onClick={(e) => e.stopPropagation()}>
        <button className="btn btn-icon modal-close" onClick={() => setConnecting(false)} aria-label="Close">
          ✕
        </button>
        <p className="eyebrow">Your wallet</p>
        <h2 id="connect-title" className="modal-line">
          Find yourself in the flock
        </h2>
        <p className="small muted">
          Murmuration reads your public balances and never asks you to sign anything.{' '}
          <button className="linklike" onClick={() => setInfo('wallet')}>
            What you'll see
          </button>
        </p>

        {wallets.length > 0 ? (
          <ul className="wallet-list">
            {wallets.map((w) => (
              <li key={w.name}>
                <button className="wallet-choice" disabled={!!busy} onClick={() => finish(w.name, w.connect)}>
                  {w.icon ? <img src={w.icon} alt="" width={28} height={28} /> : <span className="wallet-blank" aria-hidden />}
                  <span>{busy === w.name ? `Waiting for ${w.name}…` : w.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="wallet-none">
            <p className="small">
              No Solana wallet extension is active in this browser. Install one, reload this page, and it will appear
              here:
            </p>
            <p className="links small">
              <a href="https://phantom.com/download" target="_blank" rel="noreferrer">
                Phantom
              </a>
              <a href="https://solflare.com/download" target="_blank" rel="noreferrer">
                Solflare
              </a>
              <a href="https://backpack.app/download" target="_blank" rel="noreferrer">
                Backpack
              </a>
            </p>
          </div>
        )}

        <form
          className="wallet-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (addr.trim()) void finish('address', async () => addr)
          }}
        >
          <label htmlFor="connect-addr" className="small">
            Or paste any Solana address
          </label>
          <div className="wallet-input">
            <input
              id="connect-addr"
              value={addr}
              onChange={(e) => setAddr(e.target.value)}
              placeholder="e.g. 9xQe…"
              spellCheck={false}
              autoComplete="off"
            />
            <button className="btn" type="submit" disabled={!!busy || !addr.trim()}>
              {busy === 'address' ? 'Reading…' : 'Read wallet'}
            </button>
          </div>
        </form>
        {err && <p className="error small">{err}</p>}
      </div>
    </div>
  )
}
