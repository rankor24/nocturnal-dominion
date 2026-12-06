import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { clampWidthM, facingOf, footprintM, HostPlace } from './host';
import { GROUND, GroundData, isBlocked } from './ground';

/**
 * Deployment by hand (docs/plans/2026-11-28-show-the-whole-host_v3.md, Boris 2026-11-28: "player must place army shape
 * manually at the start like Total War games").
 *
 * The player's army is cut into pieces he makes himself: it starts as one piece per unit type (army stack), Split cuts
 * a piece in two, Merge joins two pieces of the same stack. Each piece he places by drawing its front on the ground.
 * In battle every piece is its own regiment (uid `<stack uid>#<n>`); afterwards they are added back into their stack.
 * Nothing here places a piece by itself, except the "Auto-deploy" button and a remembered placement.
 */

export interface DeployPiece {
  id: string;
  stackUid: string;
  defId: string;
  count: number;
  /** Where it stands; null = still in the tray. */
  place: HostPlace | null;
}

/** One remembered piece: its share of its stack, and where it stood (metres from the field's centre). */
export interface RememberedPiece { stackUid: string; share: number; xM: number; yM: number; widthM: number; angle: number }

export const stackOfPiece = (uid: string) => uid.split('#')[0];

let serial = 0;
const newId = (stackUid: string) => `${stackUid}#${(++serial).toString(36)}`;

/** Every stack as one piece in the tray. */
export const piecesFromArmy = (army: ArmyStack[]): DeployPiece[] =>
  army.filter(s => s.count > 0).map(s => ({ id: newId(s.uid), stackUid: s.uid, defId: s.defId, count: s.count, place: null }));

/** The last placement, fitted to this army: shares of each stack as remembered; stacks not remembered go to the tray. */
export const piecesFromMemory = (army: ArmyStack[], memory: RememberedPiece[] | undefined): DeployPiece[] => {
  if (!memory?.length) return piecesFromArmy(army);
  const out: DeployPiece[] = [];
  for (const s of army) {
    if (s.count <= 0) continue;
    const mine = memory.filter(m => m.stackUid === s.uid && m.share > 0);
    if (!mine.length) { out.push({ id: newId(s.uid), stackUid: s.uid, defId: s.defId, count: s.count, place: null }); continue; }
    const shareSum = mine.reduce((a, m) => a + m.share, 0);
    let left = s.count;
    mine.forEach((m, i) => {
      // Never more men than the stack has left: with fewer survivors than remembered pieces, the last pieces get none.
      const count = Math.min(left, i === mine.length - 1 ? left : Math.max(1, Math.min(left - (mine.length - 1 - i), Math.round((s.count * m.share) / shareSum))));
      left -= count;
      if (count <= 0) return;
      out.push({ id: newId(s.uid), stackUid: s.uid, defId: s.defId, count, place: { xM: m.xM, yM: m.yM, widthM: clampWidthM(s.defId, count, m.widthM), angle: m.angle } });
    });
  }
  return out;
};

export const rememberPieces = (pieces: DeployPiece[], army: ArmyStack[]): RememberedPiece[] => {
  const total = new Map(army.map(s => [s.uid, Math.max(1, s.count)] as const));
  return pieces.filter(p => p.place).map(p => ({ stackUid: p.stackUid, share: p.count / (total.get(p.stackUid) ?? p.count), ...p.place! }));
};

/** The four corners of a placed player piece, metres from the field's centre, and its depth. */
export const pieceCorners = (p: DeployPiece): { corners: [number, number][]; depthM: number; widthM: number } => {
  const place = p.place!;
  const fp = footprintM(p.defId, p.count, place.widthM);
  const { fx, fy } = facingOf('PLAYER', place.angle);
  const rx = -fy, ry = fx, hw = fp.widthM / 2, hd = fp.depthM / 2;
  const corners = ([[-1, 1], [1, 1], [1, -1], [-1, -1]] as const).map(([a, b]) => [place.xM + rx * hw * a + fx * hd * b, place.yM + ry * hw * a + fy * hd * b] as [number, number]);
  return { corners, depthM: fp.depthM, widthM: fp.widthM };
};

