# Looks to copy, and what they cost

Six ways to paint, all on one scene: `examples/deep`, a steel ball on a cable, 640 m down; its lamp finds a
fish. Each is `looks/<name>/look.css` and `look.js`. Take the way of painting and leave the scene. The seconds
a frame are of this whole scene, measured as below.

| Look | The picture, in words | Carries a story that | Watch | s a frame |
|---|---|---|---|---|
| `grain` | large flat shapes in full colour; shade is made of grains, thick on the side away from the light, thin towards it; a lamp's beam is grains that run out | is warm, told, a little like a children's book | the grain is coarse on purpose; not under words | 0.20 |
| `night` | nearly black; a cone of soft light, dust only inside it; what stands outside it is a black shape; a few small lights that are things | hides something, waits, finds | two or three lights, not more | 0.32 |
| `paper` | sheets cut by scissors, one on the other; a pale cut edge towards the lamp, fibres, a shadow that is wider the higher the sheet lies | is made by hand, is built or taken apart in layers | one lamp for all shadows; thin lines are strips | 0.26 |
| `print` | two inks, blue and red, on cream; tones are round dots; red lies a little beside blue, and where both lie there is a third, dark colour | is a notice, a protest, a sport, a cheap ticket | words on full ink, never on dots | 0.31 |
| `engraving` | one ink, only lines: thicker in the shade, gone in the light, each thing with its own direction of line | is a record, a discovery, a law, an old error | large parts in thin even lines flicker: make them nearly white or nearly black | 0.16 |
| `plaster` | everything is one pale stuff pressed out of a wall; a low light draws it; one colour, for one thing only | is about what is missing, or about one live thing | without the low light it is grey boxes | 0.53 |

Their typefaces, each fetched and drawn by the renderer: Bricolage Grotesque 800, Newsreader 500,
Caprasimo 400, Bowlby One 400, IM Fell English 400, Unbounded 500. The first lines of each `look.css` hold the
command for its own. Another story asks for another: old and printed, Rozha One; a machine or a ticket, Space
Mono; tall and loud, Anton; quiet and sharp, Instrument Serif; round and friendly, Baloo 2; a sign, Big
Shoulders Display. Look at your real words in it.

The comments in each `look.js` say what its tools do. Things that move carry their texture with them (`home`).
The exception is `print`: its dots belong to the paper, and a thing moves over them. What is irregular comes from
`chance(i)`, never from `Math.random`: then each frame is the same when it is drawn again.

**Your own stuff** (wool, slate, tin, chalk): write how it takes light, how its edge looks, and which fault it
has. Paint one thing in it, at full size, until you would know the stuff with the colour taken out. Then the
rest. Start from the nearest look here.

## What effects cost

Seconds for each frame, all in all, measured in framevise at 1920x1080 on one quiet Mac, one effect at a time, on a
page that alone takes 0.10. Trust the order, not the number: a busy Mac takes up to twice as long.

| Effect | s a frame |
|---|---|
| fine grain over the whole frame; 20 things with a blurred shadow each | 0.16 to 0.18 |
| a CSS blur of 40 px on one large box | 0.18 |
| grain mixed in as `overlay` | 0.23 |
| 15,000 dots in one path | 0.28 |
| a panel of frosted glass (`backdrop-filter`) | 0.31 |
| a blur of 40 px of the whole picture, also when drawn smaller first | 0.46 |
| 20 sheets, each drawn on a canvas of its own, then laid down with a shadow | 0.49 |
| 40 soft glows of 300 px | 0.51 |
| soft clay: every part shaded by several blurs on full canvases | 6.5 |

**Painting takes little; saving the frame takes the rest.** Flat colour and hard edges are quick to save, wide soft
gradients are slow. So a lighter look has less soft surface, not fewer things. Never blur a canvas of the full size
for each small part: that is the clay.

A film of 40 s has 1200 frames: 0.3 s a frame is 6 minutes, in two formats 12. Of the six only `plaster` passes 20
minutes, in two formats: raise fewer parts.
