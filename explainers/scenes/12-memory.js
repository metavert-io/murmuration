// 12. memory: the Hurst exponent. Three fractional walkers, then a lens on how their spread grows (∝ time^H).
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const D = 14, N = 220, X0 = 168, X1 = 890;
  const WALKERS = [
    { name: 'STUBBORN', h: 0.8, hs: 'H > 0.5', col: C.gold, y: 128, seed: 1203 },
    { name: 'FORGETFUL', h: 0.5, hs: 'H = 0.5', col: C.ink, y: 236, seed: 1207 },
    { name: 'CONTRARIAN', h: 0.25, hs: 'H < 0.5', col: C.aqua, y: 344, seed: 1212 },
  ];
  const LENS = [640, 236], LR = 152;

  // fractional Gaussian noise by Cholesky of its covariance; cumulative sum is the walk
  function fbm(H, seed) {
    const g = (k) => 0.5 * (Math.abs(k + 1) ** (2 * H) - 2 * Math.abs(k) ** (2 * H) + Math.abs(k - 1) ** (2 * H));
    const L = Array.from({ length: N }, () => new Float64Array(N));
    for (let i = 0; i < N; i++) for (let j = 0; j <= i; j++) {
      let s = g(i - j);
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
    const r = rng(seed), z = Array.from({ length: N }, () => r.normal());
    const x = []; let acc = 0;
    for (let i = 0; i < N; i++) { let v = 0; for (let k = 0; k <= i; k++) v += L[i][k] * z[k]; acc += v; x.push(acc); }
    const m = Math.max(...x.map(Math.abs));
    return x.map((v) => (v / m) * 46);
  }
  function init() { WALKERS.forEach((w) => (w.path = [0, ...fbm(w.h, w.seed)])); }

  function draw(ctx, t) {
    const lens = win(t, 6.5, 12.6, 0.9);
    const dimL = 1 - 0.6 * lens;
    const head = easeOut(seg(t, 0.5, 5.6));
    const tail = ease(seg(t, 12.4, 13.8));

    WALKERS.forEach((w, k) => {
      label(ctx, w.name, X0 - 22, w.y - 8, { a: 0.85 * dimL, align: 'right', color: w.col, size: 10, weight: 500 });
      label(ctx, w.hs, X0 - 22, w.y + 9, { a: 0.6 * dimL, align: 'right', color: C.muted, size: 10 });
      line(ctx, seg2(X0, w.y, X1, w.y), C.muted, 0.12 * dimL, 1, 0, [2, 5]);
      const i0 = Math.floor(tail * N), i1 = Math.floor(head * N);
      if (i1 - i0 >= 1) {
        const pts = [];
        for (let i = i0; i <= i1; i++) pts.push([lerp(X0, X1, i / N), w.y - w.path[i]]);
        line(ctx, M.poly(pts), w.col, 0.85 * dimL, 1.3, 5);
      }
      if (tail < 0.999) dot(ctx, lerp(X0, X1, i1 / N), w.y - w.path[i1], 3, w.col, dimL * (1 - tail), 5);
      // the next walk's starting dot fades in so the loop closes
      if (tail > 0) dot(ctx, X0, w.y - w.path[0], 3, w.col, ease(seg(t, 13.0, 13.95)), 5);
    });

    // the lens: spread grows like time^H
    if (lens > 0.003) {
      const [cx, cy] = LENS, R = LR * (0.92 + 0.08 * lens);
      ctx.save();
      ctx.globalAlpha = lens;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU);
      const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, R);
      g.addColorStop(0, 'rgba(12,10,8,0.94)'); g.addColorStop(1, 'rgba(20,13,9,0.9)');
      ctx.fillStyle = g; ctx.fill();
      ctx.clip();
      const ox = cx - R + 34, ex = cx + R - 82, oy = cy + 8, c = 26;
      const sweep = easeOut(seg(t, 7.2, 10.0));
      line(ctx, seg2(ox, oy, ex, oy), C.muted, 0.3, 1, 0);
      WALKERS.forEach((w) => {
        const up = [], dn = [];
        for (let i = 0; i <= 60 * sweep; i++) {
          const u = (i / 60) * 4, x = lerp(ox, ex, i / 60), s = c * u ** w.h;
          up.push([x, oy - s]); dn.push([x, oy + s]);
        }
        if (up.length < 2) return;
        line(ctx, M.poly(up), w.col, 0.9, 1.5, 6);
        line(ctx, M.poly(dn), w.col, 0.9, 1.5, 6);
        const last = up[up.length - 1];
        if (sweep > 0.95) label(ctx, `H ${w.h}`, last[0] + 7, last[1], { a: seg(t, 9.6, 10.2), color: w.col, size: 10 });
      });
      label(ctx, 'TIME →', ex, oy + 14, { a: 0.6, align: 'right', color: C.muted, size: 9 });
      label(ctx, '↕ SPREAD', ox + 2, oy - 64, { a: 0.6, color: C.muted, size: 9 });
      ctx.restore();
      // rim and handle
      line(ctx, (c2) => c2.arc(cx, cy, R, 0, TAU), C.ink, 0.55 * lens, 1.6, 10);
      const ha = Math.PI * 0.27;
      line(ctx, seg2(cx + Math.cos(ha) * R, cy + Math.sin(ha) * R, cx + Math.cos(ha) * (R + 46), cy + Math.sin(ha) * (R + 46)), C.ink, 0.5 * lens, 4, 6);
    }

    captions(ctx, t, [
      [0.3, 3.4, 'Three random walkers with different memories'],
      [3.6, 6.6, 'Stubborn steps tend to continue; contrarian steps turn back'],
      [6.9, 12.4, 'Through the lens: how fast each one wanders off with time'],
    ]);
  }

  M.scene({ id: 'memory', dur: D, poster: 10.6, seed: 43, init, draw });
})();
