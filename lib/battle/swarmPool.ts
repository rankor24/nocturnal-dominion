import { kClear, kDeposit, kWalk, type SwarmState } from './swarmKernel';

/**
 * Every CPU core for the mass free walk (lib/battle/swarm.ts). Needs shared memory (SharedArrayBuffer): in a browser
 * only on a cross-origin-isolated page; without it lib/battle/swarm.ts runs on one thread with the same result.
 *
 * Each job splits the men into P equal slices: this thread does slice 0 and waits (a short spin) for the others. Slice
 * k always adds into thread slot k, and everything added is a whole number, so the result is the same with 1 thread or
 * 16. A worker that has not started yet: its slice is done here.
 */

export interface WorkerLike { postMessage(m: unknown): void; terminate(): unknown }

/** Control words: job number, phase, tick, current copy, workers done, workers ready. */
const SEQ = 0, PHASE = 1, TICK = 2, CUR = 3, DONE = 4, READY = 5;
const PHASES = ['clear', 'deposit', 'walk'] as const;
export type SwarmPhase = (typeof PHASES)[number];

export const sliceOf = (n: number, k: number, P: number) => [Math.floor((n * k) / P), Math.floor((n * (k + 1)) / P)] as const;

export const runSlice = (S: SwarmState, phase: number, k: number, P: number, tick: number, ms: number) => {
  const [a, b] = sliceOf(S.n, k, P);
  if (phase === 0) kClear(S, a, b, k);
  else if (phase === 1) kDeposit(S, a, b, k);
  else kWalk(S, a, b, k, tick, ms);
};

/** How a pool starts one worker. Set by the headless bench (node worker_threads); the browser default is below. */
export const swarmWorkers: { spawn: ((index: number) => WorkerLike) | null } = {
  spawn: typeof window !== 'undefined' && typeof Worker !== 'undefined'
    ? () => new Worker(new URL('./swarmWorker.ts', import.meta.url), { type: 'module' })
    : null,
};

export class SwarmPool {
  readonly size: number;
  private workers: WorkerLike[] = [];
  private ctl: Int32Array;
  private msBox: Float64Array;
  private S: SwarmState;

  private constructor(S: SwarmState, size: number) {
    this.S = S;
    this.size = size;
    this.ctl = new Int32Array(new SharedArrayBuffer(8 * 4));
    this.msBox = new Float64Array(new SharedArrayBuffer(8));
  }

  /** A pool of `threads` (this one included), or null when workers cannot be started here. */
  static create(S: SwarmState, threads: number): SwarmPool | null {
    if (!swarmWorkers.spawn || threads <= 1) return null;
    const pool = new SwarmPool(S, threads);
    try {
      for (let w = 1; w < threads; w++) {
        const wk = swarmWorkers.spawn(w);
        wk.postMessage({ S, ctl: pool.ctl, ms: pool.msBox, index: w, P: threads });
        pool.workers.push(wk);
      }
    } catch {
      pool.dispose();
      return null;
    }
    return pool;
  }

  /** Workers started and waiting for work. */
  get ready() { return Atomics.load(this.ctl, READY); }

  run(phase: SwarmPhase, tick: number, ms: number) {
    const p = PHASES.indexOf(phase), P = this.size, S = this.S;
    if (Atomics.load(this.ctl, READY) < P - 1) {
      // Not all workers are up yet: every slice here, in order (same result).
      for (let k = 0; k < P; k++) runSlice(S, p, k, P, tick, ms);
      return;
    }
    const c = this.ctl;
    Atomics.store(c, DONE, 0);
    Atomics.store(c, PHASE, p);
    Atomics.store(c, TICK, tick);
    Atomics.store(c, CUR, S.cur);
    this.msBox[0] = ms;
    Atomics.add(c, SEQ, 1);
    Atomics.notify(c, SEQ);
    runSlice(S, p, 0, P, tick, ms);
    while (Atomics.load(c, DONE) < P - 1) { /* the other slices are a few ms at most */ }
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}

/** The worker's side: wait for a job, do its slice, report done. */
export const serveSwarm = (msg: { S: SwarmState; ctl: Int32Array; ms: Float64Array; index: number; P: number }) => {
  const { S, ctl, ms, index, P } = msg;
  let seen = Atomics.load(ctl, SEQ);
  Atomics.add(ctl, READY, 1);
  for (;;) {
    Atomics.wait(ctl, SEQ, seen);
    seen = Atomics.load(ctl, SEQ);
    S.cur = Atomics.load(ctl, CUR);
    runSlice(S, Atomics.load(ctl, PHASE), index, P, Atomics.load(ctl, TICK), ms[0]);
    Atomics.add(ctl, DONE, 1);
  }
};
