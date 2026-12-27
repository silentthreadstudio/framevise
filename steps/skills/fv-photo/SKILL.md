---
name: fv-photo
description: "Brings real photographs to life with light, depth and a camera, without lying about them. Use when a video is made from photos, old pictures or stills."
metadata:
  version: 1.0.0
---

# Photographs

## What it is

A photograph is one moment of one place. It does not want to be animated, it wants to be *looked at*. What makes it alive is a reason to look: a light goes on, night falls, we come nearer to one face.

**Light with a cause does more than any zoom.** One click, and a dark room of 1890 is lit: people forget that it is a still.

## Four ways, strongest first

1. **Change the light** (`scripts/relight.js`): night, lamps that go on and off, morning. The photo stays what it is. Lamps stand where the picture has lamps, windows glow where it has windows.
2. **Real depth.** An old stereograph has two views of the same second. Between them one can truly move: [two eyes](references/two-eyes.md).
3. **Layers.** Cut out what is in front by hand, fill behind it, move them a little against each other: 60 px at most. Hair, beards and thin twigs show a rough cut at once; then leave the background still and let light do it.
4. **The camera** (`fv-camera`): slowly, to something. From the whole to the detail that answers the question, or the other way round. Change sizes with the logarithm of the size, or it rushes at the end.

A plain cut to the untouched photograph can be the strongest of all, as an end.

## Rules

- **Do not make it claim something.** No moving lips, no added people, no colour as if it had been there. If light or weather was added, one line says so: "Real photographs. Added light."
- **One warm colour with one meaning,** everything else cool or grey. Then photos from different archives belong together.
- **Bring them to one world:** same black, same white, same grain (0.035, 24 a second), before anything else.
- **Time:** 2.4 s are enough for a photo with one short line, 3 s if something happens in it, 5 to 7 s for the one that changes. Then cut.
- **Words** on the dark part, or on a soft shade below. Look at them over the lightest place they cross.
- Real sound of the place, or silence. A click is enough.

## Lamps that look real

They warm up: `1 - exp(-t / 0.085)`, further ones 0.05 to 0.1 s later. Off is quicker: 0.05 s. The light falls off with distance and touches the wall and the ceiling, not only a glow around the lamp. The lamp itself keeps its drawing: do not burn it to a white disc.

## How it goes wrong

| What you see | Try |
|---|---|
| A slide show with zooms | give every photo an event or a cut |
| Paper dolls | fewer layers, smaller distance, let light move instead |
| Yellow squares as windows | keep the bars and the curtain: multiply with the photo |
| Double edges, shimmer on thin things | less movement; set their distance by hand |
| It looks like a filter for old photos | no added scratches and no sepia over everything |
| Soft picture | it is seen larger than it is: at least one pixel for each pixel |
| Faces like wax | do not clean, do not enlarge with a machine |

Where pictures come from: `fv-find-images`. A true story about them: `fv-story`, `fv-facts`.
