/**
 * Urban terrain grid + Signed Distance Field (SDF) + gradient + local collapse patch.
 *
 * Keeps narrow Riga streets (8-16 m) passable at 2 m cell resolution and lets any
 * building collapse mid-battle with a local SDF refresh instead of a full-map rebuild.
 */

export const CELL_OPEN = 0;
export const CELL_ROAD = 1;
export const CELL_RUBBLE = 2;
export const CELL_BUILDING = 3;
export const CELL_WATER = 4;

export interface BuildingFootprint {
  id: number;
  name?: string;
  /** World metres: axis-aligned or oriented polygon vertices [x, y][]. */
  poly: [number, number][];
  heightM: number;
  collapsed: boolean;
  cx: number;
  cy: number;
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
  radiusM: number;
}

export interface UrbanGrid {
  widthM: number;
  depthM: number;
  cellM: number;
  cols: number;
  rows: number;
  kind: Uint8Array;
  /** 1-based index into buildings[] for building cells, 0 otherwise. */
  owner: Int16Array;
  /** Signed distance in metres: >0 open ground distance to wall, <=0 inside obstacle. */
  sdf: Float32Array;
  /** Unit normal pointing away from walls (toward open ground), packed as Float32. */
  gradX: Float32Array;
  gradY: Float32Array;
  buildings: BuildingFootprint[];
  version: number;
}

export const isSolid = (k: number): boolean => k === CELL_BUILDING || k === CELL_WATER;

export const cellRouteCost = (k: number): number => {
  if (k === CELL_ROAD) return 0.65;
  if (k === CELL_RUBBLE) return 1.75;
  return 1.0;
};

export const cellPace = (k: number): number => {
  if (k === CELL_ROAD) return 1.22;
  if (k === CELL_RUBBLE) return 0.62;
  return 1.0;
};

export function createUrbanGrid(widthM: number, depthM: number, cellM = 2): UrbanGrid {
  const cols = Math.ceil(widthM / cellM);
  const rows = Math.ceil(depthM / cellM);
  const n = cols * rows;
  return {
    widthM,
    depthM,
    cellM,
    cols,
    rows,
    kind: new Uint8Array(n),
    owner: new Int16Array(n),
    sdf: new Float32Array(n),
    gradX: new Float32Array(n),
    gradY: new Float32Array(n),
    buildings: [],
    version: 1,
  };
}

/** Point-in-polygon fill by cell-centre scanline (same convention as lib/battle/ground.ts). */
function fillPoly(
  g: UrbanGrid,
  poly: [number, number][],
  kind: number,
  ownerId = 0,
): { minCol: number; maxCol: number; minRow: number; maxRow: number } {
  const { cols, rows, cellM } = g;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of poly) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const r0 = Math.max(0, Math.floor(minY / cellM));
  const r1 = Math.min(rows - 1, Math.ceil(maxY / cellM));
  let minCol = cols - 1;
  let maxCol = 0;
  let minRow = rows - 1;
  let maxRow = 0;
  const xs: number[] = [];

  for (let row = r0; row <= r1; row++) {
    const cy = (row + 0.5) * cellM;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if ((yi > cy) !== (yj > cy)) {
        xs.push(xi + ((cy - yi) * (xj - xi)) / (yj - yi));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k] / cellM - 0.5));
      const c1 = Math.min(cols - 1, Math.floor(xs[k + 1] / cellM - 0.5));
      for (let col = c0; col <= c1; col++) {
        const idx = row * cols + col;
        g.kind[idx] = kind;
        g.owner[idx] = ownerId;
        if (col < minCol) minCol = col;
        if (col > maxCol) maxCol = col;
        if (row < minRow) minRow = row;
        if (row > maxRow) maxRow = row;
      }
    }
  }
  return { minCol, maxCol, minRow, maxRow };
}

export function addRoad(g: UrbanGrid, x0: number, y0: number, x1: number, y1: number, halfWidthM: number): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * halfWidthM;
  const ny = (dx / len) * halfWidthM;
  const poly: [number, number][] = [
    [x0 + nx, y0 + ny],
    [x1 + nx, y1 + ny],
    [x1 - nx, y1 - ny],
    [x0 - nx, y0 - ny],
  ];
  // Roads paint over open or water (bridges), never over existing buildings.
  const { cols, rows, cellM } = g;
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of poly) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const r0 = Math.max(0, Math.floor(minY / cellM));
  const r1 = Math.min(rows - 1, Math.ceil(maxY / cellM));
  const xs: number[] = [];
  for (let row = r0; row <= r1; row++) {
    const cy = (row + 0.5) * cellM;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k] / cellM - 0.5));
      const c1 = Math.min(cols - 1, Math.floor(xs[k + 1] / cellM - 0.5));
      for (let col = c0; col <= c1; col++) {
        const idx = row * cols + col;
        if (g.kind[idx] !== CELL_BUILDING) g.kind[idx] = CELL_ROAD;
      }
    }
  }
}

