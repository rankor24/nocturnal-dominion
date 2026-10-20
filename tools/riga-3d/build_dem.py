"""
Terrain for the map: LĢIA's 20 m digital terrain model of Latvia -> Terrarium-encoded PNG tiles (public/dem/{z}/{x}/{y}.png).

Source: Latvijas Ģeotelpiskās informācijas aģentūra (LĢIA), "Digitālais reljefa modelis" 20 m, open data, CC BY
(https://www.lgia.gov.lv/en/Digit%C4%81lais%20reljefa%20modelis), mostly from aerial laser scanning: bare ground,
no buildings or trees. One text file of "X Y Z" lines in LKS-92 TM (EPSG:3059), 4.7 GB inside a 400 MB 7z.

    curl -L -o raw/dtm/DTM_Latvija_20m.7z https://s3.storage.pub.lvdc.gov.lv/lgia-opendata/citi/dtm/DTM_Latvija_20m.7z
    7z e -so raw/dtm/DTM_Latvija_20m.7z | python build_dem.py <repo>/public/dem

Only the area the game's territories use (BBOX) is kept. Elevation fades to sea level over the last FADE_M inside the
box, so the raised ground does not end in a cliff. Terrarium encoding (what MapLibre's raster-dem and maplibre-contour
read): value = (R * 256 + G + B / 256) - 32768 metres.
"""
import math
import os
import sys
import time

import numpy as np
from PIL import Image
from pyproj import Transformer

BBOX = (23.30, 56.55, 25.05, 57.30)  # lng/lat: every territory (23.45-24.90, 56.65-57.22) plus a margin
ZOOMS = range(8, 13)                 # z12: ~21 m per pixel here, the data's own 20 m; MapLibre overzooms beyond
STEP = 20.0
FADE_M = 4000.0
TILE = 256

to_lks = Transformer.from_crs('EPSG:4326', 'EPSG:3059', always_xy=True)

# The box in LKS-92 (its corners and edge midpoints, so the curved edges are covered).
pts = [(BBOX[0], BBOX[1]), (BBOX[2], BBOX[1]), (BBOX[0], BBOX[3]), (BBOX[2], BBOX[3]),
       ((BBOX[0] + BBOX[2]) / 2, BBOX[1]), ((BBOX[0] + BBOX[2]) / 2, BBOX[3])]
xs, ys = to_lks.transform([p[0] for p in pts], [p[1] for p in pts])
X0, X1 = math.floor(min(xs)) - 200, math.ceil(max(xs)) + 200
Y0, Y1 = math.floor(min(ys)) - 200, math.ceil(max(ys)) + 200
NX = int((X1 - X0) / STEP) + 1
NY = int((Y1 - Y0) / STEP) + 1
grid = np.full((NY, NX), np.nan, dtype=np.float32)
print(f'box LKS-92 x {X0}..{X1} y {Y0}..{Y1} -> grid {NX} x {NY}', file=sys.stderr)


def read_points():
    """Stream the X Y Z text from stdin in big blocks and drop every point outside the box."""
    t0 = time.time()
    rest = b''
    total = kept = 0
    stdin = sys.stdin.buffer
    while True:
        block = stdin.read(64 << 20)
        if not block:
            break
        block = rest + block
        cut = block.rfind(b'\n') + 1
        rest = block[cut:]
        a = np.fromstring(block[:cut], dtype=np.float64, sep=' ').reshape(-1, 3)  # text mode: the fast C parser
        total += len(a)
        m = (a[:, 0] >= X0) & (a[:, 0] <= X1) & (a[:, 1] >= Y0) & (a[:, 1] <= Y1)
        a = a[m]
        kept += len(a)
        ix = np.rint((a[:, 0] - X0) / STEP).astype(np.int64)
        iy = np.rint((a[:, 1] - Y0) / STEP).astype(np.int64)
        grid[iy, ix] = a[:, 2]
        print(f'\r{total / 1e6:.0f} M points read, {kept / 1e6:.1f} M kept, {time.time() - t0:.0f} s', end='', file=sys.stderr)
    print(file=sys.stderr)


def sample(lng, lat):
    """Bilinear height at lng/lat arrays (sea and gaps: 0), faded to 0 at the box edges."""
    x, y = to_lks.transform(lng, lat)
    fx = (x - X0) / STEP
    fy = (y - Y0) / STEP
    i0 = np.clip(np.floor(fx).astype(np.int64), 0, NX - 2)
    j0 = np.clip(np.floor(fy).astype(np.int64), 0, NY - 2)
    tx = np.clip(fx - i0, 0, 1)
    ty = np.clip(fy - j0, 0, 1)
    g = np.nan_to_num(grid, nan=0.0)
    h = (g[j0, i0] * (1 - tx) * (1 - ty) + g[j0, i0 + 1] * tx * (1 - ty)
         + g[j0 + 1, i0] * (1 - tx) * ty + g[j0 + 1, i0 + 1] * tx * ty)
    k = math.cos(math.radians((BBOX[1] + BBOX[3]) / 2)) * 111_320
    edge = np.minimum.reduce([(lng - BBOX[0]) * k, (BBOX[2] - lng) * k, (lat - BBOX[1]) * 111_320, (BBOX[3] - lat) * 111_320])
    fade = np.clip(edge / FADE_M, 0, 1)
    fade = fade * fade * (3 - 2 * fade)
    return h * fade


def tile_range(z):
    n = 2 ** z
    def tx(lng): return int((lng + 180) / 360 * n)
    def ty(lat): return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return range(tx(BBOX[0]), tx(BBOX[2]) + 1), range(ty(BBOX[3]), ty(BBOX[1]) + 1)


def encode(h):
    # Heights to 10 cm: finer than the 20 m model can tell, and the PNGs compress about twice as well.
    v = np.clip(np.round(h * 10) / 10 + 32768.0, 0, 65535.99)
    r = np.floor(v / 256)
    g = np.floor(v - r * 256)
    b = np.floor((v - r * 256 - g) * 256)
    return np.dstack([r, g, b]).astype(np.uint8)


def write_tiles(out):
    count = size = 0
    for z in ZOOMS:
        n = 2 ** z
        xr, yr = tile_range(z)
        for ty in yr:
            for tx in xr:
                px = (np.arange(TILE) + 0.5) / TILE
                lng = (tx + px[None, :]) / n * 360 - 180
                merc = math.pi * (1 - 2 * (ty + px[:, None]) / n)
                lat = np.degrees(np.arctan(np.sinh(merc)))
                lng, lat = np.broadcast_arrays(lng, lat)
                h = sample(lng.ravel(), lat.ravel()).reshape(TILE, TILE)
                path = os.path.join(out, str(z), str(tx))
                os.makedirs(path, exist_ok=True)
                f = os.path.join(path, f'{ty}.png')
                Image.fromarray(encode(h), 'RGB').save(f, optimize=True)
                count += 1
                size += os.path.getsize(f)
        print(f'z{z}: {count} tiles, {size / 1e6:.1f} MB so far', file=sys.stderr)


if __name__ == '__main__':
    out = sys.argv[1]
    if '--from-grid' in sys.argv:
        grid[:] = np.load('dem_grid.npy')  # the box read by an earlier run: no need to stream the archive again
    else:
        read_points()
    filled = np.count_nonzero(~np.isnan(grid))
    print(f'grid filled {filled / grid.size:.0%}, heights {np.nanmin(grid):.1f}..{np.nanmax(grid):.1f} m', file=sys.stderr)
    if '--from-grid' not in sys.argv:
        np.save('dem_grid.npy', grid)  # in the working folder, for later passes (--from-grid)
    write_tiles(out)
