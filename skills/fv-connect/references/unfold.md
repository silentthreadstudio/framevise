# It opens, it unrolls

**What it says to the viewer:** the next place was inside this thing.

## A small thing opens into a place

**Copy:** `examples/open`, 3.6 s. Good for a button, a card, a label, a door, a lens. Not for a thing
with a shape that must stay: it loses its outline.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.6 | a dark switch grows round the ball, which is its knob |
| 0.6 to 0.86 | it is pushed over |
| 0.86 to 1.4 | the switch gets wide, then high; the knob rises and is a moon |
| 1.0 to 2.0 | hills, a house and stars come up from below, inside |
| 1.9 to 3.0 | night; the house has its lamp on |
| 3.05 to 3.6 | the frame closes round the moon |

**Change, in this order**

1. **Shape.** What is inside: all in the group `inside` is cut by the frame. Fewer things, larger.
2. **Path.** The two sizes, and round which middle. To fill the screen: 1300 by 2100, no round corners.
3. **Times.** `PUSH`, `OPEN`. The height answers 0.11 s after the width.

**How it comes in, what it can become**

- *From:* a dot; a box of `pencil`; a window in a town of `parts`.
- *Into:* the picture grows past the screen, and you are in it; or it closes round one thing, which goes on.
- *Sound:* a click at 0.86, then a breath of air that gets wide with it.

**Values that worked.** 0.5 to 0.7 s to open. The corners keep about the same roundness in px. A card's own rectangle once
grew into the whole screen in 0.55 s.

**The usual mistake.** The inside is scaled with the surface, so its letters swim. Cut it instead.

## A ring becomes a line

**Copy:** `examples/unroll`, 3.8 s. Good for a horizon from a dial, a road from a wheel, a coin from a
line. Not for thick things: the line has no inside.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.6 | a ring draws itself round a red ball |
| 0.8 to 1.15 | the ball falls and strikes the ring's floor |
| 1.15 to 1.6 | a gap at the top, a bowl, a line, and past it: a hill |
| 1.6 to 2.4 | the ball comes up behind it as the sun; the line shivers and is the sea |
| 2.4 to 3.2 | evening, light on the water |
| 3.2 to 3.8 | the sea sinks; the sun is a ball again |

**Change, in this order**

1. **Shape.** `LONG`: a little longer than the frame is wide. What the line is (sea, road, table) is told by
   what appears under it.
2. **Path.** `SEA`, the height at which it lies.
3. **Times.** `HIT`. Heavy and slow: about 1 Hz, damping 0.44.

**How it comes in, what it can become**

- *From:* a ball; a wheel that stops; the letter o.
- *Into:* a rope (`string`), a ground to build on (`draw`), many lines (`field`).
- *Sound:* a thin glass note at 1.15 that gets lower as the ring opens; water from 1.9.

**The usual mistake.** A circle blended into a line by its points: it gets short, then long again. Here
the length never changes.

**Look for:** *opens*: no frame with an empty surface for longer than a few frames. *Ring*: a gap first,
then a bowl, then a line.

**Mark:** PROPOSED, both.