export function addWaterRect(g: UrbanGrid, x: number, y: number, w: number, h: number): void {
  fillPoly(g, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], CELL_WATER, 0);
}

export function addBuilding(
  g: UrbanGrid,
  poly: [number, number][],
  heightM = 16,
  name?: string,
): BuildingFootprint {
  const id = g.buildings.length + 1;
  const bounds = fillPoly(g, poly, CELL_BUILDING, id);
  let cx = 0;
  let cy = 0;
  for (const [x, y] of poly) { cx += x; cy += y; }
  cx /= poly.length;
  cy /= poly.length;
  let maxR = 4;
  for (const [x, y] of poly) maxR = Math.max(maxR, Math.hypot(x - cx, y - cy));
  const b: BuildingFootprint = {
    id,
    name,
    poly,
    heightM,
    collapsed: false,
    cx,
    cy,
    ...bounds,
    radiusM: maxR,
  };
  g.buildings.push(b);
  return b;
}

export function addRotatedRectBuilding(
  g: UrbanGrid,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad = 0,
  heightM = 16,
  name?: string,
): BuildingFootprint {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const hw = w / 2;
  const hh = h / 2;
  const pts: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([lx, ly]) => [cx + lx * c - ly * s, cy + lx * s + ly * c]);
  return addBuilding(g, pts, heightM, name);
}

/**
 * Recompute signed distance field + gradient.
 * Pass optional dirty window (in cells) for fast local updates on building collapse.
 */
export function recomputeSDF(
  g: UrbanGrid,
  win?: { c0: number; c1: number; r0: number; r1: number },
): void {
  const { cols, rows, cellM, kind, sdf, gradX, gradY } = g;
  const SQRT2 = Math.SQRT2;
  const c0 = win ? Math.max(0, win.c0) : 0;
  const c1 = win ? Math.min(cols - 1, win.c1) : cols - 1;
  const r0 = win ? Math.max(0, win.r0) : 0;
  const r1 = win ? Math.min(rows - 1, win.r1) : rows - 1;

  const wCols = c1 - c0 + 1;
  const wRows = r1 - r0 + 1;
  const wn = wCols * wRows;
  const outDist = new Float32Array(wn);
  const inDist = new Float32Array(wn);
  const BIG = 1e6;

  // Initialise local window; keep border cells seeded from existing SDF when patching locally.
  for (let r = 0; r < wRows; r++) {
    const gr = r0 + r;
    for (let c = 0; c < wCols; c++) {
      const gc = c0 + c;
      const gi = gr * cols + gc;
      const wi = r * wCols + c;
      const solid = isSolid(kind[gi]);
      const onEdge = win && (r === 0 || r === wRows - 1 || c === 0 || c === wCols - 1);
      if (onEdge) {
        const cur = sdf[gi] / cellM;
        outDist[wi] = solid ? 0 : Math.max(0, cur);
        inDist[wi] = solid ? Math.max(0, -cur) : 0;
      } else {
        outDist[wi] = solid ? 0 : BIG;
        inDist[wi] = solid ? BIG : 0;
      }
    }
  }

  const chamfer = (arr: Float32Array) => {
    for (let r = 0; r < wRows; r++) {
      for (let c = 0; c < wCols; c++) {
        const i = r * wCols + c;
        let v = arr[i];
        if (c > 0) v = Math.min(v, arr[i - 1] + 1);
        if (r > 0) v = Math.min(v, arr[i - wCols] + 1);
        if (c > 0 && r > 0) v = Math.min(v, arr[i - wCols - 1] + SQRT2);
        if (c < wCols - 1 && r > 0) v = Math.min(v, arr[i - wCols + 1] + SQRT2);
        arr[i] = v;
      }
    }
    for (let r = wRows - 1; r >= 0; r--) {
      for (let c = wCols - 1; c >= 0; c--) {
        const i = r * wCols + c;
        let v = arr[i];
        if (c < wCols - 1) v = Math.min(v, arr[i + 1] + 1);
        if (r < wRows - 1) v = Math.min(v, arr[i + wCols] + 1);
        if (c < wCols - 1 && r < wRows - 1) v = Math.min(v, arr[i + wCols + 1] + SQRT2);
        if (c > 0 && r < wRows - 1) v = Math.min(v, arr[i + wCols - 1] + SQRT2);
        arr[i] = v;
      }
    }
  };

  chamfer(outDist);
  chamfer(inDist);

  for (let r = 0; r < wRows; r++) {
    const gr = r0 + r;
    for (let c = 0; c < wCols; c++) {
      const gc = c0 + c;
      const gi = gr * cols + gc;
      const wi = r * wCols + c;
      // Offset by 0.5 cell so zero-crossing sits on the actual wall face, not a full cell away.
      sdf[gi] = isSolid(kind[gi])
        ? -(inDist[wi] - 0.5) * cellM
        : Math.max(0.1, (outDist[wi] - 0.5) * cellM);
    }
  }

  // Central-difference gradient (points from inside walls out into open streets).
  const gR0 = Math.max(0, r0 - 1);
  const gR1 = Math.min(rows - 1, r1 + 1);
  const gC0 = Math.max(0, c0 - 1);
  const gC1 = Math.min(cols - 1, c1 + 1);
  for (let r = gR0; r <= gR1; r++) {
    for (let c = gC0; c <= gC1; c++) {
      const i = r * cols + c;
      const l = sdf[r * cols + Math.max(0, c - 1)];
      const ri = sdf[r * cols + Math.min(cols - 1, c + 1)];
      const u = sdf[Math.max(0, r - 1) * cols + c];
      const d = sdf[Math.min(rows - 1, r + 1) * cols + c];
      const gx = ri - l;
      const gy = d - u;
      const len = Math.hypot(gx, gy);
      if (len > 1e-5) {
        gradX[i] = gx / len;
        gradY[i] = gy / len;
      } else {
        gradX[i] = 0;
        gradY[i] = 0;
      }
    }
  }
}

