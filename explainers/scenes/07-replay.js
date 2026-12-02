// 7. replay: rolling 72-hour windows, each layout Procrustes-rotated onto the last.
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions, arrowHead } = M;
  const SKY = window.SKY || {};
  const D = 14, N = 22, /* 8 + 7 + 5 + 2 */ CX = 480, CY = 186, TL0 = 120, TL1 = 840, TLY = 436, HOURS = 336, WIN = 72;
  const K = 12, STEP = (HOURS - WIN) / K;
  // step k happens at this time (beat 1: raw jumps, beat 2: aligned glides)
  const stepT = (k) => (k <= 5 ? 0.9 + (k - 1) * 0.9 : 6.0 + (k - 6) * 0.86);
  let base = [], alpha = [], sync = [];

  function init() {
    const r = rng(707);
    // an asymmetric flock (three clumps and two loners) so each turn is easy to see
    const clumps = [[-72, -28, 24, 8], [62, -46, 18, 7], [18, 62, 16, 5]];
    for (const [cx, cy, sp, n] of clumps) for (let k = 0; k < n; k++) base.push({ x: cx + r.normal() * sp, y: cy + r.normal() * sp * 0.8, p: r() * TAU, q: r() * TAU, s: r.range(2.3, 3.2), warm: r() });
    base.push({ x: 118, y: 66, p: 1, q: 2, s: 3, warm: 0.2 }, { x: -122, y: 58, p: 3, q: 1, s: 2.8, warm: 0.8 });
    alpha = [0];
    for (let k = 1; k <= K; k++) alpha.push(r.range(0.7, 2.6) * (r() < 0.5 ? -1 : 1));
    const raw = SKY.sync && SKY.sync.length ? SKY.sync : Array.from({ length: HOURS }, (_, h) => 0.45 + 0.2 * Math.sin(h / 9) + 0.1 * Math.sin(h / 3.1));
    sync = raw;
  }
  const drift = (i, k) => {
    const b = base[i];
    return [b.x + 16 * Math.sin(k * 0.55 + b.p), b.y + 12 * Math.cos(k * 0.45 + b.q)];
  };
  const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const rawPos = (i, k) => rot(drift(i, k), alpha[k]);

  function draw(ctx, t) {
    // where are we along the steps (continuous k)
    let kf = 0;
    for (let k = 1; k <= K; k++) kf += ease(seg(t, stepT(k), stepT(k) + (k <= 5 ? 0.22 : 0.7)));
    const ret = ease(seg(t, 12.2, 13.7)); // glide back to the start
    const aligned = ease(seg(t, 5.3, 5.9)) * (1 - ret);
    const kInt = Math.min(K, Math.floor(kf + 1e-6)), u = kf - kInt;
    const winPos = lerp(kf, 0, ret);

    // timeline with the real synchrony curve
    const xOfH = (h) => lerp(TL0, TL1, h / HOURS);
    const pts = [];
    sync.forEach((v, h) => { if (v != null) pts.push([xOfH(h), TLY - 8 - v * 46]); });
    ctx.save();
    ctx.beginPath(); M.poly(pts)(ctx); ctx.lineTo(pts[pts.length - 1][0], TLY); ctx.lineTo(pts[0][0], TLY); ctx.closePath();
    ctx.fillStyle = M.rgba(C.gold, 0.08); ctx.fill();
    ctx.restore();
    line(ctx, M.poly(pts), C.gold, 0.55, 1.1, 4);
    line(ctx, seg2(TL0, TLY, TL1, TLY), C.muted, 0.45, 1, 0);
    label(ctx, '14 DAYS', TL0, TLY + 16, { a: 0.7, color: C.muted, size: 10 });
    label(ctx, 'SYNCHRONY', TL1, TLY + 16, { a: 0.7, align: 'right', color: C.muted, size: 10 });
    const h0 = winPos * STEP, wx0 = xOfH(h0), wx1 = xOfH(h0 + WIN);
    ctx.save();
    ctx.fillStyle = M.rgba(C.ink, 0.06); ctx.fillRect(wx0, TLY - 62, wx1 - wx0, 62);
    ctx.restore();
    line(ctx, (c) => { c.moveTo(wx0, TLY - 54); c.lineTo(wx0, TLY - 62); c.lineTo(wx1, TLY - 62); c.lineTo(wx1, TLY - 54); }, C.ink, 0.8, 1.2, 4);
    line(ctx, seg2(wx0, TLY - 62, wx0, TLY), C.ink, 0.35, 1, 0);
    line(ctx, seg2(wx1, TLY - 62, wx1, TLY), C.ink, 0.35, 1, 0);
    label(ctx, '72 H', (wx0 + wx1) / 2, TLY - 74, { a: 0.85, align: 'center', color: C.ink, size: 10 });

    // the arrangement
    const kA = kInt, kB = Math.min(K, kInt + 1);
    const turnA = alpha[kB];
    for (let i = 0; i < N; i++) {
      // raw: jump between turned pictures
      const ra = rawPos(i, kA), rb = rawPos(i, kB);
      const rawP = [lerp(ra[0], rb[0], u), lerp(ra[1], rb[1], u)];
      // aligned: glide between drift positions
      const da = drift(i, kA), db = drift(i, kB);
      const alP = [lerp(da[0], db[0], u), lerp(da[1], db[1], u)];
      let p = [lerp(rawP[0], alP[0], aligned), lerp(rawP[1], alP[1], aligned)];
      if (ret > 0) { const end = drift(i, K), start = rawPos(i, 0); p = [lerp(end[0], start[0], ret), lerp(end[1], start[1], ret)]; }
      const b = base[i];
      // ghost of the raw, turned picture while it is rotated home
      if (aligned > 0 && u > 0 && u < 1) {
        const g = rot(drift(i, kB), turnA * (1 - u));
        glow(ctx, CX + g[0], CY + g[1], 2.2, C.aqua, 0.55 * aligned * Math.sin(Math.PI * u), 4);
      }
      const col = mix(mix(C.ink, C.gold, 0.25 + 0.3 * b.warm), C.gold, aligned * 0.6);
      dot(ctx, CX + p[0], CY + p[1], b.s, col, 0.92, 4);
    }
    // rotation arc while snapping
    if (aligned > 0 && u > 0.02 && u < 0.98) {
      const a0 = turnA * (1 - u), rr = 165;
      const st = -0.3, en = st + a0;
      const arcA = aligned * Math.sin(Math.PI * u) * 0.9;
      line(ctx, (c) => c.arc(CX, CY, rr, Math.min(st, en), Math.max(st, en)), C.aqua, arcA, 1.4, 6);
      const ex = CX + rr * Math.cos(st), ey = CY + rr * Math.sin(st);
      arrowHead(ctx, ex, ey, st + (a0 > 0 ? -Math.PI / 2 : Math.PI / 2), 9, C.aqua, arcA);
      label(ctx, `TURN ${Math.round(Math.abs(turnA) * 180 / Math.PI)}°`, CX + 190, CY - 70, { a: arcA, color: C.aqua, size: 10 });
    }
    label(ctx, 'EACH WINDOW, AS COMPUTED', CX, 30, { a: 0.7 * win(t, 0.3, 5.3, 0.5), align: 'center', color: C.muted });
    label(ctx, 'EACH WINDOW, TURNED TO MATCH THE LAST', CX, 30, { a: 0.8 * win(t, 5.7, 12.1, 0.5), align: 'center', color: C.gold });

    captions(ctx, t, [
      [0.3, 5.2, 'Each 72-hour window gives a picture, turned any which way'],
      [5.6, 11.8, 'A rotation lines each one up with the last, so the flock glides'],
    ]);
  }

  M.scene({ id: 'replay', dur: D, poster: 8.9, seed: 23, init, draw });
})();
