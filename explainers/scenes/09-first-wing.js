// 9. first-wing: lead-lag arrows, then Hodge: a hillside (ranking) plus whirlpools (loops).
(function () {
  const { C, TAU, clamp, lerp, seg, ease, easeOut, win, rng, mix, glow, dot, line, seg2, label, captions, arrowHead } = M;
  const D = 14, WX0 = 90, WX1 = 600, LAG = 44;
  // [x, starting y, potential]: after the slide, y follows the potential (first movers on top)
  const NODES = {
    A: [300, 300, 0.9], B: [470, 120, 0.55], C: [640, 330, 0.75], G: [200, 240, 0.45], D: [760, 120, 0.3],
    E: [380, 150, -0.4], F: [560, 250, -0.85], H: [840, 250, -0.6],
    P: [470, 355, 0.22], Q: [620, 110, 0.12], R: [545, 205, -0.3],
  };
  const GRAD = [['A', 'B'], ['A', 'G'], ['C', 'B'], ['C', 'D'], ['B', 'D'], ['G', 'P'], ['G', 'E'], ['B', 'Q'], ['D', 'H'], ['E', 'F'], ['H', 'F'], ['Q', 'H'], ['R', 'F']];
  const LOOP = [['P', 'Q'], ['Q', 'R'], ['R', 'P']];
  const yOf = (s) => 250 - s * 150;

  const bump = (x, c, w, h) => h * Math.exp(-((x - c) ** 2) / (2 * w * w));
  const wave = (x) => bump(x, 220, 20, 1) + bump(x, 380, 28, 0.7) + bump(x, 470, 14, -0.45) + 0.12 * Math.sin(x / 23);

  function nodePos(k, t) {
    const [x, y0, s] = NODES[k];
    const slide = ease(seg(t, 6.2, 7.8));
    return [x, lerp(y0, yOf(s), slide)];
  }
  function arrow(ctx, p0, p1, col, a, w = 1.3) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    const s0 = [p0[0] + ux * 9, p0[1] + uy * 9], s1 = [p1[0] - ux * 10, p1[1] - uy * 10];
    line(ctx, seg2(s0[0], s0[1], s1[0], s1[1]), col, a, w, 5);
    arrowHead(ctx, s1[0], s1[1], Math.atan2(uy, ux), 8, col, a);
  }

  function draw(ctx, t) {
    // ---- beat 1: two waves, one an echo of the other
    const wA = win(t, 0.3, 5.2, 0.6);
    if (wA > 0) {
      const drawn = easeOut(seg(t, 0.4, 2.4));
      const rows = [[150, C.gold, 0], [262, C.aqua, LAG]];
      rows.forEach(([y, col, lag], k) => {
        const pts = [];
        for (let x = WX0; x <= lerp(WX0, WX1, drawn); x += 3) pts.push([x, y - 46 * wave(x - lag)]);
        if (pts.length > 1) line(ctx, M.poly(pts), col, 0.85 * wA, 1.6, 7);
        label(ctx, k ? 'B' : 'A', WX0 - 18, y, { a: wA * 0.9, align: 'center', color: col, size: 12, weight: 500 });
      });
      const m = win(t, 2.3, 5.2, 0.5) * wA;
      line(ctx, seg2(220, 92, 220, 300), C.gold, m * 0.5, 1, 0, [2, 4]);
      line(ctx, seg2(220 + LAG, 92, 220 + LAG, 300), C.aqua, m * 0.5, 1, 0, [2, 4]);
      line(ctx, seg2(222, 312, 218 + LAG, 312), C.ink, m * 0.7, 1, 0);
      arrowHead(ctx, 220 + LAG, 312, 0, 6, C.ink, m * 0.7);
      label(ctx, '10 MIN LATER', 220 + LAG / 2, 330, { a: m * 0.85, align: 'center', color: C.ink, size: 10 });
      // the arrow it earns
      const ar = win(t, 3.0, 5.2, 0.5) * wA;
      dot(ctx, 760, 150, 4, C.gold, ar, 5); dot(ctx, 760, 262, 4, C.aqua, ar, 5);
      label(ctx, 'A', 780, 150, { a: ar, color: C.gold, size: 12, weight: 500 });
      label(ctx, 'B', 780, 262, { a: ar, color: C.aqua, size: 12, weight: 500 });
      arrow(ctx, [760, 150], [760, 262], C.ink, ar * 0.85, 1.6);
      label(ctx, 'LEADS', 742, 206, { a: ar * 0.7, align: 'right', color: C.muted, size: 10 });
    }

    // ---- beat 2/3: the network, then the hillside and the whirlpool
    const net = win(t, 5.0, 13.3, 0.8);
    if (net > 0) {
      const hill = win(t, 6.3, 13.3, 0.9);
      // contour lines of the hillside
      for (let k = 0; k < 7; k++) {
        const y = 96 + k * 46;
        const pts = [];
        for (let x = 60; x <= 900; x += 10) pts.push([x, y + 8 * Math.sin(x / 140 + k * 0.7)]);
        line(ctx, M.poly(pts), mix(C.gold, C.ember, k / 6), hill * (0.16 - k * 0.012), 1, 0);
      }
      label(ctx, 'TURNS FIRST', 70, 84, { a: hill * 0.85, color: C.gold });
      label(ctx, 'TURNS AFTER', 70, 404, { a: hill * 0.7, color: C.muted });

      const loopOn = ease(seg(t, 8.9, 9.8));
      const flow = ease(seg(t, 7.4, 8.2));
      GRAD.forEach(([a, b], i) => {
        const p0 = nodePos(a, t), p1 = nodePos(b, t);
        const col = mix(C.ink, C.gold, flow);
        const alpha = net * (0.55 + 0.25 * flow) * (1 - 0.55 * loopOn);
        arrow(ctx, p0, p1, col, alpha);
        // water running downhill along the arrow
        if (flow > 0) for (let j = 0; j < 2; j++) {
          const u = ((t * 0.45 + i * 0.37 + j * 0.5) % 1);
          glow(ctx, lerp(p0[0], p1[0], u), lerp(p0[1], p1[1], u), 1.8, C.gold, flow * net * (1 - 0.6 * loopOn) * Math.sin(Math.PI * u), 4);
        }
      });
      // the loop
      const cxL = (nodePos('P', t)[0] + nodePos('Q', t)[0] + nodePos('R', t)[0]) / 3;
      const cyL = (nodePos('P', t)[1] + nodePos('Q', t)[1] + nodePos('R', t)[1]) / 3;
      LOOP.forEach(([a, b], i) => {
        const p0 = nodePos(a, t), p1 = nodePos(b, t);
        arrow(ctx, p0, p1, mix(C.ink, C.aqua, loopOn), net * (0.55 + 0.4 * loopOn), 1.3 + 0.6 * loopOn);
        if (loopOn > 0) for (let j = 0; j < 2; j++) {
          const u = ((t * 0.6 + j * 0.5) % 1);
          glow(ctx, lerp(p0[0], p1[0], u), lerp(p0[1], p1[1], u), 2, C.aqua, loopOn * net * Math.sin(Math.PI * u), 4);
        }
      });
      if (loopOn > 0) {
        // a faint swirl at the loop's heart
        for (let k = 0; k < 3; k++) {
          const r0 = 7 + k * 6, a0 = t * 2.2 + k * 2.1;
          line(ctx, (c) => c.arc(cxL, cyL, r0, a0, a0 + 2.2), C.aqua, loopOn * net * 0.35, 1, 4);
        }
        label(ctx, 'WHIRLPOOL', cxL + 50, cyL + 34, { a: loopOn * net * 0.85, color: C.aqua, size: 10 });
      }
      Object.keys(NODES).forEach((k) => {
        const [x, y] = nodePos(k, t);
        const s = NODES[k][2];
        const col = ['P', 'Q', 'R'].includes(k) ? mix(mix(C.ink, C.gold, 0.4), C.aqua, loopOn) : mix(mix(C.ink, C.gold, 0.4), s > 0 ? C.gold : C.copper, flow * Math.abs(s));
        dot(ctx, x, y, 4, col, net, 5);
      });
    }

    captions(ctx, t, [
      [0.4, 5.0, 'B echoes A a few minutes later, so the arrow runs A → B'],
      [5.3, 8.8, 'Most arrows run downhill, from first movers to echoes'],
      [9.1, 12.8, 'What is left circles round: a whirlpool no ranking explains'],
    ]);
  }

  M.scene({ id: 'first-wing', dur: D, poster: 10.6, seed: 31, init: () => {}, draw });
})();
