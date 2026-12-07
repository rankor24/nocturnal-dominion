# Bone dragon animation check, 2026-12-07

Recording: `~/Videos/LLM-Captures/claude_XRC8jACsoG-20261207-202116-ada600f965/video.mp4`
(850x600, 30 fps, 130 frames, 4.3 s). Problems only, nothing changed in the game.

![two poses](2026-12-07-bone-dragon-animation-qa/two-poses.png)

## 1. Dragons

| ID | Problem | Proof |
|---|---|---|
| 1a | The whole animation is 2 pictures, with no in-between steps | All 130 frames compared on 3 dragons: 2 distinct pictures each |
| 1b | The main motion is the whole dragon jumping 3 px. When the body goes down 3 px, the wing tip goes up 1-2 px, on a dragon about 80 px tall. It looks like a hop, not a wing beat (my judgement) | f1 vs f4 |
| 1c | The swap is a hard flick, a little over 2 times back and forth a second | 19-20 switches per dragon. Hold lengths are even once the recorder's 19 repeated frames are removed |
| 1d | No travel: 0 px sideways or forward. May be on purpose; the clip does not show whether the battle was running | f1-f130 |
| 1e | Head, neck, ribs and legs move as one stiff block. Only the wing tip and tail tip shift, by a few px | f1 vs f4 |
| 1f | One sprite, same facing and size, repeated across the screen, so it looks like stickers (my judgement). Hop timing does differ between dragons | f1-f10 |
| 1g | No shadow, so nothing shows they are in the air (my judgement) | f1 |
| 1h | The far wing sits right behind the head and merges with it, like a box or hat (my judgement) | two-pose picture above |
| 1i | Dotted white fringe around the outlines | zoomed frames below |

One dragon, frames 1-24:

![dragon frames](2026-12-07-bone-dragon-animation-qa/dragon-frames-1-24.png)

What differs between the two pictures after removing the 3 px jump:

![difference](2026-12-07-bone-dragon-animation-qa/pose-difference.png)

## 2. Soldiers

| ID | Problem | Proof |
|---|---|---|
| 2a | Nobody changes place in 4.3 s. May be on purpose, as in 1d | strip below |
| 2b | The only motion seen is a tiny flick of about a pixel; no leg steps visible | One man zoomed over frames 1-12 |
| 2c | Dark red-brown on dark ground, roughly 15 px tall: hard to read as men (my judgement) | f1 |
| 2d | The dragons are many times larger and hide much of the army (my judgement) | f1 |

![soldiers](2026-12-07-bone-dragon-animation-qa/soldiers-f1-30-60-90-130.png)

## Limit

- One 4.3 s clip. Read by eye: full frames 1-10, frames 1-24 zoomed on one dragon, frames 1-12 on one soldier. The rest was compared by script.
- Nothing attacks, dies or casts in it, so those animations are unchecked.
- Source code not read, so no causes are claimed.
