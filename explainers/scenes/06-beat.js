// 6. beat: each swell's Hilbert phase as a dot on a circle; Kuramoto R as an arrow.
(function () {
  const { C, TAU, lerp, seg, ease, win, rng, mix, glow, dot, line, seg2, label, captions, arrowHead } = M;
  const D = 12, N = 7, X0 = 70, X1 = 400, CX = 680, CY = 236, RAD = 118, HIST = 3;
  const COLS = [C.gold, C.copper, C.aqua, C.blue, C.ink, '#d98a5a', '#e2c48a'];
  const w = (TAU * 4) / D;
  let theta = [];

  function init() {
    const r = rng(606);
    theta = Array.from({ length: N }, (_, i) => -Math.PI + (TAU * (i + 0.5)) / N + r.normal() * 0.2);
  }
  const spread = (t) => {
    t = ((t % D) + D) % D;
    return 1 - 0.9 * ease(seg(t, 3.4, 6.0)) + 0.9 * ease(seg(t, 7.8, 10.2));
  };
  const phase = (i, t) => w * t + spread(t) * theta[i];

  function draw(ctx, t) {
    const sy = (i) => 112 + i * 42;
    label(ctx, 'SLOW PRICE SWELLS', X0, 72, { a: 0.75, color: C.muted });
    label(ctx, 'NOW', X1, 72, { a: 0.6, align: 'center', color: C.muted, size: 10 });
    line(ctx, seg2(X1, 86, X1, 392), C.muted, 0.25, 1, 0, [2, 4]);

    // swells: the last few seconds of each token, scrolling left
    for (let i = 0; i < N; i++) {
      const pts = [];
      for (let k = 0; k <= 90; k++) {
        const tau = t - HIST + (HIST * k) / 90;
        pts.push([lerp(X0, X1, k / 90), sy(i) - 13 * Math.sin(phase(i, tau))]);
      }
      line(ctx, M.poly(pts), COLS[i], 0.55, 1.3, 5);
      const ph = phase(i, t);
      dot(ctx, X1, sy(i) - 13 * Math.sin(ph), 2.6, COLS[i], 0.95, 4);
    }

    // the clock
    ctx.save();
    ctx.strokeStyle = M.rgba(C.muted, 0.35); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(CX, CY, RAD, 0, TAU); ctx.stroke();
    const chance = Math.sqrt(Math.PI / (4 * N)) * RAD;
    ctx.setLineDash([2, 4]); ctx.strokeStyle = M.rgba(C.muted, 0.45);
    ctx.beginPath(); ctx.arc(CX, CY, chance, 0, TAU); ctx.stroke();
    ctx.restore();
    label(ctx, 'CHANCE', CX, CY + chance + 12, { a: 0.6, align: 'center', color: C.muted, size: 9 });
    label(ctx, 'PHASE', CX, CY - RAD - 22, { a: 0.75, align: 'center', color: C.muted });

    let sx = 0, syy = 0;
    for (let i = 0; i < N; i++) {
      const ph = phase(i, t);
      sx += Math.cos(ph); syy += Math.sin(ph);
      const x = CX + RAD * Math.cos(ph), y = CY - RAD * Math.sin(ph);
      const blink = 0.55 + 0.45 * Math.max(0, Math.sin(ph)); // lights pulse on their phase
      glow(ctx, x, y, 3.2, COLS[i], 0.5 * blink, 7);
      dot(ctx, x, y, 3.6, COLS[i], 0.6 + 0.4 * blink, 4);
    }
    const R = Math.hypot(sx, syy) / N, ang = Math.atan2(syy, sx);
    const ex = CX + R * RAD * Math.cos(ang), ey = CY - R * RAD * Math.sin(ang);
    line(ctx, seg2(CX, CY, ex, ey), C.gold, 0.95, 2.6, 12);
    arrowHead(ctx, ex, ey, Math.atan2(ey - CY, ex - CX), 3 + 9 * Math.min(1, R * 2.5), C.gold, 0.95);
    glow(ctx, CX, CY, 3, C.gold, 0.8, 4);
    label(ctx, `R = ${R.toFixed(2)}`, CX, CY + RAD + 30, { a: 0.95, align: 'center', color: C.gold, size: 12, weight: 500 });
    const inStep = M.smooth((R - 0.4) / 0.3);
    label(ctx, 'IN STEP', CX, CY + RAD + 48, { a: 0.75 * inStep, align: 'center', color: C.gold, size: 10 });
    label(ctx, 'SCATTERED', CX, CY + RAD + 48, { a: 0.7 * (1 - inStep), align: 'center', color: C.muted, size: 10 });

    captions(ctx, t, [
      [0.3, 3.6, "Each token's slow swell becomes a dot circling a clock"],
      [4.0, 7.7, 'In step, they bunch up and the arrow grows long'],
      [8.1, 11.5, 'Out of step, they scatter and it shrinks'],
    ]);
  }

  M.scene({ id: 'beat', dur: D, poster: 6.6, seed: 19, init, draw });
})();
