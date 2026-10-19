"""
Footprints + heights (out_footprints.pkl) -> riga-buildings.pmtiles (Mapbox vector tiles, layer "buildings").

Four detail levels, like zooming a plan: z13 keeps only the big buildings with very coarse outlines,
z14/z15 add smaller ones, z16 has everything with fine outlines. MapLibre overzooms beyond z16.

  python build_tiles.py [lod2_footprints.pkl ...]

Give it the outlines written by extract_lod2.py and every LOD1 building that is mostly covered by a LOD2 building
gets l2=1, so the map can hide the plain copy once the detailed one is drawn.
"""
import gzip
import math
import pickle
import sys
import time
from collections import defaultdict

import mapbox_vector_tile
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
from shapely import Polygon, STRtree

R = 6378137.0
ORIGIN = math.pi * R
EXTENT = 4096
BUFFER = 64  # tile units of overlap so extrusions don't show seams
# A LOD1 block counts as replaced when LOD2 buildings cover at least this share of it (LOD2 roofs are smaller than LOD1 footprints).
COVERED = 0.5
MERCATOR_STRETCH = 1.0 / math.cos(math.radians(57.0))  # ground metres -> mercator metres at Riga's latitude

# zoom: (min footprint m2 unless tall, tall height m, simplify tolerance in ground metres)
LEVELS = {13: (200.0, 35.0, 4.0), 14: (80.0, 25.0, 2.0), 15: (25.0, 15.0, 0.8), 16: (0.0, 0.0, 0.25)}


def to_mercator(ll: np.ndarray) -> np.ndarray:
    x = np.radians(ll[:, 0]) * R
    y = np.log(np.tan(math.pi / 4 + np.radians(ll[:, 1]) / 2)) * R
    return np.column_stack([x, y])


def main():
    t0 = time.time()
    # Safe: out_footprints.pkl is written by extract_lod1.py in this same folder, never downloaded.
    rows = pickle.load(open('out_footprints.pkl', 'rb'))
    print('footprints', len(rows))
    polys, heights, areas = [], [], []
    for rings, h, _base, area in rows:
        merc = [to_mercator(r) for r in rings]
        poly = Polygon(merc[0], merc[1:])
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or poly.geom_type != 'Polygon':
            continue
        polys.append(poly)
        heights.append(h)
        areas.append(area)
    heights = np.array(heights)
    areas = np.array(areas)

    # LOD1 buildings that a LOD2 building already covers (same bit of ground): flag them
    l2 = np.zeros(len(polys), dtype=bool)
    detailed = []
    for path in sys.argv[1:]:
        # Safe: written by extract_lod2.py in this same folder, never downloaded.
        detailed += [shapely.from_wkb(w) for w in pickle.load(open(path, 'rb')).values()]
    if detailed:
        tree = STRtree(detailed)
        for i, poly in enumerate(polys):
            hits = tree.query(poly, predicate='intersects')
            if len(hits) and poly.intersection(shapely.unary_union([detailed[j] for j in hits])).area >= COVERED * poly.area:
                l2[i] = True
        print(f'{len(detailed)} LOD2 buildings; {int(l2.sum())} LOD1 buildings replaced')

    lons = np.concatenate([r[0][0][:, 0] for r in rows])
    lats = np.concatenate([r[0][0][:, 1] for r in rows])
    bounds = (lons.min(), lats.min(), lons.max(), lats.max())

    tiles = {}  # tileid -> gzipped mvt
    stats = {}
    for z, (min_area, tall, tol) in LEVELS.items():
        size = 2 * ORIGIN / (2 ** z)
        keep = np.where((areas >= min_area) | (heights >= tall))[0]
        geoms = shapely.simplify(np.array([polys[i] for i in keep], dtype=object), tol * MERCATOR_STRETCH)
        buckets = defaultdict(list)
        for g, i in zip(geoms, keep):
            if g.is_empty:
                continue
            minx, miny, maxx, maxy = g.bounds
            x0 = int((minx + ORIGIN) // size); x1 = int((maxx + ORIGIN) // size)
            y0 = int((ORIGIN - maxy) // size); y1 = int((ORIGIN - miny) // size)
            for tx in range(x0, x1 + 1):
                for ty in range(y0, y1 + 1):
                    buckets[(tx, ty)].append((g, float(heights[i]), bool(l2[i])))
        nbytes = 0
        for (tx, ty), feats in buckets.items():
            left = tx * size - ORIGIN
            top = ORIGIN - ty * size
            pad = size * BUFFER / EXTENT
            box = (left - pad, top - size - pad, left + size + pad, top + pad)
            layer_feats = []
            for g, h, covered in feats:
                clipped = shapely.clip_by_rect(g, *box) if not shapely.box(*box).contains(g) else g
                if clipped.is_empty or clipped.geom_type not in ('Polygon', 'MultiPolygon'):
                    continue
                layer_feats.append({'geometry': clipped, 'properties': {'h': round(h * 2) / 2, 'l2': 1} if covered else {'h': round(h * 2) / 2}})
            if not layer_feats:
                continue
            data = mapbox_vector_tile.encode(
                [{'name': 'buildings', 'features': layer_feats}],
                quantize_bounds=(left, top - size, left + size, top),
                extents=EXTENT,
            )
            blob = gzip.compress(data, 9)
            tiles[zxy_to_tileid(z, tx, ty)] = blob
            nbytes += len(blob)
        stats[z] = (len(keep), len(buckets), nbytes)
        print(f'z{z}: {len(keep)} buildings, {len(buckets)} tiles, {nbytes / 1048576:.2f} MB gzipped, {time.time() - t0:.0f}s', flush=True)

    center = ((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2)
    with write('riga-buildings.pmtiles') as w:
        for tid in sorted(tiles):
            w.write_tile(tid, tiles[tid])
        w.finalize(
            {
                'tile_type': TileType.MVT,
                'tile_compression': Compression.GZIP,
                'min_zoom': min(LEVELS), 'max_zoom': max(LEVELS),
                'min_lon_e7': int(bounds[0] * 1e7), 'min_lat_e7': int(bounds[1] * 1e7),
                'max_lon_e7': int(bounds[2] * 1e7), 'max_lat_e7': int(bounds[3] * 1e7),
                'center_zoom': 13, 'center_lon_e7': int(center[0] * 1e7), 'center_lat_e7': int(center[1] * 1e7),
            },
            {
                'name': 'Riga buildings (LOD1)',
                'description': 'Building footprints extruded to height. Source: Riga City Council open data "Rigas LOD1 modelis" (data.gov.lv), CC BY 4.0, from 2021 aerial laser scanning by LGIA.',
                'attribution': 'Building data © Rīgas dome, CC BY 4.0',
                'vector_layers': [{'id': 'buildings', 'fields': {'h': 'Number', 'l2': 'Number'}, 'minzoom': min(LEVELS), 'maxzoom': max(LEVELS)}],
            },
        )
    print('done', f'{time.time() - t0:.0f}s')


if __name__ == '__main__':
    sys.exit(main())
