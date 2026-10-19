"""
Riga LOD2 (Riga City Council open data, CC BY 4.0), one neighbourhood -> compact roof mesh + ground outlines.

Two source formats, same output:
  python extract_lod2.py gdb raw/centrs_lod2.gdb.zip Centrs_LOD2 out_lod2_centrs
  python extract_lod2.py obj raw/vecpilseta_lod2.obj out_lod2_vecpilseta

Outputs: <out>.npz (mesh), <out>_footprints.pkl (ground outline per building, web mercator), <out>.json.
Triangles facing down (floors) are dropped, every building stands on the ground (its lowest point is height 0),
and all neighbourhoods share one origin so their meshes can be merged by pack_lod2.py.
"""
import json
import pickle
import struct
import sys

import numpy as np
from pyproj import Transformer
from shapely import polygons, unary_union

R = 6378137.0
# Shared origin for every neighbourhood.
ORIGIN_LON, ORIGIN_LAT = 24.115, 56.953
ORIGIN_X = np.radians(ORIGIN_LON) * R
ORIGIN_Y = np.log(np.tan(np.pi / 4 + np.radians(ORIGIN_LAT) / 2)) * R
STRETCH = 1.0 / np.cos(np.radians(ORIGIN_LAT))  # mercator metres per ground metre at Riga's latitude
QUANTUM = 0.08 * STRETCH  # positions are stored in 8 cm steps of ground distance

to_wgs = Transformer.from_crs('EPSG:3059', 'EPSG:4326', always_xy=True)

TRI = np.dtype([('bo', 'u1'), ('t', '<u4'), ('rings', '<u4'), ('np', '<u4'), ('xyz', '<f8', (4, 3))])
assert TRI.itemsize == 109


# ---------------------------------------------------------------- readers: each returns [ (n,3,3) LKS-92 triangles per building ]
def _tins(wkb: bytes):
    """Just the TIN parts of a building (always readable). Returns (triangles list, offset after the TINs)."""
    n_sub = struct.unpack('<I', wkb[5:9])[0]
    off, parts = 9, []
    for _ in range(n_sub):
        t2, k = struct.unpack('<II', wkb[off + 1:off + 9])
        if t2 != 1016:
            break
        parts.append(np.frombuffer(wkb, dtype=TRI, offset=off + 9, count=k)['xyz'][:, :3, :])
        off += 9 + k * 109
    return parts, off


def _polygons(wkb: bytes, off: int):
    """The multipolygon after the TINs: the triangles the TIN parts do not contain."""
    k = struct.unpack('<I', wkb[off + 5:off + 9])[0]
    off += 9
    tris = []
    for _ in range(k):
        n_rings = struct.unpack('<I', wkb[off + 5:off + 9])[0]
        off += 9
        for r in range(n_rings):
            npts = struct.unpack('<I', wkb[off:off + 4])[0]
            pts = np.frombuffer(wkb, dtype='<f8', offset=off + 4, count=npts * 3).reshape(npts, 3)
            off += 4 + npts * 24
            if r == 0:
                ring = pts[:-1]  # drop the closing point
                for j in range(1, len(ring) - 1):  # fan-triangulate anything bigger than a triangle
                    tris.append((ring[0], ring[j], ring[j + 1]))
    return np.array(tris) if tris else None


def read_gdb(path: str, layer: str):
    """Each building: TIN parts, then a multipolygon of the REMAINING triangles. Together they are the whole shell."""
    import pyogrio
    meta, fids, geoms, _fields = pyogrio.raw.read('/vsizip/' + path, layer=layer)
    buildings, odd = [], 0
    for wkb in geoms:
        parts, off = _tins(wkb)
        try:
            extra = _polygons(wkb, off)
            if extra is not None:
                parts.append(extra)
        except (struct.error, ValueError):
            odd += 1  # unusual layout: keep the TIN faces we could read
        if parts:
            buildings.append(np.concatenate(parts))
    print('buildings', len(buildings), '| with an unusual layout (TIN faces only):', odd)
    return buildings


