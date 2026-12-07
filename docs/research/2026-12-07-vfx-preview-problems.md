# Combat effects preview: problems to fix later (2026-12-07)

Source: only the image sequence of the recording `Antigravity_urOqzCjxAM-20261207-143259` (99 frames, 30 per second, 3.3 s). No code was read. Nothing was fixed.
`f19` = frame 19. A preview page may leave out targets on purpose; those points are marked "(no target)".

![Every position over all 99 frames](screenshots/2026-12-07-vfx-preview/trails.png)

## All panels
- A1. No panel shows anyone being hit (no target).
- A2. Dark figures on a dark background are hard to read (my judgement), mostly the archers, crossbowman and priest.
- A3. The same spoked, spinning ring is used for the cannon blast, dark magic, holy smite and solar flash. Only the colour differs.

## 1. Bone & blood arrows
![Archers, frames 1-24](screenshots/2026-12-07-vfx-preview/archers.png)
- 1a. Arrows start below the bow: the upper archer's near his knees (f4), the lower archer's near his hips (f14).
- 1b. The archers never draw or release. The arrow on the string stays there while another one flies.
- 1c. Every shot follows exactly the same line.
- 1d. Arrows vanish in mid-air above the ground. None stick or land.

## 2. Crossbow & arbalest bolts
- 2a. The crossbowman never reloads or kicks.
- 2b. A new bolt every 11 frames (f1, f12, f23), about 3 a second.
- 2c. The bolt drawn on the crossbow stays there while the next one flies out.
- 2d. Every bolt follows the same line and vanishes in mid-air.

## 3. Bombard cannon & crater
![Cannon timing](screenshots/2026-12-07-vfx-preview/cannon.png)
- 3a. The blast starts before the shell lands: blast f19, shell still flying until f32 (again f81 and f95).
- 3b. The shell vanishes slightly above its shadow.
- 3c. No crater, although the title says "Crater".
- 3d. No muzzle flash, smoke or recoil.
- 3e. The shell appears just above the muzzle, not in it.
- 3f. The shell is a hollow ring, not a ball.
- 3g. The wheel spokes turn while the cannon stands still.

## 4. Dark magic beam & ring
- 4a. The whole beam appears in one frame (f14, f61). Nothing travels from the caster.
- 4b. The caster does not move or light up when casting.
- 4c. The beam is a flat, level zigzag that fades slowly, about 1 second.

## 5. Holy smite beam & ring
![Gold beam](screenshots/2026-12-07-vfx-preview/smite.png)
- 5a. It is panel 4 recoloured: same zigzag shape (compare f91 gold with f61 purple), same ring.
- 5b. Same as 4a, 4b and 4c.

## 6. Plague & void dragon breath
![Breath](screenshots/2026-12-07-vfx-preview/breath.png)
- 6a. The breath comes out below the jaw, from about neck height.
- 6b. It is a row of separate balls with gaps, not a stream.
- 6c. Each ball has a pale curved line through it.
- 6d. It never starts or stops, there is no inhale or burst.
- 6e. Both dragons do the same thing in step, and their wings barely move.

## 7. Seraphim solar flash
- 7a. The flash happens beside the Seraphim, with nothing linking the two.
- 7b. It is not a flash: a dim ring that grows slowly and fades.
- 7c. The Seraphim does not react when it fires.

## 8. Flying shadows & corpses
- 8a. The shadows only bob on the spot. They never fly anywhere.
- 8b. The corpses never change by a single pixel, and none fall or fly.
- 8c. The corpses are tiny marks (a line and a dot on a red oval) that do not read as bodies.

## Limit
3.3 seconds is about one and a half cannon shots. Anything rarer than that is not in the recording.
