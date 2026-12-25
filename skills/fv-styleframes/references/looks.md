# Looks to copy, and what they cost

Six ways to paint, all on one scene: `examples/deep`, a steel ball on a cable, 640 m down; its lamp finds a
fish. Each is `looks/<name>/look.css` and `look.js`. Take the way of painting and leave the scene. The seconds are of this scene, whole, at 1920x1080.

| Look | The picture, in words | Carries a story that | Watch | s a frame |
|---|---|---|---|---|
| `grain` | large flat shapes in full colour; shade is made of grains, thick on the side away from the light, thin towards it; a lamp's beam is grains that run out | is warm, told, a little like a children's book | the grain is coarse on purpose; not under words | 0.45 |
| `night` | nearly black; a cone of soft light, dust only inside it; what stands outside it is a black shape; a few small lights that are things | hides something, waits, finds | two or three lights, not more | 0.37 |
| `paper` | sheets cut by scissors, one on the other; a pale cut edge towards the lamp, fibres, a shadow that is wider the higher the sheet lies | is made by hand, is built or taken apart in layers | one lamp for all shadows; thin lines are strips | 0.38 |
| `print` | two inks, blue and red, on cream; tones are round dots; red lies a little beside blue, and where both lie there is a third, dark colour | is a notice, a protest, a sport, a cheap ticket | words on full ink, never on dots | 0.63 |
| `engraving` | one ink, only lines: thicker in the shade, gone in the light, each thing with its own direction of line | is a record, a discovery, a law, an old error | large parts in thin even lines flicker: make them nearly white or nearly black | 0.41 |
| `plaster` | everything is one pale stuff pressed out of a wall; a low light draws it; one colour, for one thing only | is about what is missing, or about one live thing | without the low light it is grey boxes | 0.72 |

Their typefaces, each fetched and drawn by the renderer: Bricolage Grotesque 800, Newsreader 500,
Caprasimo 400, Bowlby One 400, IM Fell English 400, Unbounded 500. The first lines of each `look.css` hold the
command for its own. Another story asks for another: old and printed, Rozha One; a machine or a ticket, Space
Mono; tall and loud, Anton; quiet and sharp, Instrument Serif; round and friendly, Baloo 2; a sign, Big
Shoulders Display. Look at your real words in it.

**What the tools at the top of each `look.js` give you**

- `grain`: `shade(path, colour, from, to)`, grains from none to full; `solid(part, colour, shade, size)`.
- `night`: `soft(blur, draw)`, light with a soft edge; `glow(x, y, far, colour, strong)`; `fall` for a beam.
- `paper`: `cut(node, step, slip)`, a scissor cut round any shape; `lay(path, colour, edge, high)`.
- `print`: `flat`, `bare` and `dots(ink, path, tone)`: you decide for each thing how much of each ink.
- `engraving`: `engrave(path, rows, row, gap, tone)`; `globe` for round things; `edge`.
- `plaster`: `raise(part, colour, thick, high)`; `bead` for small ones.

Things that move carry their texture with them (`home`). What is irregular comes from `chance(i)`, never from
`Math.random`: then each frame is the same when it is drawn again.

**Your own stuff** (wool, slate, tin, chalk): write how it takes light, how its edge looks, and which fault it
has. Paint one thing in it, at full size, until you would know the stuff with the colour taken out. Then the
rest. Start from the nearest look here.

## What effects cost

Measured in framevise on one page of 1920x1080 with 40 moving discs, one effect at a time, on one Mac: seconds
for each frame, all in all. The page alone: 0.11.

| Effect | s a frame |
|---|---|
| 20 boxes, each with a shadow blurred by 40 px | 0.12 |
| an SVG filter that wobbles an edge | 0.13 |
| fine grain over the whole frame | 0.18; mixed in as `overlay` 0.26 |
| an SVG noise filter over the whole frame | 0.19 |
| a CSS blur of 40 px on one large box | 0.24 |
| a panel of frosted glass (`backdrop-filter`) | 0.30 |
| 15,000 dots in one path | 0.34 |
| 20 uneven shapes, each with a blurred shadow | 0.39 |
| a blur of 40 px of the whole picture, or 40 soft glows | 0.42 to 0.52, also when drawn smaller first |
| 20 sheets, each drawn on a canvas of its own, then laid down with a shadow | 0.48 |
| soft clay: every part shaded by several blurs on full canvases | 6.5 |

**Painting takes little; saving the frame takes the rest.** Flat colour and hard edges are quick to save, wide
soft gradients are slow. So a lighter look has less soft surface, not fewer things. And never blur a canvas of
the full size for each small part: that is the clay.

At 30 frames a second a film of 40 s has 1200 frames: 0.4 s a frame is 8 minutes, in two formats 16. `print`
and `plaster` stay under 20 minutes in one format, not in two: fewer dots, or fewer raised parts.
