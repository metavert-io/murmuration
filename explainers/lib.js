// Shared drawing kit for the explainer scenes. Everything is a pure function of
// (scene, t): no Math.random, no clocks, so any frame can be redrawn exactly.
(function () {
  const W = 960, H = 540;
  const C = {
    ground: '#0c0a08', dusk: '#2a160c', ink: '#fff1d2', gold: '#c9a45a', ember: '#b4532a',
    aqua: '#7fd4c8', copper: '#e0785a', blue: '#8cd1db', muted: '#8f8a84', silver: '#d9d5cc',
  };

  // ---------- numbers ----------
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const ease = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  // 0 before a, rises over f, holds, falls over f before b.
  const win = (t, a, b, f = 0.6) => Math.min(sine((t - a) / f), sine((b - t) / f));
  const TAU = Math.PI * 2;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rng(seed) {
    const next = mulberry32(seed);
    const r = () => next();
    r.range = (a, b) => a + (b - a) * next();
    r.int = (a, b) => Math.floor(a + (b - a + 1) * next());
    r.normal = () => {
      const u = Math.max(1e-9, next()), v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
    };
    return r;
  }

  // ---------- colour ----------
  function hex(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function rgba(h, a = 1) { const [r, g, b] = hex(h); return `rgba(${r},${g},${b},${clamp(a)})`; }
  function mix(h1, h2, t) {
    t = Math.round(clamp(t) * 16) / 16; // quantised so glow sprites can be cached
    const a = hex(h1), b = hex(h2);
    const c = a.map((v, i) => Math.round(lerp(v, b[i], t)));
    return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  // ---------- glow sprites ----------
  const sprites = {};
  function sprite(col) {
    if (sprites[col]) return sprites[col];
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, rgba(col, 0.95));
    grd.addColorStop(0.1, rgba(col, 0.55));
    grd.addColorStop(0.3, rgba(col, 0.16));
    grd.addColorStop(0.6, rgba(col, 0.04));
    grd.addColorStop(1, rgba(col, 0));
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    return (sprites[col] = c);
  }
  // Soft additive halo of radius ~r*halo around a crisp core of radius r.
  function glow(ctx, x, y, r, col, a = 1, halo = 5) {
    if (a <= 0.003 || r <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(a);
    const s = r * halo * 2;
    ctx.drawImage(sprite(col), x - s / 2, y - s / 2, s, s);
    ctx.restore();
  }
  function dot(ctx, x, y, r, col, a = 1, halo = 4) {
    if (a <= 0.003) return;
    glow(ctx, x, y, r, col, a * 0.8, halo);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rgba(mix(col, C.ink, 0.35), a);
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // Stroke a path with a soft glow. draw(ctx) adds the path.
  function line(ctx, draw, col, a = 1, w = 1.2, blur = 6, dash = null) {
    if (a <= 0.003) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.strokeStyle = rgba(col, a);
    ctx.lineWidth = w;
    if (blur > 0) { ctx.shadowColor = rgba(col, Math.min(1, a * 1.2)); ctx.shadowBlur = blur; }
    ctx.beginPath(); draw(ctx); ctx.stroke();
    ctx.restore();
  }
  const seg2 = (x1, y1, x2, y2) => (c) => { c.moveTo(x1, y1); c.lineTo(x2, y2); };
  const poly = (pts) => (c) => { pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); };

  function arrowHead(ctx, x, y, ang, size, col, a = 1) {
    if (a <= 0.003) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rgba(col, a);
    ctx.shadowColor = rgba(col, a); ctx.shadowBlur = 6;
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-size, -size * 0.5); ctx.lineTo(-size * 0.75, 0); ctx.lineTo(-size, size * 0.5); ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ---------- ground ----------
  let bgCanvas = null;
  function background(ctx) {
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas'); bgCanvas.width = W; bgCanvas.height = H;
      const g = bgCanvas.getContext('2d');
      const lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, '#0c0a08'); lg.addColorStop(0.45, '#130d09'); lg.addColorStop(0.8, '#21130b'); lg.addColorStop(1, '#2a160c');
      g.fillStyle = lg; g.fillRect(0, 0, W, H);
      const rg = g.createRadialGradient(W * 0.5, H * 1.15, 40, W * 0.5, H * 1.15, W * 0.75);
      rg.addColorStop(0, 'rgba(180,83,42,0.16)'); rg.addColorStop(1, 'rgba(180,83,42,0)');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
      const vg = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.72);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.38)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(bgCanvas, 0, 0);
  }

  // Faint drifting motes, periodic in D so the loop closes.
  const dustCache = {};
  function dust(ctx, t, D, seed = 7, n = 46, a = 0.22) {
    const key = seed + ':' + n;
    if (!dustCache[key]) {
      const r = rng(seed);
      dustCache[key] = Array.from({ length: n }, () => ({
        x: r() * W, y: r() * H * 0.92, ax: r.range(6, 22), ay: r.range(3, 10),
        k: r.int(1, 2), p: r() * TAU, s: r.range(0.5, 1.2), a: r.range(0.3, 1),
        col: r() < 0.7 ? C.ink : r() < 0.6 ? C.gold : C.copper,
      }));
    }
    const ph = (TAU * t) / D;
    for (const m of dustCache[key]) {
      const x = m.x + m.ax * Math.sin(ph * m.k + m.p);
      const y = m.y + m.ay * Math.cos(ph * m.k + m.p * 1.3);
      const tw = 0.6 + 0.4 * Math.sin(ph * (m.k + 1) + m.p * 2);
      glow(ctx, x, y, m.s, m.col, a * m.a * tw, 3);
    }
  }

  // ---------- type ----------
  const CAPTION_Y = 492;
  function caption(ctx, text, a, y = CAPTION_Y) {
    if (a <= 0.003) return;
    ctx.save();
    ctx.globalAlpha = clamp(a);
    ctx.font = '500 21px "Schibsted Grotesk"';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.letterSpacing = '0.2px';
    ctx.shadowColor = 'rgba(12,10,8,0.9)'; ctx.shadowBlur = 12;
    ctx.fillStyle = C.ink;
    ctx.fillText(text, W / 2, y + (1 - a) * 5);
    ctx.restore();
  }
  // list of [start, end, text]; each fades in and out.
  function captions(ctx, t, list) {
    for (const [a, b, text] of list) caption(ctx, text, win(t, a, b, 0.55));
  }
  function label(ctx, text, x, y, o = {}) {
    const a = o.a ?? 1;
    if (a <= 0.003) return;
    ctx.save();
    ctx.globalAlpha = clamp(a);
    ctx.font = `${o.weight || 400} ${o.size || 11}px "JetBrains Mono"`;
    ctx.letterSpacing = o.spacing ?? '1.2px';
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.baseline || 'middle';
    ctx.fillStyle = o.color || C.muted;
    if (o.glow) { ctx.shadowColor = rgba(o.color || C.muted, 0.8); ctx.shadowBlur = o.glow; }
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // ---------- 3D ----------
  function rotY(p, a) { const c = Math.cos(a), s = Math.sin(a); return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]]; }
  function rotX(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0], c * p[1] - s * p[2], s * p[1] + c * p[2]]; }
  // Perspective projection. Returns [x, y, scale, depth].
  function project(p, cam) {
    let q = rotY(p, cam.yaw || 0); q = rotX(q, cam.pitch || 0);
    const d = cam.dist || 4;
    const s = d / (d + q[2]);
    return [cam.cx + q[0] * cam.scale * s, cam.cy - q[1] * cam.scale * s, s, q[2]];
  }

  // ---------- registry ----------
  const scenes = {};
  function scene(def) { scenes[def.id] = def; }
  function draw(ctx, id, t) {
    const s = scenes[id];
    if (!s._ready) { s.init && s.init(); s._ready = true; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0; ctx.setLineDash([]);
    background(ctx);
    dust(ctx, t, s.dur, s.seed || 11);
    s.draw(ctx, ((t % s.dur) + s.dur) % s.dur);
  }

  window.M = {
    W, H, C, TAU, clamp, lerp, seg, sine, smooth, ease, easeOut, win, rng, hex, rgba, mix,
    glow, dot, line, seg2, poly, arrowHead, caption, captions, label, rotX, rotY, project,
    scene, scenes, draw, CAPTION_Y,
  };
})();
