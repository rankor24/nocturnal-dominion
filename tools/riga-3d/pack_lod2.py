"""
out_lod2_<name>.npz -> riga-<name>-lod2.bin, the mesh the map draws as one 3D layer (lib/lod2Layer.ts).

Layout (little endian), read straight into typed arrays:
  u32  magic 0x32444f4c ("LOD2")
  u32  length J of the JSON header
  J    JSON header (utf8): centre in web mercator metres, quantum, stretch, counts, and `chunks`: the triangle list is
       sorted into ~300 m squares so the map can skip the ones off screen. Each chunk = [firstIndex, indexCount, min xyz, max xyz].
  pad  to 4 bytes
  i16  positions  [nVerts*3]   x east, y north, z up, in units of `q` mercator metres, relative to the centre
  pad  to 4 bytes
  u8   heights    [nVerts]     height of the vertex above the ground, in half metres (tints by height)
  pad  to 4 bytes
  u16  building   [nVerts]     which detailed (LOD2) building the vertex belongs to, 1-based; 0 = none. Vertices are not
                               shared between buildings, so the game can tint one building. Header `owners` maps each
                               LOD1 building id (the tiles' feature id, what a lair stores) to the LOD2 buildings that
                               overlap it, since the outlines of the two models do not line up one to one.
  pad  to 4 bytes
  u32  indices    [nIdx]

Run build_tiles.py first: it writes <source>_lod1.json (LOD2 building -> overlapping LOD1 ids) next to each source.

  python pack_lod2.py riga-centre-lod2.bin out_lod2_centrs out_lod2_vecpilseta
"""
import json
import struct
import sys

import numpy as np


def pad4(n: int) -> int:
    return (4 - n % 4) % 4


def main():
    dst, sources = sys.argv[1], sys.argv[2:]
    all_verts, all_idx, all_vh, all_bid = [], [], [], []
    base = 0
    first = None
    per_source = []
    for src in sources:
        d = np.load(src + '.npz')
        if first is None:
            first = d
        assert float(d['cx']) == float(first['cx']) and float(d['q']) == float(first['q']), 'sources use different origins: re-run extract_lod2.py'
        match = {int(k): v for k, v in json.load(open(src + '_lod1.json')).items()}
        per_source.append((d, match))
    owners = {}  # LOD1 id -> [1-based LOD2 building numbers across all sources]
    next_no = 1
    numbered = []
    for d, match in per_source:
        no = {}
        for k in sorted(match):
            no[k] = next_no
            for lod1 in match[k]:
                owners.setdefault(lod1, []).append(next_no)
            next_no += 1
        numbered.append(no)
    assert next_no < 65535, 'too many buildings for a u16 index'
    span = next_no
    print('LOD2 buildings numbered', next_no - 1, '| LOD1 buildings with a detailed counterpart', len(owners))
    for (d, match), no in zip(per_source, numbered):
        verts, indices, tri_b = d['verts'], d['indices'], d['tri_building']
        # each triangle's building number, then split the vertices two buildings share
        tri_local = np.array([no.get(int(b), 0) for b in tri_b], dtype=np.int64)
        key = indices.reshape(-1).astype(np.int64) * span + np.repeat(tri_local, 3)
        uniq, inverse = np.unique(key, return_inverse=True)
        verts = verts[uniq // span]
        bid = (uniq % span).astype(np.uint16)
        indices = inverse.reshape(-1, 3).astype(np.uint32)
        print(f'vertices after splitting shared ones: {len(verts)} | triangles without a building: {int((tri_local == 0).sum())}')
        # each vertex's own height above the ground, in half metres: the shader tints by it, so walls darken toward the street
        vh = np.minimum(255, np.round(verts[:, 2] * float(d['q']) / float(d['stretch']) * 2)).clip(0, 255).astype(np.uint8)
        all_verts.append(verts)
        all_idx.append(indices + base)
        all_vh.append(vh)
        all_bid.append(bid)
        base += len(verts)
    verts, indices, vh, bid = np.concatenate(all_verts), np.concatenate(all_idx), np.concatenate(all_vh), np.concatenate(all_bid)

    # sort triangles into square chunks (about 300 m of ground), so the map can skip chunks that are off screen
    d0 = first
    cell = int(300 * float(d0['stretch']) / float(d0['q']))  # chunk size in mesh units
    tri_xy = verts[indices][:, :, :2].mean(axis=1)  # triangle centres
    cx_i = np.floor((tri_xy[:, 0] - tri_xy[:, 0].min()) / cell).astype(np.int64)
    cy_i = np.floor((tri_xy[:, 1] - tri_xy[:, 1].min()) / cell).astype(np.int64)
    key = cx_i * 1000 + cy_i
    order = np.argsort(key, kind='stable')
    indices, key = indices[order], key[order]
    starts = np.flatnonzero(np.diff(key)) + 1
    chunks = []
    for part in np.split(np.arange(len(indices)), starts):
        v = verts[indices[part].reshape(-1)]
        chunks.append([int(part[0]) * 3, int(len(part)) * 3, *map(int, v.min(axis=0)), *map(int, v.max(axis=0))])
    print('chunks', len(chunks), '| largest', max(c[1] for c in chunks) // 3, 'triangles')
    assert np.abs(verts).max() < 32767, 'positions do not fit in int16: raise the quantum'
    d = first
    header = {
        'cx': float(d['cx']), 'cy': float(d['cy']), 'q': float(d['q']), 'stretch': float(d['stretch']),
        'nVerts': int(len(verts)), 'nIdx': int(indices.size), 'chunks': chunks, 'owners': {str(k): v for k, v in sorted(owners.items())},
    }
    hj = json.dumps(header).encode()
    out = bytearray()
    out += struct.pack('<II', 0x32444F4C, len(hj)) + hj + b'\0' * pad4(len(hj))
    pos = verts.astype('<i2').tobytes()
    out += pos + b'\0' * pad4(len(pos))
    hb = vh.tobytes()
    out += hb + b'\0' * pad4(len(hb))
    bb = bid.astype('<u2').tobytes()
    out += bb + b'\0' * pad4(len(bb))
    out += indices.astype('<u4').tobytes()
    open(dst, 'wb').write(out)
    print(f'{dst}: {len(out) / 1048576:.2f} MB | {len(verts)} vertices, {indices.size // 3} triangles')


if __name__ == '__main__':
    main()