def read_obj(path: str):
    """OBJ without groups: rebuild buildings as connected pieces of mesh (faces that share a vertex)."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    verts, faces = [], []
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('v '):
                verts.append(line.split()[1:4])
            elif line.startswith('f '):
                ids = [int(tok.split('/')[0]) for tok in line.split()[1:]]
                for k in range(1, len(ids) - 1):  # fan-triangulate quads and larger
                    faces.append((ids[0] - 1, ids[k] - 1, ids[k + 1] - 1))
    verts = np.array(verts, dtype=np.float64)
    # This OBJ stores local metres; register_obj.py finds where they sit in LKS-92 and writes <obj>.offset.json
    off = json.load(open(path + '.offset.json'))
    verts[:, 0] += off['offset_x']
    verts[:, 1] += off['offset_y']
    faces = np.array(faces, dtype=np.int64)
    print('obj vertices', len(verts), 'triangles', len(faces))
    # vertices joined by a face belong to the same building
    rows = np.concatenate([faces[:, 0], faces[:, 1]])
    cols = np.concatenate([faces[:, 1], faces[:, 2]])
    graph = coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(verts), len(verts)))
    n, label = connected_components(graph, directed=False)
    face_building = label[faces[:, 0]]
    order = np.argsort(face_building, kind='stable')
    faces, face_building = faces[order], face_building[order]
    bounds = np.flatnonzero(np.diff(face_building)) + 1
    buildings = [verts[chunk] for chunk in np.split(faces, bounds)]  # (n,3,3)
    print('buildings (connected pieces)', len(buildings))
    return buildings


# ---------------------------------------------------------------- shared processing
GROUND = 0.4  # a triangle whose every corner is below this height (metres above the building's lowest point) is floor


def process(buildings, out):
    all_tris, bld_idx = [], []
    for i, t in enumerate(buildings):
        t = np.array(t, dtype=np.float64, copy=True)
        t[:, :, 2] -= t[:, :, 2].min()  # stand on the ground
        all_tris.append(t)
        bld_idx.append(np.full(len(t), i, dtype=np.int32))
    tris = np.concatenate(all_tris)
    idx = np.concatenate(bld_idx)
    print('triangles', len(tris))

    # Triangle winding is not consistent in every neighbourhood (some patches face in, some out), so floors are found by
    # position, not by which way they face: floor = every corner at ground level. Degenerate slivers go too.
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    ln = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    floor = tris[:, :, 2].max(axis=1) < GROUND
    keep = (ln > 1e-6) & ~floor
    print('floors dropped', int(floor.sum()), '| degenerate dropped', int((ln <= 1e-6).sum()))

    # LKS-92 -> WGS84 -> web mercator metres (x east, y north) for every triangle
    flat = tris.reshape(-1, 3)
    lon, lat = to_wgs.transform(flat[:, 0], flat[:, 1])
    mx = np.radians(lon) * R
    my = np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) * R
    xy_all = np.column_stack([mx, my]).reshape(-1, 3, 2)

    # ground outline per building (absolute web mercator): all its triangles seen from above (walls project to slivers,
    # roofs and floors to the footprint), so the result does not depend on triangle winding.
    # Used to hide the plainer LOD1 copy of the same building.
    foot = {}
    for i in np.unique(idx):
        sel = np.where((idx == i) & (ln > 1e-6))[0]
        if len(sel):
            shp = unary_union(polygons(xy_all[sel]))
            if not shp.is_empty:
                foot[int(i)] = shp.wkb
    # Safe: written here and read only by build_tiles.py in the same folder, never downloaded.
    pickle.dump(foot, open(out + '_footprints.pkl', 'wb'))
    print('outlines', len(foot))

    tris, idx = tris[keep], idx[keep]
    mx = mx.reshape(-1, 3)[keep].reshape(-1)
    my = my.reshape(-1, 3)[keep].reshape(-1)
    flat = tris.reshape(-1, 3)
    pos = np.column_stack([mx - ORIGIN_X, my - ORIGIN_Y, flat[:, 2] * STRETCH])  # z scaled so shapes keep their proportions
    print('kept', len(tris), 'triangles | area (mercator m)', round(np.ptp(mx)), 'x', round(np.ptp(my)), '| tallest', round(flat[:, 2].max(), 1), 'm')

    # weld identical vertices after quantising
    qi = np.round(pos / QUANTUM).astype(np.int32)
    assert np.abs(qi).max() < 32767, 'positions do not fit in int16'
    uniq, inverse = np.unique(qi, axis=0, return_inverse=True)
    indices = inverse.reshape(-1, 3).astype(np.uint32)
    print('vertices', len(uniq), 'triangles', len(indices))

    heights = np.zeros(len(buildings), dtype=np.float32)
    for i in np.unique(idx):
        heights[i] = tris[idx == i][:, :, 2].max()
    np.savez_compressed(out + '.npz', verts=uniq.astype(np.int32), indices=indices, q=QUANTUM, cx=ORIGIN_X, cy=ORIGIN_Y,
                        stretch=STRETCH, tri_building=idx.astype(np.int32), heights=heights)
    json.dump({'origin_lon': ORIGIN_LON, 'origin_lat': ORIGIN_LAT, 'q': float(QUANTUM), 'stretch': float(STRETCH)}, open(out + '.json', 'w'))
    print('saved', out)


def main():
    kind = sys.argv[1] if len(sys.argv) > 1 else ''
    if kind == 'gdb':
        process(read_gdb(sys.argv[2], sys.argv[3]), sys.argv[4])
    elif kind == 'obj':
        process(read_obj(sys.argv[2]), sys.argv[3])
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
