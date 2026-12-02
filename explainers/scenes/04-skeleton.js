// 4. skeleton: Kruskal's minimum spanning tree, shortest links first, loops skipped.
(function () {
  const { C, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions } = M;
  const D = 13, N = 22, T0 = 2.3, T1 = 9.6;
  let nodes = [], cand = [], steps = [], joinTime = [];

  function init() {
    const r = rng(404);
    while (nodes.length < N) {
      const x = r.range(150, 810), y = r.range(92, 384);
      if (nodes.every((n) => Math.hypot(n.x - x, n.y - y) > 72)) nodes.push({ x, y, s: r.range(2.4, 3.4) });
    }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
      if (d < 200) cand.push({ i, j, d });
    }
    cand.sort((a, b) => a.d - b.d);
    const parent = [...Array(N).keys()];
    const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    let accepted = 0;
    for (const e of cand) {
      if (accepted === N - 1) break;
      const a = find(e.i), b = find(e.j);
      e.ok = a !== b;
      if (e.ok) { parent[a] = b; accepted++; }
      steps.push(e);
    }
    const dt = (T1 - T0) / steps.length;
    joinTime = Array(N).fill(Infinity);
    let firstSkip = null, n = 0;
    steps.forEach((e, k) => {
      e.t = T0 + k * dt;
      if (e.ok) { e.n = ++n; joinTime[e.i] = Math.min(joinTime[e.i], e.t); joinTime[e.j] = Math.min(joinTime[e.j], e.t); }
      else if (!firstSkip && e.t > 6.6) firstSkip = e;
    });
    if (firstSkip) firstSkip.labelled = true;
  }

  function draw(ctx, t) {
    const fadeTree = 1 - ease(seg(t, 11.8, 12.9));
    const faint = 0.11 * (1 - 0.6 * win(t, 9.8, 12.2, 0.8));
    for (const e of cand) {
      const a = nodes[e.i], b = nodes[e.j];
      line(ctx, seg2(a.x, a.y, b.x, b.y), C.ink, faint * (1 - 0.5 * e.d / 200), 0.8, 0);
    }
    let count = 0;
    for (const e of steps) {
      const a = nodes[e.i], b = nodes[e.j];
      const u = seg(t, e.t, e.t + 0.32);
      if (u <= 0) continue;
      if (e.ok) {
        count++;
        const k = easeOut(u);
        const flash = Math.exp(-(t - e.t) * 2.2);
        const x2 = lerp(a.x, b.x, k), y2 = lerp(a.y, b.y, k);
        line(ctx, seg2(a.x, a.y, x2, y2), mix(C.gold, C.ink, flash * 0.7), (0.75 + 0.25 * flash) * fadeTree, 1.6 + flash, 8 + 6 * flash);
      } else {
        const life = win(t, e.t, e.t + 0.9, 0.25);
        line(ctx, seg2(a.x, a.y, b.x, b.y), C.copper, life * 0.75, 1.2, 6, [3, 5]);
        if (e.labelled) {
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          label(ctx, 'WOULD CLOSE A LOOP', mx, my - 16, { a: win(t, e.t, e.t + 2.2, 0.35), align: 'center', color: C.copper });
        }
      }
    }
    // a soft pulse runs over the finished tree
    const done = win(t, 9.9, 12.0, 0.6);
    nodes.forEach((n, i) => {
      const joined = t >= joinTime[i] ? 1 : 0;
      const lit = joined * fadeTree;
      const col = mix(mix(C.ink, C.muted, 0.5), mix(C.ink, C.gold, 0.45), lit);
      dot(ctx, n.x, n.y, n.s, col, 0.55 + 0.4 * lit, 4);
      if (done > 0) glow(ctx, n.x, n.y, n.s, C.gold, done * 0.5 * (0.5 + 0.5 * Math.sin(t * 3 - n.x / 60)), 6);
    });
    const ca = win(t, 2.0, 12.0, 0.5);
    label(ctx, `LINKS  ${String(count).padStart(2, ' ')} / ${N - 1}`, 900, 46, { a: ca * 0.85, align: 'right', color: C.gold });

    captions(ctx, t, [
      [0.3, 2.7, 'Every pair of tokens could be linked'],
      [3.0, 6.4, 'The shortest links light up first'],
      [6.7, 9.7, 'A link that would close a loop is skipped'],
      [10.0, 12.5, 'Until one tree joins them all'],
    ]);
  }

  M.scene({ id: 'skeleton', dur: D, poster: 10.6, seed: 13, init, draw });
})();
