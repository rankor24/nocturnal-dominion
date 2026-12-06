// Speed of every dot from the first frame of a real-size battle on real Riga ground, headless (lib/battle/motionTrace.ts).
//   node scripts/battle-trace.mjs --seconds 20 --speed 2
// Ground: docs/perf/ground/esplanade-park-1296x777.json (read from the real map by the test bench, `?mapbattle=1&dump=1`).
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seconds = Number(arg('seconds', 20));
const speed = Number(arg('speed', 2));
const seed = Number(arg('seed', 1));
const label = arg('label', 'trace');
const groundFile = arg('ground', 'esplanade-park-1296x777.json');

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let s = seed >>> 0 || 1;
Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Probes (analysis only): switch one mechanism off inside this headless build, the files on disk are never touched.
//   --nosep    friendly blocks are not pushed apart (formations.ts separateFriendly)
//   --noslide  a real block does not slide toward the middle of a gap (formations.ts fitRealToGround)
//   --calm     no wave along the ranks and no sway on the march (crowd.ts)
const swaps = [];
if (args.includes('--nosep')) swaps.push(['formations.ts', 'const separateFriendly = (formations: Formation[]) => {', 'const separateFriendly = (formations: Formation[]) => { return;']);
// the 6-space-indented slide is the one in fitRealToGround (fitToGround's is indented 4)
if (args.includes('--noslide')) swaps.push(['formations.ts', /\n {6}f\.x \+= px \* off \* 0\.15;\n {6}f\.y \+= py \* off \* 0\.15;/, '\n      void off;']);
// --tracesep: log every push separateFriendly makes (which pair, block widths/depths at that moment, push size), into globalThis.__sep
if (args.includes('--tracesep')) swaps.push(['formations.ts', 'const push = overlapLat * 0.1 * (lateral >= 0 ? 1 : -1);', 'const push = overlapLat * 0.1 * (lateral >= 0 ? 1 : -1); (globalThis.__sep ??= []).push({ a: a.index, b: b.index, filesA: a.files, filesB: b.files, depthA: depthOf(a), depthB: depthOf(b), widthA: widthOf(a), widthB: widthOf(b), along, lateral, overlapLat, overlapAlong, push });']);
if (args.includes('--calm')) swaps.push(['crowd.ts', 'const wave = Math.sin(', 'const wave = 0 * Math.sin('], ['crowd.ts', 'const sway = Math.sin(', 'const sway = 0 * Math.sin(']);
const probe = {
  name: 'probe',
  setup(b) {
    b.onLoad({ filter: /(formations|crowd)\.ts$/ }, a => {
      if (a.path.includes('v2')) return undefined;
      let src = readFileSync(a.path, 'utf8').replace(/\r\n/g, '\n');
      for (const [file, from, to] of swaps) {
        if (!a.path.endsWith(file)) continue;
        const found = typeof from === 'string' ? src.includes(from) : from.test(src);
        if (!found) throw new Error(`probe text not found in ${file}: ${from}`);
        src = src.replace(from, to);
      }
      return { contents: src, loader: 'ts' };
    });
  },
};

const out = path.join(os.tmpdir(), 'nd-battle-trace.cjs');
await build({
  plugins: [probe],
  stdin: { contents: `export * from './lib/battle/motionTrace';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', outfile: out,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { runTrace, HUNTERS_285K } = createRequire(import.meta.url)(out);
const ground = groundFile === 'none' ? null : JSON.parse(readFileSync(path.join(root, 'docs', 'perf', 'ground', groundFile), 'utf8'));
const t0 = Date.now();
const r = runTrace({ composition: 'mixed', size: 285000, enemy: HUNTERS_285K, ground, seed, quality: 'MEDIUM', seconds, speed, lines: args.includes('--lines'), baseMs: args.includes('--baseMs') ? Number(arg('baseMs', 16.7)) : undefined, hitch: args.includes('--hitch') ? { every: Number(arg('hitchEvery', 40)), ms: Number(arg('hitchMs', 33.3)) } : undefined, videoAt: args.includes('--video') ? [4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8] : [] });
console.log(`${r.field} · ${r.dots} dots · ${r.battleSeconds.toFixed(1)} battle s · ${Date.now() - t0} ms`);
console.table(r.open);
if (args.includes('--video')) {
  const med = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const out = {};
  for (const [k, v] of Object.entries(r.videoStep)) if (v.nnM.length) out[k] = { nnSpacing_m: +med(v.nnM).toFixed(2), dispOneVideoFrame_p50_m: +med(v.dispP50M).toFixed(2), p90_m: +med(v.dispP90M).toFixed(2), ratio_p50_over_spacing: +(med(v.dispP50M) / med(v.nnM)).toFixed(3), ratio_p90_over_spacing: +(med(v.dispP90M) / med(v.nnM)).toFixed(3) };
  console.log('one video frame = 66.7 ms of battle (2x); battle 4-8 s'); console.table(out);
}
if (args.includes('--tracesep')) {
  const m = r.mPerPx;
  const log = globalThis.__sep ?? [];
  const names = r.open.map(o => o.name);
  console.log('separateFriendly pushes in', seconds, 's:', log.length);
  // Group by rules tick: a new tick starts when the pair order restarts at a lower pair than the last one.
  const rows = log.slice(0, 40).map((x, i) => ({ i, a: names[x.a], b: names[x.b], filesA: x.filesA, filesB: x.filesB, depthA_m: +(x.depthA * m).toFixed(0), depthB_m: +(x.depthB * m).toFixed(0), along_m: +(x.along * m).toFixed(1), overlapLat_m: +(x.overlapLat * m).toFixed(1), overlapAlong_m: +(x.overlapAlong * m).toFixed(1), push_m: +(x.push * m).toFixed(1) }));
  console.table(rows);
}
mkdirSync(path.join(root, 'docs', 'perf'), { recursive: true });
const file = path.join(root, 'docs', 'perf', `${label}.json`);
writeFileSync(file, JSON.stringify(r));
console.log('saved', path.relative(root, file));
