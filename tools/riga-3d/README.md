# Riga 3D buildings (map data pipeline)

Builds the two data files the map draws (`lib/mapStyle.ts`, `lib/lod2Layer.ts`, `components/WorldMap.tsx`):

| File | Size | What |
|---|---|---|
| `public/riga-buildings.pmtiles` | 6.7 MB | All 116,502 buildings of Riga as extruded footprints (LOD1), four zoom levels, each with a stable id and size band |
| `public/riga-centre-lod2.bin.gz` | 9.5 MB (23 MB unpacked) | The historic centre with real roofs (LOD2): Vecpilsēta (Old Town) + Centrs (Art Nouveau district), 1.5 million triangles, tintable per building |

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
```

Then build the tiles (step 3) **before** packing: `build_tiles.py` writes `<source>_lod1.json`, which links each LOD2 building to the LOD1 buildings it overlaps.

```bash
python pack_lod2.py riga-centre-lod2.bin out_lod2_centrs out_lod2_vecpilseta
gzip -9 -k riga-centre-lod2.bin   # -> public/riga-centre-lod2.bin.gz
```

Things learned the hard way about this data (they are why the scripts look the way they do):
- A Centrs building is stored as TIN faces **plus** a multipolygon of the *other* triangles; the two sets do not overlap. Reading only the TINs gives a third of the building.
- Triangle winding is not consistent in every neighbourhood, so floors are found by position (all corners at ground level), not by which way they face.
- Positions are stored as 16-bit integers in 8 cm steps from one shared origin (lat 56.953, lon 24.115), so neighbourhoods merge into one file.
- `pack_lod2.py` sorts the triangles into ~300 m squares and stores each square's box, so the map skips squares that are off screen.
- Every vertex carries the number of its LOD2 building (vertices are not shared between buildings), and the header's `owners` maps each LOD1 id to the LOD2 buildings overlapping it (a quarter of the smaller footprint). The two models' outlines do not line up one to one, so one LOD1 block can own several LOD2 buildings and the other way round. The game paints a lair's building through this.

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

MapLibre draws beyond zoom 16 by stretching the zoom-16 tiles. A LOD1 building at least half covered by LOD2 outlines gets `l2 = 1`; from zoom 15 the map hides those, because the detailed mesh draws them (an invisible copy stays, so a tap can still pick them).

Every building is a tile feature with a stable id (its row in `out_footprints.pkl` + 1); a lair stores it (`ActiveBuilding.site`, `lib/realBuildings.ts`). Re-running `extract_lod1.py` on a newer LOD1 release can renumber buildings, which would move saved lairs: keep the old `out_footprints.pkl` or add an id migration. Property `s` is the size band by floor area (footprint × storeys of 3.2 m): absent = small (< 500 m², 78 %), 1 = large (500–3,000 m², 15 %), 2 = huge (≥ 3,000 m², 7 %); the game gives larger buildings more slave capacity.

## Adding more neighbourhoods

Run step 2 for each extra neighbourhood (all 58 together would be ~150 MB of source and a far bigger mesh), pass all outlines to `build_tiles.py`, and re-pack. Check the file size and a phone's frame rate before going wide.

## 4. Terrain (3D ground and contour lines)

`public/dem/{z}/{x}/{y}.png`: Terrarium-encoded height tiles (zoom 8-12, ~21 m per pixel at zoom 12) over the game's
area (lng 23.30-25.05, lat 56.55-57.30, every territory plus a margin). The map raises the ground with them
(`terrain` in `lib/mapStyle.ts`, drawn twice as tall: Riga is flat), shades it faintly, and draws height lines from the
same tiles with `maplibre-contour` (in a worker, no extra files).

**Source:** LĢIA (Latvian Geospatial Information Agency), "Digitālais reljefa modelis" 20 m, open data, CC BY
(https://www.lgia.gov.lv/en/Digit%C4%81lais%20reljefa%20modelis). Bare ground from aerial laser scanning: no buildings
or trees (the free EU-DEM tiles on AWS read ~20 m too high over Riga and carry the city blocks, so they were not used).

```bash
curl -L -o raw/dtm/DTM_Latvija_20m.7z https://s3.storage.pub.lvdc.gov.lv/lgia-opendata/citi/dtm/DTM_Latvija_20m.7z  # 400 MB
7z e -so raw/dtm/DTM_Latvija_20m.7z | python build_dem.py dem_out   # streams the 4.7 GB text, nothing unpacked to disk
cp -r dem_out <repo>/public/dem
```

The text is "X Y Z" in LKS-92 TM (EPSG:3059), one point every 20 m over all Latvia. Only points inside the box are
kept; heights fade to sea level over the last 4 km inside it, so the raised ground has no cliff at its edge. The
archive can be deleted afterwards (the tiles are all the game needs; the script also leaves `dem_grid.npy`).
