// 3. sky-layout: a table of likeness becomes positions (springs / MDS), then radius by market-following.
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions, project } = M;
  const D = 14, N = 24, CELL = 9;
  const MX = 480 - (N * CELL) / 2, MY = 112;
  const cam = { cx: 480, cy: 236, scale: 150, dist: 4.2, pitch: 0.38, yaw: 0 };
  let nodes = [], sim = [], springs = [];

  function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
  function init() {
    const r = rng(303);
    const centres = [[1, 0.2, 0.3], [-0.8, 0.5, -0.4], [0.1, -0.7, -0.9], [-0.3, -0.2, 1]].map(norm);
    for (let i = 0; i < N; i++) {
      const c = centres[Math.floor((i * centres.length) / N)];
      const d = norm(c.map((x) => x + r.normal() * 0.32));
      const r0 = r.range(0.85, 1.1);
      const beta = clamp(0.15 + r() * 0.85 + (i % 5 === 0 ? -0.5 : 0), 0.02, 0.97);
      nodes.push({ d, r0, beta, delay: r.range(0, 0.7), s: r.range(2.3, 3.2) });
    }
    for (let i = 0; i < N; i++) {
      sim.push([]);
      for (let j = 0; j < N; j++) {
        const q = nodes[i].d.reduce((s, x, k) => s + (x - nodes[j].d[k]) ** 2, 0);
        sim[i].push(Math.exp(-q / 0.45));
      }
    }
    // springs to each node's three most alike neighbours
    const seen = new Set();
    for (let i = 0; i < N; i++) {
      const order = [...Array(N).keys()].filter((j) => j !== i).sort((a, b) => sim[i][b] - sim[i][a]).slice(0, 3);
      for (const j of order) { const k = Math.min(i, j) + ':' + Math.max(i, j); if (!seen.has(k)) { seen.add(k); springs.push([i, j]); } }
    }
  }

  // Damped spring response: 0 -> 1 with a little overshoot.
  const spring = (u) => (u <= 0 ? 0 : 1 - Math.exp(-4.2 * u) * Math.cos(7.5 * u));

  function draw(ctx, t) {
    const matA = 1 - ease(seg(t, 3.0, 4.3)) + ease(seg(t, 12.5, 13.7));
    const nodeA = ease(seg(t, 3.4, 4.2)) * (1 - ease(seg(t, 12.2, 13.2)));
    const radial = ease(seg(t, 8.8, 10.6));
    cam.yaw = 0.5 + 0.12 * (t - 4) - 0.6 * ease(seg(t, 3, 13));

    // the table of likeness
    if (matA > 0.003) {
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const v = sim[i][j];
        const a = matA * (i === j ? 0.9 : 0.12 + 0.75 * v * v);
        ctx.fillStyle = M.rgba(mix(C.ember, C.gold, v), a);
        ctx.fillRect(MX + j * CELL + 0.5, MY + i * CELL + 0.5, CELL - 1, CELL - 1);
      }
      label(ctx, 'HOW ALIKE EACH PAIR MOVES', 480, MY - 18, { a: matA * 0.85, align: 'center', color: C.gold });
      label(ctx, 'alike', MX + N * CELL + 14, MY + 8, { a: matA * 0.7, color: C.gold, size: 10 });
      label(ctx, 'unlike', MX + N * CELL + 14, MY + N * CELL - 8, { a: matA * 0.7, color: C.ember, size: 10 });
    }

    // nodes: born on the table's diagonal, then sprung into place
    const scr = nodes.map((n, i) => {
      const rr = lerp(n.r0, 0.22 + 1.05 * (1 - n.beta), radial);
      const p = project(n.d.map((x) => x * rr), cam);
      const u = spring((t - 4.1 - n.delay) / 1.6);
      const dx = MX + i * CELL + CELL / 2, dy = MY + i * CELL + CELL / 2;
      return [lerp(dx, p[0], u), lerp(dy, p[1], u), p[2], u];
    });

    // core and rim
    const ring = win(t, 9.0, 12.4, 0.7);
    if (ring > 0) {
      glow(ctx, cam.cx, cam.cy, 22, C.gold, 0.35 * ring, 5);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.setLineDash([3, 6]);
      ctx.strokeStyle = M.rgba(C.aqua, 0.4 * ring);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(cam.cx, cam.cy, 196, 150, 0, 0, TAU); ctx.stroke();
      ctx.restore();
      line(ctx, seg2(cam.cx - 236, cam.cy + 150, cam.cx - 18, cam.cy + 8), C.gold, ring * 0.45, 1, 0, [2, 4]);
      label(ctx, 'CORE · FOLLOWS THE MARKET', cam.cx - 240, cam.cy + 162, { a: ring * 0.85, align: 'center', color: C.gold, size: 10 });
      label(ctx, 'RIM · LONERS', cam.cx + 200, cam.cy - 150, { a: ring * 0.85, color: C.aqua, size: 10 });
    }

    // springs: bright while stretched, faint once settled
    for (const [i, j] of springs) {
      const a = scr[i], b = scr[j];
      const settle = Math.min(a[3], b[3]);
      const tension = clamp(Math.abs(1 - settle) * 1.4 + Math.abs(Math.sin(Math.min(a[3], 1) * Math.PI)) * 0.2);
      const al = nodeA * (0.16 + 0.5 * tension) * (1 - 0.6 * radial);
      line(ctx, seg2(a[0], a[1], b[0], b[1]), mix(C.gold, C.ink, tension), al, 1, 4);
    }
    // nearer nodes drawn last
    const order = [...Array(N).keys()].sort((a, b) => scr[b][2] - scr[a][2]);
    for (const i of order) {
      const n = nodes[i], [x, y, s] = scr[i];
      const col = mix(mix(C.ink, C.gold, 0.5), n.beta > 0.5 ? C.gold : C.aqua, radial * (n.beta > 0.5 ? 0.6 : 1));
      dot(ctx, x, y, n.s * (0.75 + 0.35 * s), col, nodeA * (0.6 + 0.4 * s), 4);
    }

    captions(ctx, t, [
      [0.3, 3.7, 'Start from how alike every pair of tokens moves'],
      [4.2, 8.6, 'Springs pull alike tokens close, and the sky settles'],
      [9.0, 12.4, 'Market followers sink to the core; loners drift to the rim'],
    ]);
  }

  M.scene({ id: 'sky-layout', dur: D, poster: 10.8, seed: 9, init, draw });
})();
