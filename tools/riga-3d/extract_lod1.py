"""
Riga LOD1 (Riga City Council open data, CC BY 4.0) -> building footprints + heights.

Each building in the file geodatabase is a 3D solid stored as single-triangle TINs (118 bytes each).
We keep the triangles that face up or down (roof/floor), project them to the ground and merge them
into one footprint per building. Output: footprints in WGS84 plus height above ground, as a pickle.

  python extract_lod1.py [limit_buildings]
"""
import pickle
import struct
import sys
import time

import numpy as np
import pyogrio
import shapely
from pyproj import Transformer
from shapely import polygons, unary_union

SRC = '/vsizip/raw/riga_lod1.gdb.zip'
LAYER = 'RIGA_LOD1'
CHUNK = 6000
REC = np.dtype([('bo', 'u1'), ('t', '<u4'), ('n', '<u4'), ('bo2', 'u1'), ('t2', '<u4'),
                ('rings', '<u4'), ('np', '<u4'), ('xyz', '<f8', (4, 3))])
assert REC.itemsize == 118

to_wgs = Transformer.from_crs('EPSG:3059', 'EPSG:4326', always_xy=True)


def footprint(wkb: bytes):
    """Union of the up/down-facing triangles of one building, in LKS-92 metres. None if unreadable."""
    n = struct.unpack('<I', wkb[5:9])[0]
    if len(wkb) != 9 + n * 118:
        return None
    tri = np.frombuffer(wkb, dtype=REC, offset=9, count=n)['xyz'][:, :3, :]  # (n, 3, xyz)
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
    area2 = np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1]))  # 2 x projected area
    keep = area2 > 1e-4
    if not keep.any():
        return None
    polys = polygons(tri[keep][:, :, :2])
    geom = unary_union(polys)
    if geom.is_empty:
        return None
    return geom.buffer(0.02).buffer(-0.02) if not geom.is_valid else geom


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else None
    total = pyogrio.read_info(SRC, layer=LAYER)['features']
    total = min(total, limit) if limit else total
    rows = []  # (exterior-ring + holes as WGS84 coordinate arrays, height, baseelev)
    skipped = 0
    t0 = time.time()
    for start in range(0, total, CHUNK):
        meta, fids, geoms, fields = pyogrio.raw.read(SRC, layer=LAYER, skip_features=start, max_features=min(CHUNK, total - start))
        base, hgt = fields
        for k, wkb in enumerate(geoms):
            g = footprint(wkb)
            if g is None or hgt[k] is None or np.isnan(hgt[k]):
                skipped += 1
                continue
            for poly in shapely.get_parts(g):
                if poly.geom_type != 'Polygon' or poly.area < 1.0:
                    continue
                rings = [np.asarray(poly.exterior.coords)[:, :2]] + [np.asarray(r.coords)[:, :2] for r in poly.interiors]
                lon_lat = []
                for r in rings:
                    lon, lat = to_wgs.transform(r[:, 0], r[:, 1])
                    lon_lat.append(np.column_stack([lon, lat]))
                rows.append((lon_lat, float(hgt[k]), float(base[k]), float(poly.area)))
        done = min(start + CHUNK, total)
        el = time.time() - t0
        print(f'{done}/{total} buildings, {len(rows)} polygons, {el:.0f}s elapsed, ~{el / done * (total - done):.0f}s left', flush=True)
    with open('out_footprints.pkl', 'wb') as f:
        pickle.dump(rows, f)
    print('skipped', skipped, 'saved', len(rows))


if __name__ == '__main__':
    main()
