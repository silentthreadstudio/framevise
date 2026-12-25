# Ink

**What it says to the viewer:** a person wrote this.

**Copy:** `examples/ink`, 4 s. Good for one or two short words, a signature, an underline, a ring round something. Not for a sentence that must be read fast: use a font.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.3 | a red dot, alone |
| 0.3 to 2.3 | a pen writes "ink" under it, thick going down, thin going up. The dot was the dot of the i |
| 2.5 to 3.0 | one quick stroke underlines it, there and back; the dot nods |
| 3.4 to 4.0 | the ink goes, behind an edge that follows the dot |

**Change, in this order**

1. **Shape.** The points in `letters`, one for each bend of the hand: the top, the bottom and the
   outermost place of each curve. A loop needs three or four near its top, or it gets a corner.
2. **Path.** The order of the points is the hand. The second stroke, `swash`, is yours: ring, arrow, cross.
3. **Times.** `from` and `to`: 0.6 to 0.8 s for a letter.

**How it comes in, what it can become**

- *From:* a dot or a drop falls where the first letter begins; the end of a drawn line (`draw`).
- *Into:* the underline becomes a rope or a road; the dot goes on alone; a word's last stroke runs out into the next picture.
- *Sound:* a nib on paper, louder on the strokes that go down. A small tap for the dot.

**Values that worked.** Letters 180 to 220 px high, `thin` 9, `thick` 46. Underline `thin` 7, `thick` 30, `taper` 160.

**The usual mistake.** Too many points: a trembling hand. Thick and thin too near each other: a marker. The outline of a font as points: that is the edge of a letter, not its line.

**Look for:** the unfinished word already looks written. At full size, no corner at the top of a loop.

**Mark:** PROPOSED.
