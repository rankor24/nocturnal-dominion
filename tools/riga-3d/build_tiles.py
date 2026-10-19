"""
Footprints + heights (out_footprints.pkl) -> riga-buildings.pmtiles (Mapbox vector tiles, layer "buildings").

Four detail levels, like zooming a plan: z13 keeps only the big buildings with very coarse outlines,
z14/z15 add smaller ones, z16 has everything with fine outlines. MapLibre overzooms beyond z16.

  python build_tiles.py [lod2_footprints.pkl ...]

Give it the outlines written by extract_lod2.py and every LOD1 building that is mostly covered by a LOD2 building
gets l2=1, so the map can hide the plain copy once the detailed one is drawn.

Every building carries a stable feature id (its row in out_footprints.pkl, plus 1), which the game stores when a lair
takes the building over, and its size band `s` (1 = large, 2 = huge; small buildings leave it out), see SIZE_BANDS. For each LOD2 source it also writes <source>_lod1.json:
LOD2 building index -> ids of the LOD1 buildings it overlaps, read by pack_lod2.py so the detailed mesh can be
tinted per building with the same ids.
"""
import json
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
# A LOD2 and a LOD1 building are the same building (for painting a lair) when they share this much of the smaller one.
OVERLAP = 0.25
MERCATOR_STRETCH = 1.0 / math.cos(math.radians(57.0))  # ground metres -> mercator metres at Riga's latitude

# zoom: (min footprint m2 unless tall, tall height m, simplify tolerance in ground metres)
# Size bands by gross floor area (footprint x storeys of 3.2 m, at least one): small < 500 m2 (78 % of Riga),
# large 500-3000 m2 (15 %), huge >= 3000 m2 (7 %). The game gives larger buildings more slave capacity (lib/realBuildings.ts).
SIZE_BANDS = (500.0, 3000.0)
STOREY = 3.2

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
    polys, heights, areas, ids = [], [], [], []
    for row, (rings, h, _base, area) in enumerate(rows):
        merc = [to_mercator(r) for r in rings]
        poly = Polygon(merc[0], merc[1:])
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or poly.geom_type != 'Polygon':
            continue
        polys.append(poly)
        heights.append(h)
        areas.append(area)
        ids.append(row + 1)
    heights = np.array(heights)
    areas = np.array(areas)
    floor_area = areas * np.maximum(1, np.round(heights / STOREY))
    bands = np.searchsorted(SIZE_BANDS, floor_area, side='right')
    print('size bands (small, large, huge):', np.bincount(bands, minlength=3).tolist())

    # LOD1 buildings that a LOD2 building already covers (same bit of ground): flag them
    l2 = np.zeros(len(polys), dtype=bool)
    detailed = []
    lod1_tree = STRtree(polys)
    for path in sys.argv[1:]:
        # Safe: written by extract_lod2.py in this same folder, never downloaded.
        outlines = {k: shapely.from_wkb(w) for k, w in pickle.load(open(path, 'rb')).items()}
        detailed += list(outlines.values())
        # LOD2 building -> every LOD1 building it really overlaps (a quarter of the smaller of the two), same ids as the
        # tiles. The outlines of the two models differ: one LOD2 building can span several LOD1 blocks and the other way round.
        match = {}
        for k, shp in outlines.items():
            hits = [j for j in lod1_tree.query(shp, predicate='intersects')
                    if polys[j].intersection(shp).area >= OVERLAP * min(polys[j].area, shp.area)]
            if hits:
                match[int(k)] = [ids[j] for j in hits]
        json.dump(match, open(path.replace('_footprints.pkl', '_lod1.json'), 'w'))
        print(f'{path}: {len(match)} of {len(outlines)} LOD2 buildings overlap a LOD1 building')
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
                    buckets[(tx, ty)].append((g, float(heights[i]), bool(l2[i]), ids[i], int(bands[i])))
        nbytes = 0
        for (tx, ty), feats in buckets.items():
            left = tx * size - ORIGIN
            top = ORIGIN - ty * size
            pad = size * BUFFER / EXTENT
            box = (left - pad, top - size - pad, left + size + pad, top + pad)
            layer_feats = []
            for g, h, covered, fid, band in feats:
                clipped = shapely.clip_by_rect(g, *box) if not shapely.box(*box).contains(g) else g
                if clipped.is_empty or clipped.geom_type not in ('Polygon', 'MultiPolygon'):
                    continue
                props = {'h': round(h * 2) / 2}
                if band:
                    props['s'] = band
                if covered:
                    props['l2'] = 1
                layer_feats.append({'geometry': clipped, 'properties': props, 'id': fid})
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
                'vector_layers': [{'id': 'buildings', 'fields': {'h': 'Number', 's': 'Number', 'l2': 'Number'}, 'minzoom': min(LEVELS), 'maxzoom': max(LEVELS)}],
            },
        )
    print('done', f'{time.time() - t0:.0f}s')


if __name__ == '__main__':
    sys.exit(main())
