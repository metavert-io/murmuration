// 1. one-bet: the Marchenko–Pastur noise ceiling and the market mode.
(function () {
  const { C, TAU, clamp, lerp, seg, sine, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const SKY = window.SKY || {};
  const N = SKY.N || 87, T = SKY.T || 336;
  const c = N / T;
  const lo = (1 - Math.sqrt(c)) ** 2, hi = (1 + Math.sqrt(c)) ** 2;
  const CEIL = SKY.mpMax || hi;
  const BIG = (SKY.eig && SKY.eig[0]) || 28.6;
  const TIDE = (SKY.eig && SKY.eig[1]) || 3.8;
  const D = 14;

  const BASE = 352, X0 = 96, PX = 100; // eigenvalue -> x for the bulk
  const xOf = (l) => X0 + l * PX;
  const BIGX = 800, BW = 0.1, STEP = 9.5;
  const mp = (l) => (l <= lo || l >= hi ? 0 : Math.sqrt((hi - l) * (l - lo)) / (2 * Math.PI * c * l));

  let dots = [], flock = [], bigIdx = 0;
  function init() {
    // Noise eigenvalues at the quantiles of the Marchenko–Pastur law.
    const nNoise = N - 2, grid = [], n = 4000;
    let acc = 0;
    for (let i = 0; i <= n; i++) { const l = lo + ((hi - lo) * i) / n; acc += mp(l) * ((hi - lo) / n); grid.push([l, acc]); }
    const vals = [];
    for (let k = 0; k < nNoise; k++) {
      const q = ((k + 0.5) / nNoise) * acc;
      vals.push(grid.find((g) => g[1] >= q)[0]);
    }
    const counts = {};
    const r = rng(101);
    const slot = (l) => { const b = Math.floor(l / BW); counts[b] = (counts[b] || 0) + 1; return [X0 + (b + 0.5) * BW * PX, BASE - (counts[b] - 0.5) * STEP]; };
    const mk = (l, kind) => {
      const [tx, ty] = slot(l);
      return { l, kind, tx, ty, sx: r.range(120, 840), sy: r.range(96, 316), ax: r.range(8, 20), ay: r.range(6, 14), p: r() * TAU, k: r.int(1, 2), delay: r.range(0, 1.6) };
    };
    dots = vals.map((l) => mk(l, 'noise'));
    // The market mode first settles among the noise (near the top of the bulk), then leaves.
    const big = mk(1.98, 'big'); dots.push(big); bigIdx = dots.length - 1;
    const tide = mk(TIDE, 'tide'); dots.push(tide);
    for (let i = 0; i < N; i++) {
      // a murmuration: denser clumps strung along a soft S
      const u = r.range(-1, 1);
      const x = u * 170 + r.normal() * 14, y = 34 * Math.sin(u * 2.4) + r.normal() * (26 - 12 * Math.abs(u));
      flock.push({ x, y, p: r() * TAU, j: r.normal() * 0.06, s: r.range(0.7, 1.25), warm: r() });
    }
  }

  function scatterPos(d, t) {
    const ph = (TAU * t) / D;
    return [d.sx + d.ax * Math.sin(ph * d.k + d.p), d.sy + d.ay * Math.cos(ph * d.k + d.p * 1.7)];
  }

  function draw(ctx, t) {
    const settle = (d) => ease(seg(t, 0.5 + d.delay, 2.4 + d.delay));
    const unsettle = (d) => ease(seg(t, 12.1 + d.delay * 0.5, 13.5 + d.delay * 0.25));
    const dim = 1 - 0.55 * win(t, 8.4, 12.4, 0.8);
    const fit = win(t, 3.0, 12.6, 0.8);

    // Axis
    const axA = win(t, 1.2, 13.0, 1.0) * 0.7;
    line(ctx, seg2(X0 - 6, BASE + 8, 540, BASE + 8), C.muted, axA * 0.6, 1, 0);
    line(ctx, seg2(574, BASE + 8, 880, BASE + 8), C.muted, axA * 0.6, 1, 0);
    line(ctx, seg2(551, BASE + 13, 557, BASE + 3), C.muted, axA * 0.7, 1, 0);
    line(ctx, seg2(559, BASE + 13, 565, BASE + 3), C.muted, axA * 0.7, 1, 0);
    for (let k = 0; k <= 4; k++) label(ctx, String(k), xOf(k), BASE + 24, { a: axA, align: 'center', size: 10 });
    label(ctx, 'STRENGTH OF EACH SHARED PATTERN', X0 - 6, BASE + 46, { a: axA * 0.85, size: 10 });

    // Marchenko–Pastur curve and the ceiling
    const curveP = ease(seg(t, 2.8, 4.2));
    if (fit > 0) {
      const pts = [];
      const hMax = hi - (hi - lo) * (1 - curveP);
      for (let l = lo; l <= hMax; l += 0.01) pts.push([xOf(l), BASE - mp(l) * (N - 2) * BW * STEP]);
      if (pts.length > 1) line(ctx, M.poly(pts), C.gold, fit * 0.75 * dim, 1.4, 8);
      const ca = win(t, 3.6, 12.6, 0.7) * dim;
      line(ctx, seg2(xOf(CEIL), BASE + 4, xOf(CEIL), BASE - 128), C.gold, ca * 0.8, 1.2, 6, [4, 5]);
      label(ctx, 'NOISE CEILING', xOf(CEIL) + 8, BASE - 132, { a: ca, color: C.gold });
      label(ctx, CEIL.toFixed(1), xOf(CEIL) + 8, BASE - 116, { a: ca * 0.8, color: C.gold, size: 10 });
    }

    // Eigenvalue dots
    const leave = ease(seg(t, 4.7, 6.3));
    dots.forEach((d, i) => {
      const [sx, sy] = scatterPos(d, t);
      const e = settle(d) * (1 - unsettle(d));
      let x = lerp(sx, d.tx, e), y = lerp(sy, d.ty, e);
      let col = d.kind === 'noise' ? mix(C.ink, C.gold, 0.25) : C.ink;
      let r = 2.6, a = 0.85;
      if (d.kind === 'tide') { col = mix(C.ink, C.copper, 0.6 * settle(d)); }
      if (d.kind === 'noise' || d.kind === 'tide') a *= dim;
      if (i === bigIdx) {
        const out = leave * (1 - ease(seg(t, 12.0, 12.9)));
        const fx = BIGX, fy = BASE - 10;
        x = lerp(x, fx, out); y = lerp(y, fy, out) - Math.sin(Math.PI * out) * 70;
        const pulse = 1 + 0.12 * Math.sin(TAU * (t - 8.2) / 1.8) * win(t, 8.4, 12.0, 0.6);
        r = lerp(2.6, 12, easeOut(out)) * pulse;
        col = mix(C.ink, C.gold, out);
        if (out > 0.02 && out < 0.98) {
          // a short comet tail while it flies
          for (let k = 1; k <= 10; k++) {
            const o2 = clamp(out - k * 0.018);
            const tx = lerp(d.tx, fx, o2), ty = lerp(d.ty, fy, o2) - Math.sin(Math.PI * o2) * 70;
            glow(ctx, tx, ty, 2.2, C.gold, 0.5 * (1 - k / 11), 3);
          }
        }
        glow(ctx, x, y, r, C.ember, 0.35 * out, 7);
      }
      dot(ctx, x, y, r, col, a, i === bigIdx ? 4 : 3.2);
    });

    // Labels for the outliers
    const bl = win(t, 5.9, 12.0, 0.6);
    label(ctx, BIG.toFixed(1), BIGX, BASE + 24, { a: bl, align: 'center', color: C.gold, size: 11, weight: 500 });
    label(ctx, `${(BIG / CEIL).toFixed(1)}× THE CEILING`, BIGX, BASE - 44, { a: bl * win(t, 5.9, 8.6, 0.5), align: 'center', color: C.gold });
    label(ctx, 'a tide', xOf(TIDE), BASE - 18, { a: win(t, 6.4, 8.4, 0.5) * 0.8, align: 'center', color: C.copper, size: 10 });

    // The flock: every bird tilts with the one big pattern.
    const grow = easeOut(seg(t, 8.3, 9.6)) * (1 - ease(seg(t, 11.3, 12.3)));
    if (grow > 0.001) {
      const cx = 690, cy = 190;
      const th = 0.32 * Math.sin((TAU * (t - 8.3)) / 3.4);
      const bob = 16 * Math.sin((TAU * (t - 8.3)) / 3.4 - 0.6);
      const ct = Math.cos(th), st = Math.sin(th);
      const ox = BIGX, oy = BASE - 10;
      flock.forEach((b) => {
        const wx = b.x + 3 * Math.sin(t * 1.7 + b.p), wy = b.y + 3 * Math.cos(t * 1.3 + b.p);
        const fx = cx + wx * ct - wy * st, fy = cy + bob + wx * st + wy * ct;
        const x = lerp(ox, fx, grow), y = lerp(oy, fy, grow);
        const ang = th + b.j - 0.18;
        const L = 7 * b.s;
        const col = mix(C.ink, C.gold, 0.35 + 0.5 * b.warm);
        line(ctx, seg2(x - Math.cos(ang) * L, y - Math.sin(ang) * L, x, y), col, 0.35 * grow, 1.1, 0);
        dot(ctx, x, y, 1.5 * b.s, col, 0.9 * grow, 3);
      });
      label(ctx, `${N} TOKENS, ONE TILT`, cx, cy - 98, { a: grow * win(t, 9.2, 11.6, 0.5), align: 'center', color: C.muted });
    }

    captions(ctx, t, [
      [0.4, 4.5, 'Pure noise piles up under a ceiling'],
      [4.8, 8.3, 'One pattern breaks far beyond it'],
      [8.6, 12.0, 'That is the whole market, moving as one bet'],
    ]);
  }

  M.scene({ id: 'one-bet', dur: D, poster: 10.1, seed: 3, init, draw });
})();
