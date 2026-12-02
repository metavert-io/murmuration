// Render the explainer videos with headless Chromium + ffmpeg.
//
//   node render.mjs                      # every scene -> web/public/explainers/<id>.mp4 + <id>.jpg
//   node render.mjs one-bet tides        # just these scenes
//   node render.mjs --stills one-bet 0,4.5,9   # PNG stills into explainers/.stills/ (no video)
//
// Env: CHROME_PATH (defaults to the newest Playwright Chromium), FFMPEG (defaults to Homebrew's).
import http from 'node:http';
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, normalize } from 'node:path';
import { homedir } from 'node:os';
import { chromium } from 'playwright-core';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'web', 'public', 'explainers');
const STILLS = join(HERE, '.stills');
const FPS = 30;
// Playwright's cache gets bumped now and then, so take the newest Chromium that exists.
function findChrome() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const app = 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  return dirs.map((d) => join(cache, d, app)).find((p) => existsSync(p));
}
const CHROME = process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : findChrome();
const FFMPEG = process.env.FFMPEG || '/opt/homebrew/bin/ffmpeg';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

function serve() {
  const server = http.createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
    if (path.startsWith('..') || path.includes('node_modules')) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(join(HERE, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((resolve, reject) => {
    let port = 5170;
    server.on('error', (e) => { if (e.code === 'EADDRINUSE' && port < 5300) server.listen(++port, '127.0.0.1'); else reject(e); });
    server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const b64 = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

async function openPage(browser, port) {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://127.0.0.1:${port}/index.html?render=1`);
  await page.evaluate(() => window.ready);
  return page;
}

async function renderVideo(page, s) {
  const frames = Math.round(s.dur * FPS);
  const file = join(OUT, `${s.id}.mp4`);
  const ff = spawn(FFMPEG, [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-tune', 'animation', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-an', file,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`)))));
  for (let i = 0; i < frames; i++) {
    const url = await page.evaluate(([id, t]) => window.frame(id, t), [s.id, i / FPS]);
    if (!ff.stdin.write(b64(url))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await done;
  const poster = await page.evaluate(([id, t]) => window.frame(id, t, 'image/jpeg', 0.86), [s.id, s.poster]);
  await writeFile(join(OUT, `${s.id}.jpg`), b64(poster));
  const { size } = await stat(file);
  console.log(`${s.id.padEnd(13)} ${s.dur.toFixed(1)} s  ${(size / 1024).toFixed(0)} KB`);
}

async function main() {
  const args = process.argv.slice(2);
  const stills = args[0] === '--stills';
  const { server, port } = await serve();
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const first = await openPage(browser, port);
    const all = await first.evaluate(() => window.sceneList());
    if (args[0] === '--seam') {
      // Loop check: the jump from the last frame back to the first should look like any other frame step.
      for (const s of all) {
        const r = await first.evaluate(([id, dur, fps]) => {
          const c = document.getElementById('c'), g = c.getContext('2d');
          const grab = (t) => { M.draw(g, id, t); return g.getImageData(0, 0, c.width, c.height).data; };
          const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4) / 3; };
          const n = Math.round(dur * fps), last = grab((n - 1) / fps), f0 = grab(0), f1 = grab(1 / fps);
          const steps = [];
          for (let k = 1; k < 12; k++) { const t = (k * dur) / 12; steps.push(diff(grab(t), grab(t + 1 / fps))); }
          return { seam: diff(last, f0), first: diff(f0, f1), typical: Math.max(...steps) };
        }, [s.id, s.dur, FPS]);
        console.log(`${s.id.padEnd(13)} seam ${r.seam.toFixed(3)}  first step ${r.first.toFixed(3)}  max sampled step ${r.typical.toFixed(3)}`);
      }
      return;
    }
    if (stills) {
      const [id, times] = [args[1], (args[2] || '0').split(',').map(Number)];
      await mkdir(STILLS, { recursive: true });
      const files = [];
      for (const t of times) {
        const f = join(STILLS, `${id}-${String(t).replace('.', '_')}.png`);
        await writeFile(f, b64(await first.evaluate(([i, tt]) => window.frame(i, tt), [id, t])));
        files.push(f);
      }
      if (files.length === 4) {
        // 2x2 contact sheet for a quick look
        const sheet = join(STILLS, `${id}-sheet.png`);
        await new Promise((res, rej) => spawn(FFMPEG, ['-y', '-loglevel', 'error', ...files.flatMap((f) => ['-i', f]),
          '-filter_complex', 'xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0', sheet], { stdio: 'inherit' })
          .on('close', (c) => (c ? rej(new Error('ffmpeg sheet failed')) : res())));
        console.log(sheet);
      } else files.forEach((f) => console.log(f));
      return;
    }
    const want = args.length ? all.filter((s) => args.includes(s.id)) : all;
    if (args.length && want.length !== args.length) throw new Error(`unknown scene in: ${args.join(' ')}`);
    await mkdir(OUT, { recursive: true });
    const queue = [...want];
    const workers = await Promise.all(Array.from({ length: Math.min(4, queue.length) }, (_, i) => (i ? openPage(browser, port) : first)));
    await Promise.all(workers.map(async (page) => { for (let s; (s = queue.shift());) await renderVideo(page, s); }));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
