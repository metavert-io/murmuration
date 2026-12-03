import { useUI } from '../state'
import { fmtUsd, short } from '../lib/sky'
import type { Sky } from '../types'
import { Outside } from './Outside'

/** Your wallet in the flock: how much of it is one bet, and whether it moves early or late. */
export function WalletPanel({ sky }: { sky: Sky }) {
  const wallet = useUI((s) => s.wallet)
  const setWallet = useUI((s) => s.setWallet)
  const select = useUI((s) => s.select)
  const setConnecting = useUI((s) => s.setConnecting)
  const setInfo = useUI((s) => s.setInfo)

  return (
    <div className="panel-body">
      <p className="eyebrow">Your wallet</p>
      <h2>Where your tokens fly</h2>
      {!wallet ? (
        <>
          <p className="muted small">
            Connect a Solana wallet or paste any address. Your tokens light up among the others, and you see how much of
            your wallet is really one bet. Murmuration reads public balances only and never asks you to sign.
          </p>
          <button className="btn btn-solid" onClick={() => setConnecting(true)}>
            Connect a wallet
          </button>
        </>
      ) : (
        <div className="wallet-result">
          <p className="small muted">
            {short(wallet.owner)} · {wallet.held.length} of its tokens fly in tonight's sky
            {wallet.unseen ? `, ${wallet.unseen} others are outside it` : ''}.
          </p>
          {wallet.beta != null && (
            <div className="bigstat">
              <span className="bigstat-v mono">{wallet.beta.toFixed(2)}</span>
              <span className="small">
                value-weighted correlation with the market mode. Near 1, your holdings move as one bet; near 0, they go
                their own ways.
              </span>
            </div>
          )}
          {wallet.timing != null && (
            <div className="bigstat">
              <span className="bigstat-v mono">{Math.round(wallet.timing * 100)}%</span>
              <span className="small">
                of the way from the flock's first movers to its last echoes, weighted by value, over the last 48 hours.
                {wallet.timing < 0.35 ? ' Your holdings tend to move early.' : wallet.timing > 0.65 ? ' Your holdings tend to move late.' : ''}
              </span>
            </div>
          )}
          {wallet.held.length === 0 && (
            <p className="small">None of this wallet's tokens are in tonight's sky. The flock changes through the day.</p>
          )}
          <ul className="kin">
            {wallet.held.map((h) => (
              <li key={h.index}>
                <button className="kin-item" onClick={() => select(h.index)}>
                  <span className="dot dot-skeleton" aria-hidden />
                  <span className="kin-sym">{sky.tokens[h.index].symbol}</span>
                  <span className="mono small">{fmtUsd(h.usd)}</span>
                </button>
              </li>
            ))}
          </ul>
          {wallet.held.length > 0 && <p className="small muted">Your tokens stay lit in the sky while this panel is open.</p>}
          <Outside key={wallet.owner} mints={wallet.unseenMints ?? []} />
          <div className="wallet-actions">
            <button className="btn" onClick={() => setConnecting(true)}>
              Another wallet
            </button>
            <button className="btn" onClick={() => setWallet(null)}>
              Forget this wallet
            </button>
          </div>
        </div>
      )}
      <p className="small">
        <button className="linklike" onClick={() => setInfo('wallet')}>
          How this is worked out
        </button>
      </p>
    </div>
  )
}
