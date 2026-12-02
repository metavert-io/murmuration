// 5. currents: wallet x token threads; machines set aside; wallets shared by two tokens fold into one current.
(function () {
  const { C, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const D = 14, WX = 210, TX = 600;
  const SYMS = ['BOME', 'JUP', 'PUMP', 'RAY', 'WIF', 'ORE'];
  const tokY = SYMS.map((_, i) => 104 + i * 56);
  // wallet -> tokens it traded. index 6 is the machine.
  const TRADES = [[0, 2], [1], [0, 2], [1, 4], [3], [3, 5], [0, 1, 2, 3, 4, 5], [0, 2], [4], [1, 4], [3, 5], [2]];
  const MACH = 6;
  const walY = TRADES.map((_, i) => 92 + i * 27.5);
  const arcs = {}; // "a:b" -> wallets folding into it
  let fold = [];

  function init() {
    const r = rng(505);
    TRADES.forEach((ts, w) => {
      if (ts.length === 2) { const k = ts.join(':'); (arcs[k] = arcs[k] || []).push(w); }
    });
    fold = TRADES.map(() => r.range(0, 1.2));
  }

  // quarter-circle-ish control point: the corner of the arc's bounding box on the token's side
  function arcGeom(a, b) {
    const ya = tokY[a], yb = tokY[b], rad = Math.abs(yb - ya) / 2;
    return { rad, mid: (ya + yb) / 2, apex: [TX + rad * 1.15, (ya + yb) / 2] };
  }

  function draw(ctx, t) {
    const reset = 1 - ease(seg(t, 12.0, 13.0));          // everything folded fades out
    const back = ease(seg(t, 12.8, 13.8));               // the starting picture fades back in
    const mGrey = ease(seg(t, 4.0, 5.0));
    const mAway = ease(seg(t, 4.8, 6.4));

    label(ctx, 'WALLETS', WX, 58, { a: 0.75, align: 'center', color: C.muted });
    label(ctx, 'TOKENS', TX, 58, { a: 0.75, align: 'center', color: C.muted });

    // threads and folds
    TRADES.forEach((ts, w) => {
      const draw0 = easeOut(seg(t, 0.6 + w * 0.12, 1.6 + w * 0.12));
      const isPair = ts.length === 2, isMach = w === MACH;
      const f = isPair ? ease(seg(t, 7.2 + fold[w], 8.8 + fold[w])) : 0;
      let wx = WX, wy = walY[w], wa = 1;
      let threadA = draw0 * reset;
      if (isMach) {
        wx = lerp(WX, 92, mAway); wy = lerp(walY[w], 428, mAway);
        threadA *= 1 - mAway;
      } else if (!isPair) {
        threadA *= 1 - ease(seg(t, 7.0, 8.2));
        wa = 1 - 0.65 * ease(seg(t, 7.0, 8.2));
      }
      let g = null;
      if (isPair) {
        g = arcGeom(ts[0], ts[1]);
        wx = lerp(WX, g.apex[0], f); wy = lerp(walY[w], g.apex[1], f);
      }
      ts.forEach((k) => {
        const ty = tokY[k];
        const c0 = [lerp(WX, TX, 0.55), ty];
        const c1 = isPair ? [TX + g.rad * 1.15, ty] : c0;
        const cx = lerp(c0[0], c1[0], f), cy = lerp(c0[1], c1[1], f);
        const col = isMach ? mix(C.copper, C.muted, mGrey) : mix(mix(C.ink, C.muted, 0.35), C.blue, f);
        const a = threadA * (isMach ? 0.7 - 0.35 * mGrey : 0.42 + 0.4 * f);
        // draw only the first part while the thread is being laid down
        const n = 24, pts = [];
        for (let i = 0; i <= n * Math.min(1, draw0); i++) {
          const u = i / n;
          pts.push([(1 - u) ** 2 * wx + 2 * (1 - u) * u * cx + u * u * TX, (1 - u) ** 2 * wy + 2 * (1 - u) * u * cy + u * u * ty]);
        }
        if (pts.length > 1) line(ctx, M.poly(pts), col, a, isPair ? 1 + 0.6 * f : 1, isPair ? 3 + 5 * f : 2);
      });
      // the wallet dot (shrinks into the current as it folds)
      const col = isMach ? mix(C.copper, C.muted, mGrey) : mix(C.ink, C.muted, 0.2);
      const alpha = wa * (1 - f * 0.85) * reset;
      dot(ctx, wx, wy, isMach ? 3.6 : 2.6, col, alpha * (isMach ? 1 - 0.5 * mGrey : 0.9), 4);
      if (t >= 12.6) dot(ctx, WX, walY[w], isMach ? 3.6 : 2.6, isMach ? C.copper : mix(C.ink, C.muted, 0.2), back * (isMach ? 1 : 0.9), 4);
    });

    // the machine, set aside
    label(ctx, 'MACHINE · TRADES EVERYTHING', 108, 428, { a: win(t, 5.6, 12.2, 0.6) * 0.8, color: C.muted, size: 10 });

    // finished currents: one arc per pair, as thick as the wallets it carries
    Object.entries(arcs).forEach(([k, ws]) => {
      const [a, b] = k.split(':').map(Number);
      const g = arcGeom(a, b);
      const done = ease(seg(t, 9.0, 10.0)) * reset;
      if (done <= 0) return;
      line(ctx, (c) => { c.moveTo(TX, tokY[a]); c.quadraticCurveTo(g.apex[0], tokY[a], g.apex[0], g.apex[1]); c.quadraticCurveTo(g.apex[0], tokY[b], TX, tokY[b]); },
        C.blue, done * 0.9, 1 + ws.length * 1.3, 10);
      label(ctx, `${ws.length} SHARED`, g.apex[0] + 14, g.apex[1], { a: done * win(t, 9.4, 11.8, 0.5) * 0.9, color: C.blue, size: 10 });
    });

    // token stars and names
    tokY.forEach((y, i) => {
      dot(ctx, TX, y, 4.2, mix(C.ink, C.gold, 0.55), 1, 5);
      label(ctx, SYMS[i], TX - 12, y - 13, { a: 0.85, align: 'right', color: C.gold, size: 10 });
    });

    captions(ctx, t, [
      [0.3, 3.7, 'Each thread is a wallet trading a token'],
      [4.0, 6.9, 'A wallet that trades almost everything is set aside'],
      [7.2, 11.8, 'Wallets shared by two tokens fold into one current'],
    ]);
  }

  M.scene({ id: 'currents', dur: D, poster: 10.4, seed: 17, init, draw });
})();
