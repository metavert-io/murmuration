// 10. gravity: holder concentration as wells in a sheet; winning wallets thread silver between tokens.
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions, project } = M;
  const D = 14, RING = 0.82;
  const cam = { cx: 480, cy: 250, scale: 128, dist: 7, pitch: -0.92, yaw: 0 };
  // tokens: centre, grains, ring radius, wells [dx, dz, mass] (empty = broadly held)
  const TOK = [
    { c: [-1.55, 0], n: 110, r: RING, wells: [], main: true },
    { c: [1.55, 0], n: 110, r: RING, wells: [], main: true, collapse: true },
    { c: [0.25, -1.75], n: 46, r: 0.42, wells: [[0.08, 0.02, 0.6], [-0.15, -0.1, 0.4]] },
    { c: [-0.35, 1.9], n: 46, r: 0.42, wells: [] },
    { c: [3.1, -1.6], n: 46, r: 0.42, wells: [[0, 0, 1]] },
    { c: [-3.0, -1.5], n: 46, r: 0.42, wells: [[0.05, 0.05, 1]] },
  ];
  const THREADS = [[1, 2], [0, 4], [2, 3], [5, 1]];

  function init() {
    const r = rng(1010);
    // the concentrated token: three heavy wells holding 55%, 30% and 15% of supply
    const big = TOK[1];
    const shares = [0.55, 0.3, 0.15];
    let acc = 0;
    big.wells = shares.map((m) => {
      const mid = (acc + m / 2) * TAU + 0.6; acc += m;
      return [Math.cos(mid) * 0.42, Math.sin(mid) * 0.42, m];
    });
    TOK.forEach((tk, ti) => {
      tk.grains = [];
      const cum = []; let a2 = 0; tk.wells.forEach((w) => cum.push((a2 += w[2])));
      for (let i = 0; i < tk.n; i++) {
        const u = (i + 0.5) / tk.n;
        const th = u * TAU + (ti === 1 ? 0.6 : 0) + r.normal() * 0.02;
        const wi = tk.wells.length ? cum.findIndex((c) => u <= c + 1e-9) : -1;
        const w = wi >= 0 ? tk.wells[wi] : null;
        const sp = w ? 0.07 + 0.1 * Math.sqrt(w[2]) : 0;
        tk.grains.push({ th, rr: tk.r + r.normal() * 0.03, w, ox: r.normal() * sp, oz: r.normal() * sp, delay: r.range(0, 1.0), p: r() * TAU });
      }
    });
  }

  // how collapsed token k is at time t (only the right-hand token animates; the small ones are as they are)
  const collapseOf = (k, t) => (k === 1 ? ease(seg(t, 3.8, 6.4)) * (1 - ease(seg(t, 12.4, 13.8))) : TOK[k].wells.length ? 1 : 0);
  const extraA = (t) => win(t, 8.3, 13.2, 0.9);

  function dent(x, z, t) {
    let y = 0;
    TOK.forEach((tk, k) => {
      const vis = tk.main ? 1 : extraA(t);
      if (vis <= 0) return;
      const dx = x - tk.c[0], dz = z - tk.c[1], r2 = dx * dx + dz * dz;
      const col = collapseOf(k, t);
      const rr = Math.sqrt(r2);
      y -= vis * (1 - col) * 0.07 * (tk.r / RING) * Math.exp(-((rr - tk.r) ** 2) / (2 * 0.14 * 0.14));
      for (const [wx, wz, m] of tk.wells) {
        const q = (dx - wx) ** 2 + (dz - wz) ** 2;
        y -= vis * col * 1.5 * m * (tk.main ? 1 : 0.55) * Math.exp(-q / (2 * 0.2 * 0.2));
      }
    });
    return y;
  }

  function draw(ctx, t) {
    const pull = ease(seg(t, 8.0, 9.6)) * (1 - ease(seg(t, 12.3, 13.7)));
    cam.scale = lerp(128, 92, pull);
    cam.cy = lerp(262, 228, pull);
    cam.yaw = 0.06 * Math.sin((TAU * t) / D);
    const P = (x, y, z) => project([x, y, z], cam);

    // the sheet
    const gx = 3.8, gz = 2.7, st = 0.25;
    for (let pass = 0; pass < 2; pass++) {
      for (let a = -gx; a <= gx + 1e-6; a += st) {
        if (pass === 1 && Math.abs(a) > gz) continue;
        const pts = [];
        for (let b = -(pass ? gx : gz); b <= (pass ? gx : gz) + 1e-6; b += 0.1) {
          const x = pass ? b : a, z = pass ? a : b;
          const p = P(x, dent(x, z, t), z);
          pts.push(p);
        }
        // fade the sheet towards its edges
        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1], p1 = pts[i];
          const fx = pass ? lerp(-gx, gx, i / (pts.length - 1)) : a, fz = pass ? a : lerp(-gz, gz, i / (pts.length - 1));
          const edge = clamp(1 - Math.hypot(fx / gx, fz / gz) ** 2.2);
          const depth = clamp(-dent(fx, fz, t) * 2);
          ctx.strokeStyle = M.rgba(mix(C.muted, C.copper, depth), (0.09 + 0.25 * depth) * edge);
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
        }
      }
    }

    // grains and wells
    TOK.forEach((tk, k) => {
      const vis = tk.main ? 1 : extraA(t);
      if (vis <= 0.003) return;
      const col = collapseOf(k, t);
      for (const w of tk.wells) {
        const x = tk.c[0] + w[0], z = tk.c[1] + w[1];
        const p = P(x, dent(x, z, t), z);
        glow(ctx, p[0], p[1], 13 * Math.sqrt(w[2]) * p[2] * (tk.main ? 1 : 0.7), C.ember, 0.7 * col * vis, 6);
        glow(ctx, p[0], p[1], 5 * Math.sqrt(w[2]) * p[2], C.copper, 0.45 * col * vis, 4);
      }
      tk.grains.forEach((g) => {
        let x = tk.c[0] + Math.cos(g.th) * g.rr, z = tk.c[1] + Math.sin(g.th) * g.rr;
        if (g.w) {
          const c = k === 1 ? ease(seg(t, 3.8 + g.delay, 5.4 + g.delay)) * (1 - ease(seg(t, 12.4 + g.delay * 0.3, 13.6 + g.delay * 0.3))) : 1;
          x = lerp(x, tk.c[0] + g.w[0] + g.ox, c); z = lerp(z, tk.c[1] + g.w[1] + g.oz, c);
        }
        const p = P(x, dent(x, z, t) + 0.02, z);
        const heat = g.w ? col : 0;
        dot(ctx, p[0], p[1], 1.5 * p[2], mix(mix(C.ink, C.gold, 0.4), C.copper, heat * 0.7), 0.85 * vis, 3);
      });
    });

    // labels for the two main tokens
    const la = win(t, 4.8, 8.2, 0.6);
    const pl = P(-1.55, 0, -1.05), pr = P(1.55, 0, -1.05);
    label(ctx, 'BROADLY HELD', pl[0], pl[1] - 14, { a: la * 0.85, align: 'center', color: C.gold });
    label(ctx, 'A FEW WALLETS HOLD MOST', pr[0], pr[1] - 14, { a: la * 0.85, align: 'center', color: C.copper });

    // silver threads from winning wallets
    const th = win(t, 9.4, 13.0, 0.8);
    if (th > 0) THREADS.forEach(([a, b], i) => {
      const A = TOK[a].c, B = TOK[b].c;
      const grow = easeOut(seg(t, 9.4 + i * 0.35, 10.6 + i * 0.35));
      const pts = [];
      for (let u = 0; u <= grow + 1e-6; u += 0.025) {
        const x = lerp(A[0], B[0], u), z = lerp(A[1], B[1], u);
        pts.push(P(x, 1.1 * Math.sin(Math.PI * u) + dent(x, z, t) * (1 - Math.sin(Math.PI * u)), z));
      }
      if (pts.length > 1) line(ctx, M.poly(pts), C.silver, th * 0.75, 1.2, 8);
      const u = (t * 0.32 + i * 0.29) % 1;
      if (u < grow) {
        const x = lerp(A[0], B[0], u), z = lerp(A[1], B[1], u);
        const p = P(x, 1.1 * Math.sin(Math.PI * u) + dent(x, z, t) * (1 - Math.sin(Math.PI * u)), z);
        dot(ctx, p[0], p[1], 2.2, C.silver, th, 4);
      }
      if (i === 1 && pts.length > 20) label(ctx, 'WINNING WALLETS', pts[20][0], pts[20][1] - 18, { a: th * win(t, 10.4, 12.8, 0.6) * 0.9, color: C.silver, align: 'center' });
    });

    captions(ctx, t, [
      [0.3, 3.7, "A token's supply, as a ring of grains"],
      [4.0, 8.3, 'When a few wallets hold most, it falls into heavy wells'],
      [8.7, 12.6, 'Winning wallets thread silver between distant tokens'],
    ]);
  }

  M.scene({ id: 'gravity', dur: D, poster: 7.4, seed: 37, init, draw });
})();
