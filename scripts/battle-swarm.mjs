// Mass free walk (`motion=swarm`, lib/battle/swarm.ts) headless bench: time per rules tick at 500k vs 500k, every man a
// dot, on 1 thread or many, with a fingerprint of every man's position (lib/battle/swarmBench.ts).
//   node scripts/battle-swarm.mjs --size 500000 --ticks 30 --threads 8 [--far] [--ground old-town-streets-1296x777.json|none] [--watched 16] [--finish]
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const seed = Number(arg('seed', 1));
let s = seed >>> 0 || 1;
Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const define = { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) };
const main = path.join(os.tmpdir(), 'nd-battle-swarm.cjs'), worker = path.join(os.tmpdir(), 'nd-battle-swarm-worker.cjs');
await build({ stdin: { contents: `export * from './lib/battle/swarmBench'; export { swarmWorkers } from './lib/battle/swarmPool';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: main, define, logLevel: 'warning' });
await build({ stdin: { contents: `import { parentPort } from 'node:worker_threads'; import { serveSwarm } from './lib/battle/swarmPool'; parentPort.on('message', serveSwarm);`, resolveDir: root, sourcefile: 'worker.ts', loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: worker, define, logLevel: 'warning' });
const lib = createRequire(import.meta.url)(main);
lib.swarmWorkers.spawn = () => new Worker(worker);

const groundFile = arg('ground', 'old-town-streets-1296x777.json');
const ground = groundFile === 'none' ? null : JSON.parse(readFileSync(path.join(root, 'docs', 'perf', 'ground', groundFile), 'utf8'));
const threads = Number(arg('threads', 1));
const r = lib.runSwarmBench({
  size: Number(arg('size', 500000)), ground, threads, lod: args.includes('--far'), ticks: Number(arg('ticks', 30)), seed,
  watched: args.includes('--watched') ? { speed: Number(arg('watched', 1)) } : undefined, finish: args.includes('--finish'),
  engine: args.includes('--flowAll') ? 'flowAll' : args.includes('--flow') ? 'flow' : 'swarm', spacingAt: arg('spacing', '') ? arg('spacing', '').split(',').map(Number) : [],
});
console.log(JSON.stringify({ ground: groundFile, ...r }));
process.exit(0);
