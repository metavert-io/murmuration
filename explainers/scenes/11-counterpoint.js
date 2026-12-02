// 11. counterpoint: two series that look unrelated, split by tempo; together in one band, against in another.
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const D = 14, NS = 260;
  const PRISM = [352, 236];
  const ROWS = [118, 232, 346], RX0 = 430, RX1 = 900;
  const BANDS = [['FAST', '2–6 H'], ['MEDIUM', '6–24 H'], ['SLOW', 'OVER 24 H']];
  let A = [], B = [], band = [], rho = 0, brho = [];

  const corr = (x, y) => {
    const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
    return sxy / Math.sqrt(sxx * syy);
  };

  function init() {
    const r = rng(1111);
    const wave = (freqs) => { const ph = freqs.map(() => r() * TAU), am = freqs.map(() => r.range(0.6, 1)); return (u) => freqs.reduce((s, f, k) => s + am[k] * Math.sin(TAU * f * u + ph[k]), 0); };
    const fa = wave([23, 31, 37]), fb = wave([21, 29, 41]);
    const m = wave([6, 9]), ea = wave([7.5]), eb = wave([8.5]);
    const s = wave([1.5, 2.5]), da = wave([3]), db = wave([3.5]);
    const xs = Array.from({ length: NS }, (_, i) => i / (NS - 1));
    const F = (fn, k) => xs.map((u) => fn(u) * k);
    const af = F(fa, 0.22), bf = F(fb, 0.22);
    const am = xs.map((u) => 0.5 * m(u) + 0.18 * ea(u)), bm = xs.map((u) => 0.5 * m(u) + 0.18 * eb(u));
    // scale the slow "against" part until the whole correlation is zero
    let lo = 0.1, hi = 1.5, k = 0.5;
    const build = (k) => {
      const as = xs.map((u) => k * s(u) + 0.12 * da(u)), bs = xs.map((u) => -k * s(u) + 0.12 * db(u));
      return [as, bs, xs.map((_, i) => af[i] + am[i] + as[i]), xs.map((_, i) => bf[i] + bm[i] + bs[i])];
    };
    for (let it = 0; it < 50; it++) { k = (lo + hi) / 2; const [, , a, b] = build(k); if (corr(a, b) > 0) lo = k; else hi = k; }
    const [as, bs, a, b] = build(k);
    A = a; B = b; band = [[af, bf], [am, bm], [as, bs]];
    rho = corr(A, B); brho = band.map(([x, y]) => corr(x, y));
  }

  const path = (arr, x0, x1, y, amp, upto = 1) => {
    const pts = [], n = Math.max(2, Math.floor(arr.length * clamp(upto)));
    for (let i = 0; i < n; i++) pts.push([lerp(x0, x1, i / (arr.length - 1)), y - amp * arr[i]]);
    return M.poly(pts);
  };
  const fmt = (v) => (Math.abs(v) < 0.005 ? '' : v > 0 ? '+' : '−') + Math.abs(v).toFixed(2);

  function draw(ctx, t) {
    const small = ease(seg(t, 3.6, 4.8)) * (1 - ease(seg(t, 12.2, 13.6)));
    const rows = win(t, 4.4, 12.6, 0.8);
    const merge = ease(seg(t, 8.8, 10.6));          // rows slide back into the prism
    const tint = ease(seg(t, 6.0, 7.0));            // colour the two relationships
    const big = { x0: 120, x1: 840, ya: 176, yb: 300, amp: 44 }, sm = { x0: 40, x1: 300, ya: 200, yb: 272, amp: 20 };
    const L = { x0: lerp(big.x0, sm.x0, small), x1: lerp(big.x1, sm.x1, small), ya: lerp(big.ya, sm.ya, small), yb: lerp(big.yb, sm.yb, small), amp: lerp(big.amp, sm.amp, small) };

    // the two raw lines
    line(ctx, path(A, L.x0, L.x1, L.ya, L.amp), C.ink, 0.85, 1.4, 6);
    line(ctx, path(B, L.x0, L.x1, L.yb, L.amp), C.copper, 0.85, 1.4, 6);
    label(ctx, 'A', L.x0 - 16, L.ya, { a: 0.85, align: 'center', color: C.ink, size: 12, weight: 500 });
    label(ctx, 'B', L.x0 - 16, L.yb, { a: 0.85, align: 'center', color: C.copper, size: 12, weight: 500 });
    const oa = 1 - small + win(t, 10.0, 12.4, 0.6);
    label(ctx, `TOGETHER OVERALL  ρ = ${fmt(rho)}`, lerp(840, 300, small), lerp(376, 316, small), { a: 0.85 * Math.min(1, oa), align: 'right', color: C.muted, size: lerp(11, 10, small) });

    // the prism and its beams
    if (rows > 0) {
      const [px, py] = PRISM;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = M.rgba(C.ink, 0.55 * rows); ctx.lineWidth = 1.2;
      ctx.fillStyle = M.rgba(C.ink, 0.05 * rows);
      ctx.beginPath(); ctx.moveTo(px - 22, py + 26); ctx.lineTo(px + 22, py + 26); ctx.lineTo(px, py - 30); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      line(ctx, seg2(sm.x1 + 8, sm.ya, px - 12, py), C.ink, rows * 0.35, 1, 4);
      line(ctx, seg2(sm.x1 + 8, sm.yb, px - 12, py + 4), C.copper, rows * 0.35, 1, 4);
      const rc = [C.muted, C.gold, C.aqua];
      ROWS.forEach((y, k) => {
        const col = mix(C.ink, rc[k], k ? tint : 0.6);
        const grow = easeOut(seg(t, 4.6 + k * 0.25, 6.0 + k * 0.25));
        const ry = lerp(y, py, merge), x0 = lerp(RX0, px + 20, merge), x1 = lerp(RX1, px + 40, merge);
        const ra = rows * (1 - merge * 0.9);
        const la = ra * (1 - ease(seg(t, 8.5, 9.1)));
        line(ctx, seg2(px + 14, py, x0 - 8, ry), col, ra * 0.4 * grow, 1, 6);
        const [a, b] = band[k];
        const amp = 46 * (1 - merge);
        const ka = k ? 0.75 : 0.5;
        line(ctx, path(a, x0, x1, ry, amp, grow), k ? mix(C.ink, rc[k], tint * 0.5) : C.ink, ra * ka, 1.2, 4);
        line(ctx, path(b, x0, x1, ry, amp, grow), k ? mix(C.copper, rc[k], tint) : C.copper, ra * ka, 1.2, 4);
        label(ctx, BANDS[k][0], x0, ry - 50, { a: la * 0.85 * grow, color: k ? mix(C.muted, rc[k], tint) : C.muted, size: 10 });
        label(ctx, BANDS[k][1], x0 + 70, ry - 50, { a: la * 0.55 * grow, color: C.muted, size: 10 });
        const word = k === 1 ? 'MOVE TOGETHER  ' : k === 2 ? 'MOVE AGAINST  ' : '';
        label(ctx, `${word}ρ ${fmt(brho[k])}`, x1, ry - 50, { a: la * 0.9 * (k ? tint : grow), align: 'right', color: k ? rc[k] : C.muted, size: 10, weight: 500 });
      });
      // the sum that comes out to nothing
      const eq = win(t, 9.6, 12.4, 0.6);
      if (eq > 0) {
        const y = 236;
        label(ctx, 'TOGETHER', 540, y, { a: eq, align: 'right', color: C.gold, size: 14, weight: 500 });
        label(ctx, '+', 566, y, { a: eq * 0.8, align: 'center', color: C.muted, size: 14 });
        label(ctx, 'AGAINST', 592, y, { a: eq, color: C.aqua, size: 14, weight: 500 });
        label(ctx, '≈  0', 706, y, { a: eq * 0.9, color: C.ink, size: 14, weight: 500 });
      }
    }

    captions(ctx, t, [
      [0.3, 3.7, 'Two price lines that look unrelated'],
      [4.0, 8.6, 'Split by tempo: in step at one speed, opposed at another'],
      [8.9, 12.5, 'Added back up they cancel, so one number missed them'],
    ]);
  }

  M.scene({ id: 'counterpoint', dur: D, poster: 7.8, seed: 41, init, draw });
})();