/** Is the point (metres from the field's centre) on this placed piece? */
export const pieceContains = (p: DeployPiece, xM: number, yM: number) => {
  if (!p.place) return false;
  const fp = footprintM(p.defId, p.count, p.place.widthM);
  const { fx, fy } = facingOf('PLAYER', p.place.angle);
  const dx = xM - p.place.xM, dy = yM - p.place.yM;
  const along = dx * fx + dy * fy, across = dx * -fy + dy * fx;
  return Math.abs(across) <= Math.max(4, fp.widthM / 2) && Math.abs(along) <= Math.max(4, fp.depthM / 2);
};

/**
 * Put `pieces` side by side along a front drawn from a to b (metres from the field's centre). Each gets a share of the
 * line by its men; the pieces face away from the player's side of the line. Returns the placed pieces and the readout.
 */
export const placeAlong = (pieces: DeployPiece[], a: { x: number; y: number }, b: { x: number; y: number }): DeployPiece[] => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1 || pieces.length === 0) return pieces;
  let rx = dx / len, ry = dy / len;
  // The player faces "up" the field (-y): the front's right-hand vector must make the facing point that way.
  let angle = Math.atan2(ry, rx);
  const f = facingOf('PLAYER', angle);
  if (f.fy > 0) { angle += Math.PI; rx = -rx; ry = -ry; }
  angle = Math.atan2(Math.sin(angle), Math.cos(angle));
  const facing = facingOf('PLAYER', angle);
  const gap = pieces.length > 1 ? Math.min(6, len * 0.02) : 0;
  const usable = Math.max(1, len - gap * (pieces.length - 1));
  const total = pieces.reduce((s, p) => s + p.count, 0);
  // Start from the end of the line on the piece's left (looking the way it faces).
  const start = { x: (a.x + b.x) / 2 - rx * len / 2, y: (a.y + b.y) / 2 - ry * len / 2 };
  let cursor = 0;
  return pieces.map(p => {
    const want = (usable * p.count) / total;
    const widthM = clampWidthM(p.defId, p.count, want);
    const mid = cursor + want / 2;
    cursor += want + gap;
    const fx0 = start.x + rx * mid, fy0 = start.y + ry * mid; // middle of this piece's front
    const depth = footprintM(p.defId, p.count, widthM).depthM;
    return { ...p, place: { xM: fx0 - facing.fx * depth / 2, yM: fy0 - facing.fy * depth / 2, widthM, angle } };
  });
};

/** Cut a piece into two equal pieces; a placed one becomes two halves side by side on the same front. */
export const splitPiece = (pieces: DeployPiece[], id: string): DeployPiece[] => {
  const p = pieces.find(q => q.id === id);
  if (!p || p.count < 2) return pieces;
  const a = Math.ceil(p.count / 2), b = p.count - a;
  const one: DeployPiece = { ...p, id: newId(p.stackUid), count: a, place: null };
  const two: DeployPiece = { ...p, id: newId(p.stackUid), count: b, place: null };
  if (p.place) {
    const fp = footprintM(p.defId, p.count, p.place.widthM);
    const { fx, fy } = facingOf('PLAYER', p.place.angle);
    const rx = -fy, ry = fx;
    const front = { x: p.place.xM + fx * fp.depthM / 2, y: p.place.yM + fy * fp.depthM / 2 };
    const left = { x: front.x - rx * fp.widthM / 2, y: front.y - ry * fp.widthM / 2 };
    const right = { x: front.x + rx * fp.widthM / 2, y: front.y + ry * fp.widthM / 2 };
    const [pa, pb] = placeAlong([one, two], left, right);
    return pieces.flatMap(q => (q.id === id ? [pa, pb] : [q]));
  }
  return pieces.flatMap(q => (q.id === id ? [one, two] : [q]));
};

