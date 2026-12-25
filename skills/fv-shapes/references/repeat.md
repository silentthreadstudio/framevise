# One part, repeated

**What it says to the viewer:** from one simple thing, all of this.

**Copy:** `examples/repeat`, 3.8 s. Good for a flower, a fan, a shell, a dial, a deck of cards, spokes. Not for a crowd or for leaves on a stem.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.3 | a pale dot on dark plum |
| 0.3 to 0.7 | one blade grows from it and is bent back |
| 0.75 to 1.7 | it is let go: the others come out from behind it, one after another, all the way round |
| 1.7 to 2.0 | a whole flower |
| 2.0 to 2.7 | by another rule the same blades are a shell |
| 3.0 to 3.8 | they fold back behind the first; the dot stays |

**Change, in this order**

1. **Shape.** `blade`: one part, lying to the right, its foot at 0, 0. Work on it until it is good alone.
   `N`, and `step` = 360 divided by `N` for a closed circle.
2. **Path.** `shrink` and `grow` in `fan`: 1 and 0 for a flower, 0.925 and 0.8 for a shell. `start` turns all.
3. **Times.** `GO`, and the wait of 0.026 s from one to the next.

**How it comes in, what it can become**

- *From:* a ball, a button; the tip of a `stem`, where it is the flower.
- *Into:* the blades fold into one, and that one is a pointer, a feather, a knife. Or each blade leaves alone with the wind. Not all of them turning brown at once.
- *Sound:* a run of soft ticks that gets quicker, like a deck of cards; one low note when it stands.

**Values that worked.** 12 to 30 copies. Damping 0.78 for a closed circle: a looser spring pushes the last over the first.

**The usual mistake.** The copies turn in place, all at once: a loading wheel. The whole flower is scaled up: nothing grew. The part itself is poor.

**Look for:** a frame with one part, one with a third of them, the finished one; no gap or double where the last meets the first.

**Mark:** PROPOSED.
