// Snapshot the few real numbers the explainers use from the local API.
// Usage: node fetch-data.mjs [http://127.0.0.1:4331/api/sky]
// Writes data.js (window.SKY). The scenes fall back to stylised values if it is missing.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:4331/api/sky';
const d = await (await fetch(url)).json();
const r = (x, n = 3) => (x == null ? null : Math.round(x * 10 ** n) / 10 ** n);
const out = {
  N: d.flock_size,
  T: d.grid.length,
  mpMax: r(d.mp_max),
  eig: d.modes.map((m) => r(m.eigenvalue)),
  explained: r(d.absorption),
  tidePos: d.modes[1]?.positive ?? [],
  tideNeg: d.modes[1]?.negative ?? [],
  sync: d.sync.map((x) => r(x)),
  syncChance: r(d.sync_chance),
};
const file = join(dirname(fileURLToPath(import.meta.url)), 'data.js');
writeFileSync(file, `// Snapshot of a few numbers from /api/sky (written by fetch-data.mjs).\nwindow.SKY = ${JSON.stringify(out)};\n`);
console.log(`wrote ${file}`);
