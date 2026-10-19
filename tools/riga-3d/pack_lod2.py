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
  u32  indices    [nIdx]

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
    all_verts, all_idx, all_vh = [], [], []
    base = 0
    first = None
    for src in sources:
        d = np.load(src + '.npz')
        if first is None:
            first = d
        assert float(d['cx']) == float(first['cx']) and float(d['q']) == float(first['q']), 'sources use different origins: re-run extract_lod2.py'
        verts, indices, heights, tri_b = d['verts'], d['indices'], d['heights'], d['tri_building']
        # each vertex's own height above the ground, in half metres: the shader tints by it, so walls darken toward the street
        vh = np.minimum(255, np.round(verts[:, 2] * float(d['q']) / float(d['stretch']) * 2)).clip(0, 255).astype(np.uint8)
        all_verts.append(verts)
        all_idx.append(indices + base)
        all_vh.append(vh)
        base += len(verts)
    verts, indices, vh = np.concatenate(all_verts), np.concatenate(all_idx), np.concatenate(all_vh)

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
        'nVerts': int(len(verts)), 'nIdx': int(indices.size), 'chunks': chunks,
    }
    hj = json.dumps(header).encode()
    out = bytearray()
    out += struct.pack('<II', 0x32444F4C, len(hj)) + hj + b'\0' * pad4(len(hj))
    pos = verts.astype('<i2').tobytes()
    out += pos + b'\0' * pad4(len(pos))
    hb = vh.tobytes()
    out += hb + b'\0' * pad4(len(hb))
    out += indices.astype('<u4').tobytes()
    open(dst, 'wb').write(out)
    print(f'{dst}: {len(out) / 1048576:.2f} MB | {len(verts)} vertices, {indices.size // 3} triangles')


if __name__ == '__main__':
    main()
