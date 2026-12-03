import type { Sky } from '../types'

/** How to read the sky, in plain words. */
export function About({ sky }: { sky: Sky }) {
  const m0 = sky.modes[0]
  return (
    <div className="panel-body">
      <p className="eyebrow">How to read it</p>
      <h2>A flock built from prices</h2>
      <dl className="legend">
        <dt>
          <span className="swatch" style={{ background: '#fff1d2' }} /> Each light
        </dt>
        <dd>
          One Solana token, at its deepest pool. The cloud around it is its starlings: more traders, more birds. Size is
          pool depth.
        </dd>
        <dt>Distance from the centre</dt>
        <dd>
          How little it follows the market mode, the one pattern that explains{' '}
          {m0 ? `${Math.round(m0.explained * 100)}%` : 'much'} of all movement. The herd sits in the core, loners at the rim.
        </dd>
        <dt>Neighbours</dt>
        <dd>
          Tokens whose leftover moves (after the market is taken out) look alike sit together. The layout is classical
          multidimensional scaling of those correlations.
        </dd>
        <dt>
          <span className="swatch" style={{ background: '#7fd4c8' }} />
          <span className="swatch" style={{ background: '#e0785a' }} /> Colour
        </dt>
        <dd>
          Warm white to ember: how closely it follows the market. Aqua and copper: the two sides of a hidden tide, an
          eigenmode of the correlation matrix that stands above the noise ceiling random matrix theory predicts
          (Marchenko–Pastur, λ<sub>max</sub> = {sky.mp_max.toFixed(2)}).
        </dd>
        <dt>
          <span className="swatch" style={{ background: '#c9a45a' }} /> Gold threads
        </dt>
        <dd>The skeleton: the minimum spanning tree of price correlation. The shortest path that joins every token.</dd>
        <dt>
          <span className="swatch" style={{ background: '#8cd1db' }} /> Blue arcs
        </dt>
        <dd>
          Currents: tokens traded by the same wallets in their latest 300 trades. The more their prices disagree, the
          wider the arc. {sky.machines} wallets that trade across most of the flock are counted as machines and left out.
        </dd>
        <dt>The beat</dt>
        <dd>
          Each token's swell (its 5 to 49-hour wave) has a phase, from the Hilbert transform. Lights pulse on that phase,
          so tokens in step blink together. The line along the bottom is the Kuramoto order parameter: 1 when the whole
          flock is in step, {sky.sync_chance.toFixed(2)} for random timing.
        </dd>
        {sky.wind && (
          <>
            <dt>
              <span className="swatch" style={{ background: '#ffc76b' }} /> Who turns first
            </dt>
            <dd>
              Lead-lag over the last 48 hours of five-minute trading: does one token's move show up in another 5 to 30
              minutes later, more than in reverse? {sky.wind.edges.length} of {sky.wind.pairs_tested} pairs beat
              time-shuffled copies of themselves (false discovery rate 5%). A Hodge decomposition splits that into one
              ranking (gold streams, and the sky tilts so first movers fly high) and circulation (aqua streams):{' '}
              {Math.round(sky.wind.cascade * 100)}% is cascade. Choose a token with this on and its followers light in
              the order they echoed it. Ahead of is not the same as causing.
            </dd>
          </>
        )}
        <dt>Sparks</dt>
        <dd>Live trades from the brain's stream: warm sparks rise on buys, cool ones fall on sells.</dd>
        <dt>The shape</dt>
        <dd>
          Click a token to fly to it. Its curve is a Takens delay embedding of its own price swell: rhythm draws loops,
          noise draws a tangle.
        </dd>
      </dl>
      <p className="small muted">
        Data refreshes every quarter hour from matrioshka-brain. This sky was drawn {new Date(sky.generated_at * 1000).toLocaleString()}.
      </p>
      <p className="small">
        <a href="/">About the project</a>
      </p>
    </div>
  )
}
