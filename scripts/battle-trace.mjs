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
// --account: probe calls that report each rule's block movement to lib/battle/motionAccount.ts (globalThis.__acc)
const A = '(globalThis as any).__acc?.';
if (args.includes('--account')) swaps.push(
  ['formations.ts', 'b.x -= a.fy * push; b.y += a.fx * push;', `b.x -= a.fy * push; b.y += a.fx * push; ${A}(a.index, 'sep', Math.abs(push)); ${A}(b.index, 'sep', Math.abs(push));`],
  ...(args.includes('--noslide') ? [] : [['formations.ts', /^ {6}f\.y \+= py \* off \* 0\.15;$/m, `      f.y += py * off * 0.15; ${A}(f.index, 'slide', Math.abs(off * 0.15));`]]),
  ['formations.ts', /^ {4}f\.y \+= py \* off \* 0\.15;$/m, `    f.y += py * off * 0.15; ${A}(f.index, 'slideOld', Math.abs(off * 0.15));`],
  ['formations.ts', "    f.state = 'ADVANCING';", `    ${A}(f.index, 'march', step); f.state = 'ADVANCING';`],
  ['formations.ts', '  f.fy = fy / n;', `  f.fy = fy / n; ${A}(f.index, 'turnTail', Math.abs(turn) * depthOf(f)); ${A}(f.index, 'turnFlank', Math.abs(turn) * widthOf(f) / 2);`],
  ['formations.ts', '      f.x -= f.fx * f.speed * 1.3 * ms;', `      ${A}(f.index, 'rout', f.speed * 1.3 * ms); f.x -= f.fx * f.speed * 1.3 * ms;`],
  ['live.ts', '      f.x = nx;', `      ${A}(f.index, 'push', give); f.x = nx;`],
);
//   --noturn     real pieces do not swing round to face their foe (formations.ts turnToward)
//   --nofit      real pieces never change files or spacing for the ground, no gap slide (formations.ts fitRealToGround)
//   --nobreathe  ranks never close up or open out (formations.ts breathe)
//   --nopush     no melee push (live.ts realMoraleAndPush)
//   --nojit      every dot's target is its slot exactly, no stand-off offset (crowd.ts p.jx / p.jy)
if (args.includes('--noturn')) swaps.push(['formations.ts', "if (f.real && f.state !== 'ENGAGED') turnToward(f, target, ms);", 'void turnToward;']);
if (args.includes('--nofit')) swaps.push(['formations.ts', 'const fitRealToGround = (f: Formation, nav: Nav, ux: number, uy: number, moving: boolean) => {', 'const fitRealToGround = (f: Formation, nav: Nav, ux: number, uy: number, moving: boolean) => { return;']);
if (args.includes('--nobreathe')) swaps.push(['formations.ts', 'const breathe = (formations: Formation[], ms: number, nav: Nav | null) => {', 'const breathe = (formations: Formation[], ms: number, nav: Nav | null) => { return;']);
if (args.includes('--nopush')) swaps.push(['live.ts', 'const pi = pressure(i), pj = pressure(j);', 'if (j >= 0) continue; const pi = pressure(i), pj = pressure(j);']);
if (args.includes('--nojit')) swaps.push(['crowd.ts', 'let tx = slot.x + p.jx + f.fx * wave;', 'let tx = slot.x + f.fx * wave;'], ['crowd.ts', 'let ty = slot.y + p.jy + f.fy * wave;', 'let ty = slot.y + f.fy * wave;']);
// --fitlog: every call of fitRealToGround (formations.ts): tick, block, moving, free span ahead, the shape it asks for, the slide
if (args.includes('--fitlog')) swaps.push(['formations.ts', /(const \{ neg, pos \} = nav\.span\(f\.x \+ ux \* ahead[^\n]*\n\s*const free = neg \+ pos;)/, `$1 (globalThis.__fit ??= []).push({ tick: nav.tick, i: f.index, moving, free: free * 1, full: full * 1, neg: neg * 1, pos: pos * 1, files: f.files, kx: f.kx, ux, uy });`]);
// with --fitlog: also every time fitRealToGround returns at once because the block moves sideways (formations.ts:179)
if (args.includes('--fitlog')) swaps.push(['formations.ts', 'if (!along) return; // moving sideways', "if (!along) { (globalThis.__fitSide ??= []).push({ tick: nav.tick, i: f.index }); return; } // moving sideways"]);
//   --nopushout  dots are not pushed out of buildings and water each frame (crowd.ts nav.pushOut)
if (args.includes('--nopushout')) swaps.push(['crowd.ts', 'if (this.nav && !p.isFlying && this.nav.pushOut(p.x, p.y, open)) {', 'if (false && this.nav && this.nav.pushOut(p.x, p.y, open)) {']);
if (args.includes('--calm')) swaps.push(['crowd.ts', 'const wave = Math.sin(', 'const wave = 0 * Math.sin('], ['crowd.ts', 'const sway = Math.sin(', 'const sway = 0 * Math.sin(']);
const probe = {
  name: 'probe',
  setup(b) {
    b.onLoad({ filter: /(formations|crowd|live)\.ts$/ }, a => {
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
  stdin: { contents: `export * from './lib/battle/motionTrace'; export * from './lib/battle/motionAccount';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', outfile: out,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { runTrace, runAccount, HUNTERS_285K } = createRequire(import.meta.url)(out);
const ground = groundFile === 'none' ? null : JSON.parse(readFileSync(path.join(root, 'docs', 'perf', 'ground', groundFile), 'utf8'));
if (args.includes('--account')) {
  const t0 = Date.now();
  const r = runAccount({ composition: 'mixed', size: 285000, enemy: HUNTERS_285K, ground, seed, quality: 'MEDIUM', seconds, speed, burst: args.includes('--burst'), flow: args.includes('--flow'), baseMs: args.includes('--baseMs') ? Number(arg('baseMs', 16.7)) : undefined, logBlocks: arg('log', '') ? arg('log', '').split(',') : [], logFrom: Number(arg('logFrom', 0)), logTo: Number(arg('logTo', 0)) });
  console.log(`${r.field} · ${r.dots} dots · ${r.battleSeconds.toFixed(1)} battle s · ended ${r.ended} · ${Date.now() - t0} ms · switches: ${args.filter(a => a.startsWith('--no') || a === '--calm' || a === '--burst').join(' ') || 'none'}`);
  if (!args.includes('--quiet')) { console.table(r.depths); console.table(r.standOffM); }
  for (const w of r.windows) { console.log(w.window); console.table(w.blocks); }
  if (r.log.length) console.table(r.log);
  if (r.flowDiag?.length) { console.log('free walk, end of run'); console.table(r.flowDiag); }
  if (args.includes('--fitlog')) {
    const want = Number(arg('fitBlock', 6)), m = r.mPerPx;
    const rows = (globalThis.__fit ?? []).filter(x => x.i === want && x.tick <= Number(arg('fitTicks', 30)));
    // Per block over the whole run: how far the march direction turns between two sub-steps, and how far the free span jumps.
    const by = new Map();
    for (const x of globalThis.__fit ?? []) { if (!x.moving) continue; (by.get(x.i) ?? by.set(x.i, []).get(x.i)).push(x); }
    const qq = (a, f) => { const b = [...a].sort((p, q) => p - q); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * f))] : 0; };
    const agg = [];
    for (const [i, xs] of by) {
      const turn = [], jump = [];
      for (let k = 1; k < xs.length; k++) {
        turn.push(Math.acos(Math.max(-1, Math.min(1, xs[k].ux * xs[k - 1].ux + xs[k].uy * xs[k - 1].uy))) * 180 / Math.PI);
        jump.push(Math.abs(xs[k].free - xs[k - 1].free) * m);
      }
      agg.push({ block: r.depths[i].block, calls: xs.length, dirTurn_p50_deg: +qq(turn, 0.5).toFixed(1), dirTurn_p90_deg: +qq(turn, 0.9).toFixed(1), over20deg_pct: +(100 * turn.filter(t => t > 20).length / Math.max(1, turn.length)).toFixed(1), freeJump_p50_m: +qq(jump, 0.5).toFixed(1), freeJump_p90_m: +qq(jump, 0.9).toFixed(1) });
    }
    console.log('march direction and free span, change between two sub-steps (25 ms), moving blocks only'); console.table(agg);
    // Same, first fitTicks ticks only (consecutive sub-steps), plus how often the fit returned at once because the block moved sideways.
    const lim = Number(arg('fitTicks', 30)), early = [];
    for (const [i, xs0] of by) {
      const xs = xs0.filter(x => x.tick <= lim), turn = [];
      for (let k = 1; k < xs.length; k++) turn.push(Math.acos(Math.max(-1, Math.min(1, xs[k].ux * xs[k - 1].ux + xs[k].uy * xs[k - 1].uy))) * 180 / Math.PI);
      const side = (globalThis.__fitSide ?? []).filter(x => x.i === i);
      early.push({ block: r.depths[i].block, [`calls_ticks1to${lim}`]: xs.length, dirTurn_p50_deg: +qq(turn, 0.5).toFixed(1), over20deg_pct: +(100 * turn.filter(t => t > 20).length / Math.max(1, turn.length)).toFixed(1), lastAlongTick: xs0[xs0.length - 1]?.tick ?? '-', sidewaysReturns: side.length, firstSidewaysTick: side[0]?.tick ?? '-' });
    }
    console.table(early);
    console.table(rows.map(x => ({ tick: x.tick, moving: x.moving, free_m: +(x.free * m).toFixed(1), full_m: +(x.full * m).toFixed(1), leftFree_m: +(x.neg * m).toFixed(1), rightFree_m: +(x.pos * m).toFixed(1), files: x.files, kx: +x.kx.toFixed(2), dir: `${x.ux.toFixed(2)},${x.uy.toFixed(2)}` })));
  }
  const dir = arg('out', path.join(os.homedir(), '.claude', 'work', 'nd-motion-account'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${label}.json`), JSON.stringify(r));
  process.exit(0);
}
const t0 = Date.now();
const r = runTrace({ composition: 'mixed', size: 285000, enemy: HUNTERS_285K, ground, seed, quality: 'MEDIUM', seconds, speed, lines: args.includes('--lines'), flow: args.includes('--flow'), baseMs: args.includes('--baseMs') ? Number(arg('baseMs', 16.7)) : undefined, hitch: args.includes('--hitch') ? { every: Number(arg('hitchEvery', 40)), ms: Number(arg('hitchMs', 33.3)) } : undefined, videoAt: args.includes('--video') ? [4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8] : [] });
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
