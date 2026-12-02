// 8. shape: Takens delay embedding. x(t), x(t-τ), x(t-2τ) as three axes; rhythm loops, noise tangles.
(function () {
  const { C, TAU, clamp, lerp, seg, ease, win, rng, mix, glow, dot, line, seg2, label, captions, project, arrowHead } = M;
  const D = 14, SPEED = (TAU * 6) / D, TAUD = Math.PI / 2, WIN = 6.2;
  const LX0 = 60, LX1 = 380, PXR = (LX1 - LX0) / WIN, AMP = 26;
  const ROWS = [150, 236, 322], COLS = [C.gold, C.copper, C.aqua], NAMES = ['now', 'τ ago', '2τ ago'];
  const cam = { cx: 690, cy: 232, scale: 78, dist: 6, pitch: 0.42, yaw: 0.6 };
  let noise = [];
  const NS = 40; // noise samples per radian

  function init() {
    const r = rng(808);
    const n = Math.ceil(SPEED * D * NS) + 2;
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) { a = 0.93 * a + r.normal() * 0.37; b = 0.6 * b + a * 0.4; noise.push(b); }
    const sd = Math.sqrt(noise.reduce((s, x) => s + x * x, 0) / n);
    noise = noise.map((x) => x / sd * 0.75);
  }
  const rhythm = (s) => Math.sin(s) + 0.45 * Math.sin(2 * s + 1.1);
  const P = SPEED * D; // signal-time of one loop; everything is periodic in it
  const noiseAt = (s) => { const f = (((s % P) + P) % P) * NS, i = Math.max(0, Math.floor(f)), u = f - i; return lerp(noise[i] || 0, noise[i + 1] || 0, u); };
  // how noisy the signal is at signal-time s (it is noisy between ~9 and ~13 s)
  const mAt = (s) => { const t = ((s / SPEED) % D + D) % D; return ease(seg(t, 8.7, 9.6)) * (1 - ease(seg(t, 12.6, 13.6))); };
  const sig = (s) => lerp(rhythm(s), noiseAt(s), mAt(s));

  function draw(ctx, t) {
    const s = SPEED * t;
    const copies = ease(seg(t, 2.4, 3.9)) * (1 - ease(seg(t, 12.9, 13.9)));
    const space = win(t, 3.9, 13.4, 0.8);
    cam.yaw = 0.55 + 0.1 * t;

    // three delayed copies
    for (let k = 2; k >= 0; k--) {
      const a = k === 0 ? 1 : copies;
      if (a <= 0.003) continue;
      const y0 = lerp(ROWS[0], ROWS[k], k ? copies : 1);
      const shift = k * TAUD * PXR * (k ? copies : 1);
      const pts = [];
      for (let i = 0; i <= 120; i++) {
        const x = lerp(LX0, LX1, i / 120);
        const sigma = s - (LX1 - x) / PXR - (k * TAUD * (k ? copies : 1));
        if (x < LX0 + 0) continue;
        pts.push([x, y0 - AMP * sig(sigma)]);
      }
      line(ctx, M.poly(pts), COLS[k], 0.75 * a, 1.4, 6);
      label(ctx, NAMES[k], LX0 - 8, y0, { a: 0.8 * a * (k ? 1 : win(t, 0, 99, 0.01)), align: 'right', color: COLS[k], size: 10 });
      // the reading under the cursor
      const val = sig(s - k * TAUD);
      dot(ctx, LX1, y0 - AMP * val, 3, COLS[k], a * (k === 0 ? 1 : copies), 4);
      if (k && copies > 0.02 && copies < 1) label(ctx, k === 1 ? '+τ' : '+2τ', LX0 + shift / 2 + 20, y0 - 34, { a: Math.sin(Math.PI * copies), color: COLS[k], size: 10 });
    }
    line(ctx, seg2(LX1, 108, LX1, 360), C.muted, 0.3 + 0.2 * copies, 1, 0, [2, 4]);

    if (space > 0.003) {
      // axes
      const ax = [[1.6, 0, 0], [0, 1.6, 0], [0, 0, 1.6]];
      const o = project([0, 0, 0], cam);
      ax.forEach((v, k) => {
        const e = project(v, cam), b = project(v.map((x) => -x), cam);
        line(ctx, seg2(b[0], b[1], e[0], e[1]), COLS[k], 0.35 * space, 1, 0);
        label(ctx, NAMES[k], e[0] + 6, e[1] - 8, { a: 0.75 * space, color: COLS[k], size: 10 });
      });
      // trail: older points fade
      const sStart = SPEED * 4.3;
      const mem = SPEED * 5.5;
      const pts = [];
      for (let q = Math.max(sStart, s - mem); q <= s; q += 0.04) pts.push([q, project([sig(q), sig(q - TAUD), sig(q - 2 * TAUD)].map((x) => x * 1.05), cam)]);
      for (let i = 1; i < pts.length; i++) {
        const age = (s - pts[i][0]) / mem;
        const col = mix(C.gold, C.copper, mAt(pts[i][0]));
        const p0 = pts[i - 1][1], p1 = pts[i][1];
        line(ctx, seg2(p0[0], p0[1], p1[0], p1[1]), col, space * 0.85 * (1 - age) ** 1.2, 1.5, 5);
      }
      if (s >= sStart) {
        const h = project([sig(s), sig(s - TAUD), sig(s - 2 * TAUD)].map((x) => x * 1.05), cam);
        dot(ctx, h[0], h[1], 3.6, C.ink, space, 5);
        // faint ties from the three readings to the point
        const tie = space * 0.18 * copies;
        for (let k = 0; k < 3; k++) line(ctx, seg2(LX1 + 6, ROWS[k] - AMP * sig(s - k * TAUD), h[0], h[1]), COLS[k], tie, 0.8, 0, [2, 5]);
      }
    }

    captions(ctx, t, [
      [0.3, 3.8, 'A price line, wiggling through time'],
      [4.0, 6.7, 'Copies, delayed by τ and 2τ, become three axes'],
      [6.9, 9.0, 'A rhythm unfolds into clean loops'],
      [9.4, 12.8, 'Noise draws a tangle'],
    ]);
  }

  M.scene({ id: 'shape', dur: D, poster: 8.2, seed: 29, init, draw });
})();
