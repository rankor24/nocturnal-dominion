// Formed on open ground vs pure free walk (lib/battle/formedRun.ts), headless, with pictures.
//   node scripts/battle-formed.mjs --ground esplanade-park-1296x777 --size 5000 --seconds 60 --snap 0,10,20,30
//   add --off for the pure free walk (`&form=off`); --png <dir> to draw the snapshots (needs Playwright)
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
// The ground files were read for the test bench's real-size battle (285,000 undead vs the Vampire Hunters' Dominion
// garrison, field 1296 x 777 m); another army size gives another field, so keep this one with those files.
const size = Number(arg('size', 285000));
const seconds = Number(arg('seconds', 60));
const seed = Number(arg('seed', 1));
const groundName = arg('ground', 'esplanade-park-1296x777');
const formed = !args.includes('--off');
const snapAt = arg('snap', '').split(',').filter(Boolean).map(Number);
const png = arg('png', '');
// --zoom x,y,w: draw only the square of w metres from (x, y) metres (top left), to see single men
const zoom = arg('zoom', '') ? arg('zoom', '').split(',').map(Number) : null;

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let s = seed >>> 0 || 1;
Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const out = path.join(os.tmpdir(), 'nd-battle-formed.cjs');
await build({
  stdin: { contents: `export * from './lib/battle/formedRun'; export { HUNTERS_285K } from './lib/battle/motionTrace';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', outfile: out,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { runFormed, HUNTERS_285K } = createRequire(import.meta.url)(out);
const groundFile = JSON.parse(readFileSync(path.join(root, 'docs', 'perf', 'ground', `${groundName}.json`), 'utf8'));
const t0 = Date.now();
const r = runFormed({ composition: arg('composition', 'mixed'), size, enemy: args.includes('--mirror') ? { kind: 'mirror' } : HUNTERS_285K, ground: groundFile, seed, quality: 'MEDIUM', seconds, formed, snapAt });
const wallMs = Date.now() - t0;
console.log(`${groundName} · field ${r.field.w} x ${r.field.d} m · ${size} vs ${size} · ${formed ? 'FORMED ON' : 'free walk only'} · ${wallMs} ms · ended ${r.ended} ${r.winner ?? ''}`);
console.log('metrics:', JSON.stringify({ wallMs, ...r.metrics }));
console.log('mode switches:', r.switches.map(x => `${x.t}s ${x.block} -> ${x.to}`).join(' | ') || 'none');
const blocks = [...new Set(r.timeline.map(x => x.block))];
const rows = {};
for (const b of blocks) {
  const xs = r.timeline.filter(x => x.block === b);
  rows[b] = Object.fromEntries(xs.filter((_, i) => i % 5 === 0).map(x => [`${x.t}s`, `${x.mode === 'formed' ? 'F' : 'l'} ${x.nnM}`]));
}
console.log('per block every 5 s: F = formed, l = loose; then the median distance to the nearest friend, m');
console.table(rows);

if (png) {
  mkdirSync(png, { recursive: true });
  let chromium = null;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch {}
  if (chromium) {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const g = groundFile;
    for (const snap of r.snaps) {
      await page.setContent('<canvas id="c" width="1400" height="900"></canvas>');
      await page.evaluate(({ g, snap, field, label, zoom }) => {
        const c = document.getElementById('c'), x = c.getContext('2d');
        const k = zoom ? 900 / zoom[2] : Math.min(1400 / field.w, 900 / field.d);
        x.fillStyle = '#1d1a1f'; x.fillRect(0, 0, 1400, 900);
        if (zoom) x.translate(-zoom[0] * k, -zoom[1] * k);
        const dot = zoom ? Math.max(1.5, k * 0.45) : 1.5;
        const kind = new Uint8Array(g.cols * g.rows); let p = 0;
        for (let i = 0; i < g.kind.length; i += 2) for (let n = 0; n < g.kind[i + 1]; n++) kind[p++] = g.kind[i];
        const cm = field.w / g.cols;
        for (let i = 0; i < kind.length; i++) {
          const v = kind[i]; if (!v) continue;
          x.fillStyle = v >= 3 ? (v === 4 ? '#1e3a5f' : '#5b3f5e') : v === 1 ? '#2b2730' : '#3a3530';
          x.fillRect((i % g.cols) * cm * k, Math.floor(i / g.cols) * cm * k, cm * k + 0.5, cm * k + 0.5);
        }
        for (const [px, py, team, fm] of snap.dots) {
          x.fillStyle = team === 0 ? (fm ? '#ef4444' : '#f9a8a8') : (fm ? '#d4a017' : '#fde68a');
          x.fillRect(px * k - dot / 2, py * k - dot / 2, dot, dot);
        }
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = '#fff'; x.font = '18px sans-serif'; x.fillText(label, 12, 26);
        x.font = '14px sans-serif'; x.fillText('strong colour = formed, pale = free walk', 12, 48);
      }, { g, snap, field: r.field, label: `${groundName} · ${formed ? 'formed on open ground' : 'free walk only'} · t = ${snap.t} s` , zoom });
      await page.locator('#c').screenshot({ path: path.join(png, `${groundName}-${formed ? 'formed' : 'free'}${zoom ? '-zoom' : ''}-${String(snap.t).padStart(4, '0')}s.png`) });
    }
    await browser.close();
    console.log('pictures in', png);
  } else {
    const g = groundFile;
    const kind = new Uint8Array(g.cols * g.rows); let p = 0;
    for (let i = 0; i < g.kind.length; i += 2) for (let n = 0; n < g.kind[i + 1]; n++) kind[p++] = g.kind[i];
    const k = zoom ? 900 / zoom[2] : Math.min(1400 / r.field.w, 900 / r.field.d);
    const cm = r.field.w / g.cols;
    const bgRects = [];
    for (let i = 0; i < kind.length; i++) {
      const v = kind[i]; if (!v) continue;
      const fill = v >= 3 ? (v === 4 ? '#1e3a5f' : '#5b3f5e') : v === 1 ? '#2b2730' : '#3a3530';
      const rx = ((i % g.cols) * cm - (zoom ? zoom[0] : 0)) * k;
      const ry = (Math.floor(i / g.cols) * cm - (zoom ? zoom[1] : 0)) * k;
      const rw = cm * k + 0.5;
      if (rx + rw < 0 || ry + rw < 0 || rx > 1400 || ry > 900) continue;
      bgRects.push(`<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rw.toFixed(1)}" fill="${fill}"/>`);
    }
    const bgStr = bgRects.join('');
    for (const snap of r.snaps) {
      const dot = zoom ? Math.max(1.5, k * 0.45) : 1.5;
      const dots = snap.dots.map(([px, py, team, fm]) => {
        const dx = (px - (zoom ? zoom[0] : 0)) * k - dot / 2;
        const dy = (py - (zoom ? zoom[1] : 0)) * k - dot / 2;
        if (dx < -dot || dy < -dot || dx > 1400 || dy > 900) return '';
        const fill = team === 0 ? (fm ? '#ef4444' : '#f9a8a8') : (fm ? '#d4a017' : '#fde68a');
        return `<rect x="${dx.toFixed(1)}" y="${dy.toFixed(1)}" width="${dot.toFixed(1)}" height="${dot.toFixed(1)}" fill="${fill}"/>`;
      }).join('');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900"><rect width="1400" height="900" fill="#1d1a1f"/>${bgStr}${dots}<text x="12" y="26" fill="#fff" font-family="sans-serif" font-size="18">${groundName} · ${formed ? 'formed' : 'free'} · t=${snap.t}s</text></svg>`;
      writeFileSync(path.join(png, `${groundName}-${formed ? 'formed' : 'free'}-${String(snap.t).padStart(4, '0')}s.svg`), svg);
    }
    console.log('svg snapshots in', png, '(playwright not installed)');
  }
}
writeFileSync(path.join(os.tmpdir(), `nd-formed-${groundName}-${formed ? 'on' : 'off'}.json`), JSON.stringify({ switches: r.switches, timeline: r.timeline }));
