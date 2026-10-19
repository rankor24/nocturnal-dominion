# Lairs in real buildings (plan)

Decided by Boris on 2026-10-19: option A, "take over real buildings", with a mild size bonus.
Branch: `feature/riga-3d-map` (on top of the 3D Riga map).

## What the player sees

- In build or relocate mode, tapping a real building in Riga takes it over. The building turns its production chain's colour, and a small round badge with the building art (and its name) floats just above the roof.
- Outside the Riga data (GPS elsewhere) nothing changes: tap a spot, the art marker appears there.
- Old saves and lairs from scouting ("Corrupt location") latch onto the real building at or nearest their point (within 40 m) the first time it is on screen. If there is none, they keep the art marker.
- One lair per real building.
- The building panel shows the building's size band and its bonus.

## Size bonus (mild)

Gross floor area = footprint × storeys (height / 3.2 m, at least 1). Measured on the 116,502 Riga buildings:

| Band | Floor area | Share of Riga | Slave capacity |
|---|---|---|---|
| Small | < 500 m² | 78 % | × 1.0 |
| Large | 500–3,000 m² | 15 % | × 1.25 |
| Huge | ≥ 3,000 m² | 7 % | × 1.5 |

## Chain colours

Citadel #ff2a2a, Storage #e0b100, Survival #e64980, Construction #8d99ae, Metal #ff7b00, Military #3b82f6, Magic #a855f7, Elite #f1e3c8, Parasitic #4ade80, Symbiotic #22d3ee.
Vivid on purpose: unclaimed Riga stays dark (its height ramp tops out at a dull blood red), so claimed buildings stand out.

## Steps

1. **Data.** Every LOD1 building gets a stable id (its row in the source, +1) and its footprint area in the tiles. Each LOD2 building is matched to the LOD1 building it overlaps most. The LOD2 mesh gets a per-vertex index into a list of those LOD1 ids, so one building can be tinted. Rebuild both files and check their sizes.
2. **Drawing.**
   - LOD1 colours come from map feature state (claimed → chain colour).
   - An invisible pick layer covers the LOD1 copies of LOD2 buildings, so taps work at zoom 15+.
   - The LOD2 shader reads a small colour texture indexed by building.
3. **Game data.**
   - `ActiveBuilding.site` holds { id, lat, lng, h, area }.
   - `lib/realBuildings.ts` holds the bands, colours, picking and snapping.
   - `getMaxSlaves` applies the band.
   - Build and move take a site.
4. **Placement.** In Riga, a tap picks the front-most building under the finger. A tap on bare ground inside Riga says "tap a building". Outside Riga, placement works as before.
5. **Map display.**
   - Claimed buildings are coloured.
   - Roof badges are placed every frame from the building height, using the 3D map's own camera matrix.
   - Old points snap on idle.
   - A small chain-colour legend lists only the chains the player owns.
6. **Panel.** A size line in the building inspector.
7. **Verify.**
   - Build and typecheck.
   - In the browser: found the citadel in a real building, build a second lair, then relocate one.
   - Check the tint at zoom 14 (LOD1) and at zoom 15+ in the Old Town (LOD2).
   - Check an old-save snap, and that the fallback outside Riga still works.
   - Take screenshots.

## Not in scope

Bigger buildings costing more; claimed buildings for rival factions; buildings outside Riga (no 3D data there).
