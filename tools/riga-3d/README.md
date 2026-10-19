# Riga 3D buildings (map data pipeline)

Builds the two data files the map draws (`lib/mapStyle.ts`, `lib/lod2Layer.ts`, `components/WorldMap.tsx`):

| File | Size | What |
|---|---|---|
| `public/riga-buildings.pmtiles` | 5.8 MB | All 116,502 buildings of Riga as extruded footprints (LOD1), four zoom levels |
| `public/riga-centre-lod2.bin.gz` | 9.2 MB (22.5 MB unpacked) | The historic centre with real roofs (LOD2): Vecpilsēta (Old Town) + Centrs (Art Nouveau district), 1.5 million triangles |

**Source:** Riga City Council open data on data.gov.lv, licence CC BY 4.0 (credit "Rīgas dome", already in the map's attribution control). Models come from 2021/2022 aerial laser scanning by LĢIA. Coordinates are LKS-92 TM (EPSG:3059).
- LOD1: https://data.gov.lv/dati/eng/dataset/rigas-lod1-modelis
- LOD2 (per neighbourhood): https://data.gov.lv/dati/eng/dataset/rigas-apkaimju-lod2-modeli

Work outside the repo (raw files are 100+ MB). Needs Python 3.12 and a venv with `pip install -r requirements.txt` (plus `scipy` and `matplotlib` only for the OBJ route and previews).

## 1. LOD1 (whole city)

```bash
mkdir riga-3d && cd riga-3d && mkdir raw
curl -L -o raw/riga_lod1.gdb.zip "https://data.gov.lv/dati/dataset/7ec08c38-4a2b-4d43-b483-65c2f6e9e2ea/resource/3b218f05-4444-49ef-a456-8f8d313efc23/download/riga_lod1.gdb.zip"
python extract_lod1.py      # ~1 min: 116,659 buildings -> out_lod1 footprints (footprint polygon + height)
```

`extract_lod1.py`: each building is a solid made of single triangles. It keeps the roof/floor triangles, projects them to the ground, merges them into one footprint, converts to WGS84 and keeps `BLDGHEIGHT` (height above ground, metres). Writes `out_footprints.pkl`, read only by `build_tiles.py` in the same folder.

## 2. LOD2 (historic centre)

Download the neighbourhoods you want from the LOD2 dataset (resource ids: use the portal's API `https://data.gov.lv/dati/api/3/action/package_show?id=rigas-apkaimju-lod2-modeli`):

```bash
# Centrs: file geodatabase (20 MB)
python extract_lod2.py gdb raw/centrs_lod2.gdb.zip Centrs_LOD2 out_lod2_centrs
# Vecpilsēta (Old Town): its geodatabase has a geometry type the Python reader rejects, so use the OBJ (52 MB).
# The OBJ is in local metres with no origin, so first find where it sits in LKS-92 by overlap with LOD1:
python register_obj.py raw/vecpilseta_lod2.obj 24.1062 56.9490
python extract_lod2.py obj raw/vecpilseta_lod2.obj out_lod2_vecpilseta
python pack_lod2.py riga-centre-lod2.bin out_lod2_centrs out_lod2_vecpilseta
gzip -9 -k riga-centre-lod2.bin   # -> public/riga-centre-lod2.bin.gz
```

Things learned the hard way about this data (they are why the scripts look the way they do):
- A Centrs building is stored as TIN faces **plus** a multipolygon of the *other* triangles; the two sets do not overlap. Reading only the TINs gives a third of the building.
- Triangle winding is not consistent in every neighbourhood, so floors are found by position (all corners at ground level), not by which way they face.
- Positions are stored as 16-bit integers in 8 cm steps from one shared origin (lat 56.953, lon 24.115), so neighbourhoods merge into one file.
- `pack_lod2.py` sorts the triangles into ~300 m squares and stores each square's box, so the map skips squares that are off screen.

## 3. Tiles (LOD1 + knowledge of where LOD2 exists)

```bash
python build_tiles.py out_lod2_centrs_footprints.pkl out_lod2_vecpilseta_footprints.pkl
cp riga-buildings.pmtiles <repo>/public/
```

Four detail levels; coarser levels drop small buildings and simplify outlines harder:

| Zoom | Keeps | Outline tolerance |
|---|---|---|
| 13 | footprint ≥ 200 m² or height ≥ 35 m | 4 m |
| 14 | ≥ 80 m² or ≥ 25 m | 2 m |
| 15 | ≥ 25 m² or ≥ 15 m | 0.8 m |
| 16 | everything | 0.25 m |

MapLibre draws beyond zoom 16 by stretching the zoom-16 tiles. A LOD1 building at least half covered by LOD2 outlines gets `l2 = 1`; from zoom 15 the map hides those, because the detailed mesh draws them.

## Adding more neighbourhoods

Run step 2 for each extra neighbourhood (all 58 together would be ~150 MB of source and a far bigger mesh), pass all outlines to `build_tiles.py`, and re-pack. Check the file size and a phone's frame rate before going wide.
