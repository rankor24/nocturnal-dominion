# Riga 3D buildings (map data pipeline)

Builds `public/riga-buildings.pmtiles` (5.8 MB) from Riga City Council's open LOD1 model. The map (`lib/mapStyle.ts`, `components/WorldMap.tsx`) reads it as extruded buildings.

**Source:** "Rīgas LOD1 modelis", Rīgas dome, data.gov.lv, licence CC BY 4.0 (credit "Rīgas dome" on the map, already in the attribution control). Models come from 2021 aerial laser scanning by LĢIA. Coordinates are LKS-92 TM (EPSG:3059).
Dataset page: https://data.gov.lv/dati/eng/dataset/rigas-lod1-modelis

## Re-run

Work outside the repo (the raw file is 108 MB). Needs Python 3.12 and these packages in a venv: `pip install -r requirements.txt`.

```bash
mkdir riga-3d && cd riga-3d && mkdir raw
curl -L -o raw/riga_lod1.gdb.zip "https://data.gov.lv/dati/dataset/7ec08c38-4a2b-4d43-b483-65c2f6e9e2ea/resource/3b218f05-4444-49ef-a456-8f8d313efc23/download/riga_lod1.gdb.zip"
python extract_lod1.py      # ~1 min: 116,659 buildings -> out_footprints.pkl (footprint polygons + height)
python build_tiles.py       # ~40 s: -> riga-buildings.pmtiles
cp riga-buildings.pmtiles <repo>/public/
```

## What the scripts do

- `extract_lod1.py`: each building in the geodatabase is a solid made of single triangles. It keeps the roof/floor triangles, projects them to the ground, merges them into one footprint, converts to WGS84 and keeps `BLDGHEIGHT` (height above ground, metres). The pickle is read only by `build_tiles.py` in the same folder.
- `build_tiles.py`: packs the footprints into vector tiles at four detail levels. Coarser levels drop small buildings and simplify outlines harder:

| Zoom | Keeps | Outline tolerance |
|---|---|---|
| 13 | footprint ≥ 200 m² or height ≥ 35 m | 4 m |
| 14 | ≥ 80 m² or ≥ 25 m | 2 m |
| 15 | ≥ 25 m² or ≥ 15 m | 0.8 m |
| 16 | everything | 0.25 m |

MapLibre draws beyond zoom 16 by stretching the zoom-16 tiles.

## Not built yet

LOD2 (real roof shapes, per neighbourhood: https://data.gov.lv/dati/eng/dataset/rigas-apkaimju-lod2-modeli) for the historic centre.