/** Collapse a building into passable rubble and locally refresh SDF (~0.3 ms). */
export function collapseBuilding(
  g: UrbanGrid,
  buildingId: number,
): { b: BuildingFootprint; dirty: { c0: number; c1: number; r0: number; r1: number } } | null {
  const b = g.buildings[buildingId - 1];
  if (!b || b.collapsed) return null;
  b.collapsed = true;
  const { cols } = g;
  for (let r = b.minRow; r <= b.maxRow; r++) {
    for (let c = b.minCol; c <= b.maxCol; c++) {
      const i = r * cols + c;
      if (g.owner[i] === b.id) {
        g.kind[i] = CELL_RUBBLE;
        g.owner[i] = 0;
      }
    }
  }
  const pad = 16; // 32 m clearance propagation radius
  const dirty = {
    c0: Math.max(0, b.minCol - pad),
    c1: Math.min(g.cols - 1, b.maxCol + pad),
    r0: Math.max(0, b.minRow - pad),
    r1: Math.min(g.rows - 1, b.maxRow + pad),
  };
  recomputeSDF(g, dirty);
  g.version++;
  return { b, dirty };
}

/** Bilinear SDF + gradient sample at world metre coordinates (x, y). */
export function sampleSDF(
  g: UrbanGrid,
  x: number,
  y: number,
  out: { dist: number; gx: number; gy: number },
): void {
  const fx = x / g.cellM - 0.5;
  const fy = y / g.cellM - 0.5;
  const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor(fy)));
  const c1 = Math.min(g.cols - 1, c0 + 1);
  const r1 = Math.min(g.rows - 1, r0 + 1);
  const tx = Math.max(0, Math.min(1, fx - c0));
  const ty = Math.max(0, Math.min(1, fy - r0));
  const i00 = r0 * g.cols + c0;
  const i10 = r0 * g.cols + c1;
  const i01 = r1 * g.cols + c0;
  const i11 = r1 * g.cols + c1;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  out.dist = g.sdf[i00] * w00 + g.sdf[i10] * w10 + g.sdf[i01] * w01 + g.sdf[i11] * w11;
  const gx = g.gradX[i00] * w00 + g.gradX[i10] * w10 + g.gradX[i01] * w01 + g.gradX[i11] * w11;
  const gy = g.gradY[i00] * w00 + g.gradY[i10] * w10 + g.gradY[i01] * w01 + g.gradY[i11] * w11;
  const len = Math.hypot(gx, gy);
  if (len > 1e-5) {
    out.gx = gx / len;
    out.gy = gy / len;
  } else {
    out.gx = 0;
    out.gy = 0;
  }
}

/** Measure open lateral width perpendicular to (hx, hy) at (x, y), capped at maxHalfM each side. */
export function measureCorridorWidth(
  g: UrbanGrid,
  x: number,
  y: number,
  hx: number,
  hy: number,
  maxHalfM: number,
): { left: number; right: number } {
  const rx = -hy;
  const ry = hx;
  const step = g.cellM * 0.75;
  const cast = (sign: number): number => {
    for (let d = 0; d <= maxHalfM; d += step) {
      const px = x + rx * d * sign;
      const py = y + ry * d * sign;
      const c = Math.floor(px / g.cellM);
      const r = Math.floor(py / g.cellM);
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return d;
      if (isSolid(g.kind[r * g.cols + c])) return Math.max(0, d - g.cellM * 0.4);
    }
    return maxHalfM;
  };
  return { left: cast(-1), right: cast(1) };
}