/** Join two pieces of the same stack. The joined piece keeps the first one's place, its front as wide as both together. */
export const mergePieces = (pieces: DeployPiece[], idA: string, idB: string): DeployPiece[] => {
  const a = pieces.find(q => q.id === idA), b = pieces.find(q => q.id === idB);
  if (!a || !b || a === b || a.stackUid !== b.stackUid) return pieces;
  const count = a.count + b.count;
  const base = a.place ?? b.place;
  const widthM = base ? clampWidthM(a.defId, count, (a.place?.widthM ?? 0) + (b.place?.widthM ?? 0) || base.widthM) : 0;
  const merged: DeployPiece = { ...a, count, place: base ? { ...base, widthM } : null };
  return pieces.filter(q => q.id !== idB).map(q => (q.id === idA ? merged : q));
};

/** The pieces as army stacks for the engine (placed ones only), each with its share of its stack's wounds. */
export const piecesToArmy = (pieces: DeployPiece[], army: ArmyStack[]): ArmyStack[] => {
  const byUid = new Map(army.map(s => [s.uid, s] as const));
  return pieces.filter(p => p.place && p.count > 0).flatMap(p => {
    const s = byUid.get(p.stackUid);
    if (!s) return [];
    const hp = UNIT_DEFINITIONS[s.defId]?.baseStats.hp ?? 1;
    const totalHp = Math.max(1, Math.min(p.count * hp, (s.totalHp * p.count) / Math.max(1, s.count)));
    return [{ ...s, uid: p.id, count: p.count, totalHp, upgrades: [...(s.upgrades ?? [])], equippedItems: [...(s.equippedItems ?? [])] }];
  });
};

/** After the battle: pieces added back into their stacks (stacks are matched by the part of the uid before '#'). */
export const mergeBack = (pieces: ArmyStack[], army: ArmyStack[]): ArmyStack[] => {
  const sum = new Map<string, { count: number; totalHp: number }>();
  for (const p of pieces) {
    const k = stackOfPiece(p.uid);
    const t = sum.get(k) ?? { count: 0, totalHp: 0 };
    t.count += Math.max(0, p.count);
    t.totalHp += Math.max(0, p.totalHp);
    sum.set(k, t);
  }
  return army.flatMap(s => {
    const t = sum.get(s.uid);
    if (!t || t.count <= 0) return [];
    return [{ ...s, count: t.count, totalHp: Math.round(t.totalHp) }];
  });
};

/** Does a placed piece fit: inside the field, and not more than a third of it on buildings or water? */
export const pieceFits = (p: DeployPiece, field: { widthM: number; depthM: number }, ground: GroundData | null, mPerPx: number) => {
  if (!p.place) return false;
  const { corners } = pieceCorners(p);
  for (const [x, y] of corners) if (Math.abs(x) > field.widthM / 2 || Math.abs(y) > field.depthM / 2) return false;
  if (!ground) return true;
  let blocked = 0, n = 0;
  const [c0, c1, , c3] = corners;
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    const u = i / 6, v = j / 6;
    const x = c0[0] + (c1[0] - c0[0]) * u + (c3[0] - c0[0]) * v;
    const y = c0[1] + (c1[1] - c0[1]) * u + (c3[1] - c0[1]) * v;
    const col = Math.floor((x + field.widthM / 2) / mPerPx / ground.cell);
    const row = Math.floor((y + field.depthM / 2) / mPerPx / ground.cell);
    n++;
    if (col < 0 || row < 0 || col >= ground.cols || row >= ground.rows) continue;
    const k = ground.kind[row * ground.cols + col];
    if (isBlocked(k) && k !== GROUND.RUBBLE) blocked++;
  }
  return blocked / n <= 1 / 3;
};
