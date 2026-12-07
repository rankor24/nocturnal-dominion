/// <reference lib="webworker" />
import { Nav, type SeededField } from './nav';

export type NavWorkerInMessage =
  | { type: 'init'; cols: number; rows: number; cell: number; kind: Uint8Array }
  | { type: 'syncKind'; kind: Uint8Array }
  | { type: 'build'; team: 0 | 1; jobId: number; seeds: Int32Array; seedCount: number; cong: Uint8Array | null };

export type NavWorkerOutMessage = {
  type: 'field';
  team: 0 | 1;
  jobId: number;
  rgba: Float32Array;
};

let nav: Nav | null = null;
let field: SeededField | null = null;
let seedsBuf = new Int32Array(0);

const workerSelf = self as unknown as DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<NavWorkerInMessage>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    const n = msg.cols * msg.rows;
    nav = new Nav({
      cols: msg.cols,
      rows: msg.rows,
      cell: msg.cell,
      kind: msg.kind,
      owner: new Int32Array(n),
      buildings: [],
    });
    field = {
      dist: new Float32Array(n),
      dx: new Float32Array(n),
      dy: new Float32Array(n),
    };
    seedsBuf = new Int32Array(n);
    return;
  }
  if (msg.type === 'syncKind') {
    if (!nav) return;
    nav.g.kind.set(msg.kind);
    nav.refresh();
    return;
  }
  if (msg.type === 'build') {
    if (!nav || !field) return;
    const n = field.dist.length;
    const count = Math.min(msg.seedCount, msg.seeds.length);
    nav.seededField(msg.seeds, count, field, msg.cong);
    const { dist, dx, dy } = field;
    const rgba = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const d = dist[i];
      rgba[o] = Number.isFinite(d) ? d : 1e9;
      rgba[o + 1] = dx[i];
      rgba[o + 2] = dy[i];
      rgba[o + 3] = 1.0;
    }
    const out: NavWorkerOutMessage = { type: 'field', team: msg.team, jobId: msg.jobId, rgba };
    workerSelf.postMessage(out, [rgba.buffer]);
  }
};
