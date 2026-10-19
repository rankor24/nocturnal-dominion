"""
Find where an origin-less OBJ (local metres) sits in LKS-92, by sliding its roof outlines over the LOD1 footprints
(which have known positions) and keeping the offset where they overlap most.

  python register_obj.py raw/vecpilseta_lod2.obj 24.1052 56.9496
Prints the offset to add to the OBJ's x and y to get LKS-92 metres (also written to <obj>.offset.json).
"""
import json
import pickle
import sys

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.signal import fftconvolve

obj_path, glon, glat = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
to_lks = Transformer.from_crs('EPSG:4326', 'EPSG:3059', always_xy=True)
gx, gy = to_lks.transform(glon, glat)

# ---- OBJ: up-facing triangles, local metres
verts, faces = [], []
with open(obj_path, encoding='utf-8', errors='replace') as f:
    for line in f:
        if line.startswith('v '):
            verts.append(line.split()[1:4])
        elif line.startswith('f '):
            ids = [int(t.split('/')[0]) - 1 for t in line.split()[1:]]
            for k in range(1, len(ids) - 1):
                faces.append((ids[0], ids[k], ids[k + 1]))
V = np.array(verts, dtype=float)
F = np.array(faces)
a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
nz = np.cross(b - a, c - a)[:, 2]
up = nz > 1e-6
print('obj local extent x', V[:, 0].min().round(), V[:, 0].max().round(), ' y', V[:, 1].min().round(), V[:, 1].max().round())
lx0, ly0 = V[:, 0].min(), V[:, 1].min()
w, h = int(np.ceil(V[:, 0].max() - lx0)) + 1, int(np.ceil(V[:, 1].max() - ly0)) + 1


def draw(polys, shape, ox, oy, res):
    img = Image.new('1', (shape[1], shape[0]), 0)
    dr = ImageDraw.Draw(img)
    for p in polys:
        dr.polygon([((x - ox) / res, shape[0] - 1 - (y - oy) / res) for x, y in p], fill=1)
    return np.asarray(img, dtype=np.float32)


def obj_mask(res):
    shape = (int(h / res) + 1, int(w / res) + 1)
    tri = [list(map(tuple, t[:, :2])) for t in np.stack([a[up], b[up], c[up]], axis=1)]
    return draw(tri, shape, lx0, ly0, res)


# ---- LOD1: absolute footprints around the guess
rows = pickle.load(open('out_footprints.pkl', 'rb'))  # Safe: written by extract_lod1.py in this folder.
half = 1800.0
win_x0, win_y0 = gx - half, gy - half
polys = []
for rings, *_ in rows:
    ll = rings[0]
    if abs(ll[:, 0].mean() - glon) > 0.05 or abs(ll[:, 1].mean() - glat) > 0.03:
        continue
    x, y = to_lks.transform(ll[:, 0], ll[:, 1])
    if win_x0 < np.mean(x) < win_x0 + 2 * half and win_y0 < np.mean(y) < win_y0 + 2 * half:
        polys.append(list(zip(x, y)))
print('LOD1 footprints in window', len(polys))


def lod1_mask(res):
    shape = (int(2 * half / res), int(2 * half / res))
    return draw(polys, shape, win_x0, win_y0, res)


def best_offset(res, search=None):
    O, L = obj_mask(res), lod1_mask(res)
    corr = fftconvolve(L, O[::-1, ::-1], mode='valid')  # rows count from the top, so flipped y
    if search is not None:
        cy, cx, r = search
        m = np.zeros_like(corr); m[max(0, cy - r):cy + r + 1, max(0, cx - r):cx + r + 1] = 1
        corr = corr * m
    iy, ix = np.unravel_index(np.argmax(corr), corr.shape)
    # window pixel (ix, iy from top) is where the OBJ's lower-left corner sits
    off_x = win_x0 + ix * res - lx0
    off_y = win_y0 + (L.shape[0] - 1 - iy - (O.shape[0] - 1)) * res - ly0
    score = corr[iy, ix] / max(1.0, O.sum())
    return off_x, off_y, score, (iy, ix)


ox, oy, score, pos = best_offset(1.0)
print(f'coarse (1 m): offset x {ox:.1f}  y {oy:.1f}  overlap {score:.2f}')
res = 0.25
ox2, oy2, score2, _ = best_offset(res, search=(int(pos[0] / res), int(pos[1] / res), 12))
print(f'fine (0.25 m): offset x {ox2:.2f}  y {oy2:.2f}  overlap {score2:.2f}')
json.dump({'offset_x': ox2, 'offset_y': oy2, 'overlap': float(score2)}, open(obj_path + '.offset.json', 'w'))
