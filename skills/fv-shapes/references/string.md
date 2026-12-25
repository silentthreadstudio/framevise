# A line with weight

**What it says to the viewer:** this is real, so what happens to it matters.

**Copy:** `examples/string`, 3.5 s. Good for a rope, a wire, a net, a string of an instrument, a shelf that gives. Not for cloth or hair.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.7 | a slack rope is pulled tight; a ball is already in the air, coming from the left |
| 1.05 to 1.3 | it sinks in, near the left end; the rope is bent to a point under it |
| 1.3 to 2.3 | it is thrown, in one arc to the right; the rope sings and goes still |
| 2.3 to 2.6 | it sinks in again, near the right end, less deep |
| 2.6 to 3.5 | it leaves the picture to the right; the rope's ends give way, it sags and falls |

**Change, in this order**

1. **Shape.** `R`, `WIRE`, the ends and `LEVEL`. The ball may be a letter, a fish, a parcel: anything stiff.
2. **Path.** `IN`: where it comes from and how fast, across and up. All arcs and touches follow from it.
   Print `touches`: both must lie between the rope's ends.
3. **Times.** `TIGHT` must be over before `HIT`. The rest is physics; do not set it.

**How it comes in, what it can become**

- *From:* a line drawn by `draw`, an underline of `ink`; the ball of any page, with its speed.
- *Into:* the falling rope is the next ground or a smile; the thrown ball lands in the next page with the speed it has (`fv-connect`, hand-over).
- *Sound:* a low string at each touch, the second higher and softer; the pull at 0.7 is a creak. Silence in the air.

**Values that worked.** `G` 3000. It sinks 165, then 125 px, and keeps 0.86, then 0.8 of its speed. The rope sings 4.6 times a second.

**The usual mistake.** The ball waits in the air until the rope is ready. We did that too: it hung for 0.7 s, and looked held by nobody. Now it is in flight from the first frame, and the rope must hurry. Or the sink has its own easing, and the rope is glue.

**Look for:** the ball is never at rest in the air: take three frames in a row anywhere. The rope is a point only while it is touched.

**Mark:** real physics CONFIRMED (`fv-motion` 1); the numbers PROPOSED.
