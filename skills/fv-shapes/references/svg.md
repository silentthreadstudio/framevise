# The drawing itself

**What it says to the viewer:** nothing yet. This is the paper; get it right once.

One `<svg>` as large as the frame, one unit a pixel. So a place in the drawing is a place in the
picture, and other parts of the page can use the same numbers.

Every example has this already: `<svg id="s">` in `9x16.html`, and `make`, `put` and `stroke` from
`page.js` to draw into it.

**Starting values.** Main lines 12 to 18 px, second lines 7 to 10, never under 6. Round ends and round
joins, unless the thing is cut or built. A dark line on a light ground looks thinner than the same
line reversed: add 1 or 2 px. Build a closed thing from a fill and a line, so that it can stand in
front of another.

**Usual mistakes, all met in renders**
- *The order in the file is the order in depth.* A thing that passes from the front to the back must
  exist twice, and one of the two is hidden. PROPOSED.
- *A line of no length with round ends is a dot.* Hide a line until it has some length.
- *A mask in a group turns with the group.* Put `clip-path` on an outer group that stands still.
- *A CSS transform and the attribute `transform` on one node:* the CSS wins, and the other is lost.
- *Many lines cost.* A path may have thousands of points; more than a few hundred nodes that change
  on every frame are slow. Join copies into one path string.

More traps, of plugins and filters, are in `fv-techniques`, `references/svg-traps.md`.

**Look for in the strip:** the picture in black alone, no colour. It must still be read.

**Mark:** PROPOSED.
