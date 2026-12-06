/**
 * What lies under a battlefield: a grid of cells over the simulation field (px), each open ground, road, rubble,
 * a building or water. Built from the map when the player confirms the field (lib/battle/groundFromMap.ts) and kept
 * with the battle, so the watched fight and auto-resolve fight on the same ground. No ground = an open field (the old
 * engine exactly).
 */

export const GROUND = { OPEN: 0, ROAD: 1, RUBBLE: 2, BUILDING: 3, WATER: 4 } as const;
export type GroundKind = (typeof GROUND)[keyof typeof GROUND];

/** A building standing (at least partly) on the field. */
export interface GroundBuilding {
  /** Map feature id of the building (the LOD1 tiles' id, what a lair stores). */
  id: number;
  /** Height in metres. */
  h: number;
  /** Floor area on the field, m². */
  area: number;
  /** Mean position, field px (where its dust rises). */
  x: number;
  y: number;
}

export interface GroundData {
  cols: number;
  rows: number;
  /** Field px per cell, both ways. */
  cell: number;
  kind: Uint8Array;
  /** 1 + index into `buildings` for building cells, else 0. */
  owner: Int32Array;
  buildings: GroundBuilding[];
}

export const isBlocked = (k: number) => k >= GROUND.BUILDING;

/** Cost of crossing a cell for the route finder (open = 1): regiments prefer roads and avoid rubble. */
export const ROUTE_COST: Record<number, number> = { [GROUND.OPEN]: 1, [GROUND.ROAD]: 0.90, [GROUND.RUBBLE]: 1.8 };

/** Marching pace on a cell (open = 1). */
export const PACE: Record<number, number> = { [GROUND.OPEN]: 1, [GROUND.ROAD]: 1.25, [GROUND.RUBBLE]: 0.6 };

export const emptyGround = (cols: number, rows: number, cell: number): GroundData => ({
  cols, rows, cell,
  kind: new Uint8Array(cols * rows),
  owner: new Int32Array(cols * rows),
  buildings: [],
});

export const hasObstacles = (g: GroundData | null | undefined): g is GroundData => {
  if (!g) return false;
  for (let i = 0; i < g.kind.length; i++) if (g.kind[i] !== GROUND.OPEN) return true;
  return false;
};

/**
 * Fill a polygon (rings in cell units; even-odd, so holes stay open) with `value` by scanlines through cell centres.
 * `owner` (optional) marks building cells.
 */
export const fillPolygon = (g: GroundData, rings: [number, number][][], value: GroundKind, owner = 0) => {
  let minY = Infinity, maxY = -Infinity;
  for (const r of rings) for (const p of r) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(g.rows - 1, Math.ceil(maxY));
  const xs: number[] = [];
  for (let row = y0; row <= y1; row++) {
    const cy = row + 0.5;
    xs.length = 0;
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i];
        const [xj, yj] = r[j];
        if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) * (xj - xi)) / (yj - yi));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5));
      const b = Math.min(g.cols - 1, Math.floor(xs[k + 1] - 0.5));
      for (let col = a; col <= b; col++) {
        const c = row * g.cols + col;
        g.kind[c] = value;
        g.owner[c] = owner;
      }
    }
  }
};

/** Mark every cell within `halfWidth` cells of the polyline (cell units). `over` = kinds this may overwrite. */
export const strokeLine = (g: GroundData, line: [number, number][], halfWidth: number, value: GroundKind, over: (k: number) => boolean) => {
  const r = Math.max(0.5, halfWidth);
  const ri = Math.ceil(r);
  for (let i = 0; i + 1 < line.length; i++) {
    const [x0, y0] = line[i];
    const [x1, y1] = line[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(len / 0.5));
    for (let s = 0; s <= steps; s++) {
      const x = x0 + ((x1 - x0) * s) / steps;
      const y = y0 + ((y1 - y0) * s) / steps;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      if (cx < -ri || cy < -ri || cx > g.cols + ri || cy > g.rows + ri) continue;
      for (let yy = Math.max(0, cy - ri); yy <= Math.min(g.rows - 1, cy + ri); yy++) {
        for (let xx = Math.max(0, cx - ri); xx <= Math.min(g.cols - 1, cx + ri); xx++) {
          if ((xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2 > r * r) continue;
          const c = yy * g.cols + xx;
          if (over(g.kind[c])) { g.kind[c] = value; g.owner[c] = 0; }
        }
      }
    }
  }
};

/** Share of the cells under a rectangle (cell units, any rotation via the sampler) that are blocked. Used by scouting. */
export const blockedShare = (g: GroundData, sample: (u: number, v: number) => [number, number], n = 16): number => {
  let blocked = 0, total = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const [x, y] = sample((i + 0.5) / n, (j + 0.5) / n);
    const cx = Math.floor(x), cy = Math.floor(y);
    total++;
    if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) continue;
    if (isBlocked(g.kind[cy * g.cols + cx])) blocked++;
  }
  return total ? blocked / total : 0;
};
