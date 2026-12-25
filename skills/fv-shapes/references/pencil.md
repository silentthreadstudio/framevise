# From a sketch to the plan

**What it says to the viewer:** it was an idea, and now it is decided.

**Copy:** `examples/pencil`, 4.2 s. Good for a product, a room, a machine, a page: things of boxes and circles. Not for anything soft or alive.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.5 | a yellow ball drops on a blue ground; the first shaky lines |
| 0.5 to 1.6 | a radio is sketched round it, two lines for each edge. The ball is its knob |
| 1.6 to 2.0 | the sketch stands; the knob turns back a little |
| 2.0 to 2.5 | click: every line springs straight and gets thick, colour runs out from the knob |
| 2.4 to 3.5 | it plays: waves from the aerial |
| 3.6 to 4.2 | the lines run off, the knob goes on alone |

**Change, in this order**

1. **Shape.** `S`: groups of strokes, each with a seed of its own. A stroke is a list of points; `box` and
   `circle` make them. Then the fills in `paint`, which must have the same places.
2. **Path.** The order of the list is the order of drawing: largest first.
3. **Times.** `CLICK`: the decision. It needs a cause (here the knob) and half a second of finished sketch before it.

**How it comes in, what it can become**

- *From:* a dot that becomes a button, a knob, a wheel; a line of `ink`.
- *Into:* the exact thing opens (`fv-connect`, open) or its parts become another's parts. The one bright part goes on.
- *Sound:* pencil while it is drawn; one hard click at 2.0, the loudest sound here; then what the thing itself does.

**Values that worked.** `size` 10 px, two passes, 5 px thick as a sketch and 9 px as a plan. The lines straighten on a loose spring, one group 0.035 s after the other.

**The usual mistake.** The plan is drawn anew: it flickers. The seed changes, or the number of strokes does. `size` too large: a child's drawing.

**Look for:** each sketched line lies on the exact line that follows it. Corners cross in the sketch and meet in the plan.

**Mark:** PROPOSED.