export function buildingAt(g: UrbanGrid, x: number, y: number): BuildingFootprint | null {
  const c = Math.floor(x / g.cellM);
  const r = Math.floor(y / g.cellM);
  if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return null;
  const o = g.owner[r * g.cols + c];
  return o > 0 ? g.buildings[o - 1] ?? null : null;
}

/** Build a Riga Old-Town-inspired battlefield with city blocks, narrow streets, central plaza, and Daugava canal. */
export function buildRigaScenario(kind: 'old_town' | 'twin_avenues' | 'bridge_plaza'): UrbanGrid {
  const g = createUrbanGrid(920, 560, 2);

  if (kind === 'old_town') {
    // Major avenues + narrow cross-streets (10-16 m wide) around central Town Hall square.
    addRoad(g, 0, 280, 920, 280, 9);
    addRoad(g, 0, 152, 920, 152, 6);
    addRoad(g, 0, 408, 920, 408, 6);
    addRoad(g, 290, 0, 290, 560, 7);
    addRoad(g, 460, 0, 460, 560, 10);
    addRoad(g, 630, 0, 630, 560, 7);

    // West Riga blocks (near Undead advance)
    addRotatedRectBuilding(g, 336, 214, 62, 46, 0.04, 18, 'Guild House');
    addRotatedRectBuilding(g, 342, 344, 66, 48, -0.03, 16, 'Warehouse');
    addRotatedRectBuilding(g, 340, 88, 72, 42, 0.02, 15, 'North Row');
    addRotatedRectBuilding(g, 342, 472, 74, 44, -0.02, 15, 'South Row');

    // Central Old Town blocks flanking the central plaza (splits armies naturally!)
    addRotatedRectBuilding(g, 460, 200, 74, 44, 0.0, 24, 'St. Peter Spire');
    addRotatedRectBuilding(g, 460, 360, 74, 44, 0.0, 20, 'Blackheads Hall');
    addRotatedRectBuilding(g, 460, 86, 86, 44, 0.03, 17, 'Cathedral Cloister');
    addRotatedRectBuilding(g, 460, 476, 86, 44, -0.03, 17, 'Daugava Granary');

    // East Riga blocks (near Living defenders)
    addRotatedRectBuilding(g, 582, 216, 62, 46, -0.04, 18, 'Arsenal');
    addRotatedRectBuilding(g, 578, 344, 64, 48, 0.03, 16, 'Bell Foundry');
    addRotatedRectBuilding(g, 580, 88, 70, 42, -0.02, 15, 'Bastion Annex');
    addRotatedRectBuilding(g, 580, 472, 72, 44, 0.02, 15, 'River Keep');
  } else if (kind === 'twin_avenues') {
    // Huge central citadel blocks forcing armies to split through 3 streets + flank alleys.
    addRoad(g, 0, 280, 920, 280, 11);
    addRoad(g, 0, 110, 920, 110, 9);
    addRoad(g, 0, 450, 920, 450, 9);
    addRoad(g, 460, 0, 460, 560, 8);

    addRotatedRectBuilding(g, 390, 195, 110, 82, 0, 22, 'West Citadel North');
    addRotatedRectBuilding(g, 390, 365, 110, 82, 0, 22, 'West Citadel South');
    addRotatedRectBuilding(g, 535, 195, 110, 82, 0, 22, 'East Citadel North');
    addRotatedRectBuilding(g, 535, 365, 110, 82, 0, 22, 'East Citadel South');
    addRotatedRectBuilding(g, 460, 34, 130, 36, 0, 16, 'North Wall');
    addRotatedRectBuilding(g, 460, 526, 130, 36, 0, 16, 'South Wall');
  } else {
    // Canal + 3 bridges + plaza ambush (shows water chokepoints + bridge pushes + breakthroughs!)
    addWaterRect(g, 434, 0, 52, 560);
    // 3 bridges across the canal
    addRoad(g, 0, 115, 920, 115, 13);
    addRoad(g, 0, 280, 920, 280, 18);
    addRoad(g, 0, 445, 920, 445, 13);
    // Bridgehead houses
    addRotatedRectBuilding(g, 355, 196, 56, 58, 0.02, 18, 'West Tollhouse');
    addRotatedRectBuilding(g, 355, 364, 56, 58, -0.02, 18, 'West Mill');
    addRotatedRectBuilding(g, 565, 196, 56, 58, -0.02, 18, 'East Watch');
    addRotatedRectBuilding(g, 565, 364, 56, 58, 0.02, 18, 'East Barracks');
  }

  recomputeSDF(g);
  return g;
}
