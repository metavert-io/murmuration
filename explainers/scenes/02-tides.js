// 2. tides: after the market mode is removed, a second eigenvector splits the flock into two shores.
(function () {
  const { C, TAU, lerp, seg, ease, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const SKY = window.SKY || {};
  const D = 13, N = 34, X0 = 130, X1 = 830, BASEY = 236, BARY = 388;
  const pos = (SKY.tidePos && SKY.tidePos.length ? SKY.tidePos : ['TSLA', 'SPY', 'SPCX']).slice(0, 3);
  const neg = (SKY.tideNeg && SKY.tideNeg.length ? SKY.tideNeg : ['cbBTC', 'xBTC', 'RIV']).slice(-3).reverse();
  let toks = [], water = null;

  function init() {
    const r = rng(202);
    for (let i = 0; i < N; i++) {
      const x = lerp(X0, X1, i / (N - 1)) + r.normal() * 4;
      const v = Math.max(-1, Math.min(1, 1.05 * Math.tanh((480 - x) / 120) + r.normal() * 0.16));
      toks.push({ x, v, lag: r.normal() * 0.12, j: r.normal() * 4, p: r() * TAU, s: r.range(2.2, 3.4) });
    }
  }

  // Catmull-Rom through points, as a path builder.
  const spline = (pts) => (c) => {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      c.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
  };

  function draw(ctx, t) {
    const w = (TAU * 3 * t) / D; // three swells per loop
    const mA = 1 - ease(seg(t, 3.4, 5.0)) + ease(seg(t, 11.2, 12.8));
    const tA = ease(seg(t, 4.4, 6.0)) * (1 - ease(seg(t, 11.0, 12.6)));
    const bars = win(t, 8.4, 11.6, 0.7);

    const pts = toks.map((k) => {
      const y = BASEY + k.j * 0.5 + mA * 26 * Math.sin(w + k.lag) + tA * k.v * 42 * Math.sin(w + 0.4);
      return [k.x, y];
    });

    // water under the surface, fading out at both ends
    if (!water) { water = document.createElement('canvas'); water.width = M.W; water.height = M.H; }
    const wg = water.getContext('2d');
    wg.globalCompositeOperation = 'source-over';
    wg.clearRect(0, 0, M.W, M.H);
    wg.beginPath(); spline(pts)(wg);
    wg.lineTo(pts[N - 1][0], BASEY + 110); wg.lineTo(pts[0][0], BASEY + 110); wg.closePath();
    const g = wg.createLinearGradient(0, BASEY - 40, 0, BASEY + 110);
    g.addColorStop(0, M.rgba(C.blue, 0.08)); g.addColorStop(1, M.rgba(C.blue, 0));
    wg.fillStyle = g; wg.fill();
    wg.globalCompositeOperation = 'destination-in';
    const hg = wg.createLinearGradient(X0, 0, X1, 0);
    hg.addColorStop(0, 'rgba(0,0,0,0)'); hg.addColorStop(0.18, 'rgba(0,0,0,1)'); hg.addColorStop(0.82, 'rgba(0,0,0,1)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
    wg.fillStyle = hg; wg.fillRect(0, 0, M.W, M.H);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(water, 0, 0); ctx.restore();
    line(ctx, spline(pts), mix(C.gold, C.blue, tA * 0.6), 0.45, 1.2, 8);

    // the shared motion lifting out and away
    const lift = seg(t, 3.3, 5.6);
    if (lift > 0 && lift < 1) {
      const a = Math.sin(Math.PI * lift) * 0.8;
      const yy = BASEY - 40 - ease(lift) * 90;
      const wave = [];
      for (let x = X0; x <= X1; x += 6) wave.push([x, yy + 26 * Math.sin(w) * (1 - lift) + 6 * Math.sin(x / 40 + w)]);
      line(ctx, M.poly(wave), C.gold, a * 0.7, 1.4, 10);
      label(ctx, 'SHARED MOTION', 480, yy - 22, { a, align: 'center', color: C.gold });
    }
    label(ctx, 'EVERY TOKEN TOGETHER', 480, BASEY - 96, { a: win(t, 0.6, 3.6, 0.6) * 0.8, align: 'center', color: C.gold });

    // tokens
    toks.forEach((k, i) => {
      const [x, y] = pts[i];
      const side = k.v > 0 ? C.copper : C.aqua;
      const col = mix(mix(C.ink, C.gold, 0.4), side, tA * Math.min(1, Math.abs(k.v) * 1.3));
      glow(ctx, x, y, k.s, side, 0.6 * tA * Math.min(1, Math.abs(k.v) * 1.3), 7);
      dot(ctx, x, y, k.s, col, 0.92, 4.5);
    });

    // shore names
    const sa = win(t, 5.6, 11.4, 0.7);
    label(ctx, 'ONE SHORE', 200, 122, { a: sa, align: 'center', color: C.copper, weight: 500 });
    label(ctx, pos.join(' · '), 200, 140, { a: sa * 0.75, align: 'center', color: C.copper, size: 10 });
    label(ctx, 'THE OTHER', 760, 122, { a: sa, align: 'center', color: C.aqua, weight: 500 });
    label(ctx, neg.join(' · '), 760, 140, { a: sa * 0.75, align: 'center', color: C.aqua, size: 10 });

    // the eigenvector: each token's pull toward one shore or the other
    if (bars > 0) {
      line(ctx, seg2(X0 - 16, BARY, X1 + 16, BARY), C.muted, bars * 0.5, 1, 0);
      toks.forEach((k, i) => {
        const grow = ease(seg(t, 8.5 + i * 0.03, 9.4 + i * 0.03));
        const h = -k.v * 44 * grow;
        const col = k.v > 0 ? C.copper : C.aqua;
        line(ctx, seg2(k.x, BARY, k.x, BARY + h), col, bars * 0.85, 2.2, 6);
        glow(ctx, k.x, BARY + h, 1.6, col, bars * 0.9, 3);
      });
      label(ctx, '+', X0 - 30, BARY - 30, { a: bars * 0.8, align: 'center', color: C.copper, size: 13 });
      label(ctx, '−', X1 + 30, BARY + 30, { a: bars * 0.8, align: 'center', color: C.aqua, size: 13 });
    }

    captions(ctx, t, [
      [0.3, 3.8, 'First, set aside what every token does together'],
      [4.6, 8.3, 'What is left: two shores, swaying against each other'],
      [8.6, 11.8, 'Each token leans toward one shore or the other'],
    ]);
  }

  M.scene({ id: 'tides', dur: D, poster: 7.6, seed: 5, init, draw });
})();
