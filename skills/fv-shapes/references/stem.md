# A stem that grows

**What it says to the viewer:** it is alive, and it wants up.

**Copy:** `examples/stem`, 5.4 s. Good for a plant, a branch, a stalk, a creeper, a lamp post that grows out of a street. Not for a
trunk with many branches, and not for petals: for those `repeat`, opened on the tip of this stem.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.6 | a red ball falls, faster and faster |
| 0.6 to 1.1 | it lies half in the earth; crumbs fly and fall; the ground swells beside it |
| 1.2 to 2.0 | a bent neck comes out and lifts the ball, which hangs from it |
| 2.1 to 3.0 | the first leaf: a folded blade along the stem, then out, then its second half turns over. A second push |
| 3.1 to 3.8 | the neck straightens and carries the ball up; leaves on the other side, smaller each time |
| 3.8 to 5.4 | the last leaf opens; all rocks a little and comes to rest |

**Change, in this order**

1. **Shape.** `LEAVES`: how far up, which side, how long, how wide. Keep them unequal, and smaller
   towards the top. Then `lean`: the curve of the whole. What sits on the tip is yours: a bud, a lamp, a
   letter. It may be anything that keeps its size.
2. **Path.** `FOOT` out of the middle, `LONG`. Other leaves: change `blade` in `stem.js`.
3. **Times.** `PUSHES`: it grows in pushes and waits between them. A leaf opens by itself when the stem
   has passed its place; you never set that time.

**How it comes in, what it can become**

- *From:* a ball, a drop, a seed that falls (`string`, `path`); a drawn line that goes into the ground (`draw`).
- *Into:* its tip opens as a flower (`repeat`); the stem becomes a mast, a cord, a pole (`fv-connect`, parts); a wind takes what sits on it.
- *Sound:* a dull knock at 0.62. No sound for growing by itself; a small dry tick as each leaf turns over (about 2.6, 3.3, 3.9, 4.3).

**Values that worked.** Three pushes of 0.8 to 0.9 s, 250 to 330 px each. The young tip is turned over by 158 degrees and
straightens on a slow spring, 0.62 Hz. A leaf takes 1.25 s: long first, wide last. 40 px thick at the
foot, 15 at the tip.

**The usual mistake.** Everything that both rejected films did: pieces of stem with gaps; leaves that are finished and only
get larger; left and right alike; parts that slide along the stem. Here the stem is one outline, and a
place once made stays where it is and only gets thicker. What hangs on it asks `stem.at(px)` on every
frame.

**Look for:** cover the ball: does it still look alive? No leaf before the stem has passed it. The ball has one size throughout.

**Mark:** PROPOSED.
