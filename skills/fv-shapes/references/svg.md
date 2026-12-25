# The drawing itself

One `<svg>` as large as the frame, one unit a pixel. Every example has it: `<svg id="s">` in the page, and
`make`, `put` and `stroke` from `page.js` to draw into it.

**Starting values.** Main lines 12 to 18 px, second lines 7 to 10, never under 6. Round ends and joins,
unless the thing is cut or built. A dark line on a light ground looks thinner than the reverse: add 1 or
2 px. Build a closed thing from a fill and a line, so that it can stand in front of another.

**Usual mistakes**
- *The order in the file is the order in depth.* A thing that passes from the front to the back must
  exist twice, and one of the two is hidden.
- *A mask in a group turns with the group.* Put `clip-path` on an outer group that stands still.
- *A CSS transform and the attribute `transform` on one node:* the CSS wins, and the other is lost.

More traps, of dashes, morphs and filters: `fv-techniques`, `references/svg-traps.md`.

**Look for in the strip:** the picture in black alone, no colour. It must still be read.
