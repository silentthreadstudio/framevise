# Many lines, one body

**Warning: thin lines flicker.** An earlier version had 58 lines of 7 px. At speed, and most of all in a
small copy, they shimmer, and the video gets large. Not fewer than 14 px thick and 45 px apart in a
picture 1080 px wide. Look at the moving film 270 px wide before you show it; a strip does not show it.

**What it says to the viewer:** here is something; you see it by what it does to all around it.

**Copy:** `examples/field`, 4 s. Good for wind, water, sound, attention in a crowd. Not for text on top, not for more than 4 s, not for a film that is mostly seen small.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.9 | gold lines run in from the left over a pale dot |
| 0.6 to 1.2 | the dot swells, and the lines make room |
| 1.0 to 1.8 | it swims up to the left; they part before it and close behind it |
| 1.8 to 2.7 | down to the right, slowly |
| 2.8 to 4.0 | back up; the lines run out, the dot stays |

**Change, in this order**

1. **Shape.** `LINES` and their width, together (see the warning). Then the body: its `r`.
2. **Path.** The places in `place`. Long, slow ways: 0.75 s at least for each.
3. **Times.** `OUT`, and the times inside `glide`.

**How it comes in, what it can become**

- *From:* one dot; the horizon of `unroll`, joined by more lines.
- *Into:* the lines fall into one, a rope or a ground. The body goes on as the next thing.
- *Sound:* low wind or water that follows the speed of the body. Nothing when it rests.

**Values that worked.** 27 lines, 53 px apart, 17 px thick: a third of the ground is line. A body of 150 px radius. About 1 ms a frame.

**The usual mistake.** The lines are pushed by a fixed amount near the body: they cross, or bunch into a black rim. Here each keeps its share of the space.

**Look for:** lines lie flat again behind the body. The one in its way slips over it within a frame, so the body is drawn last.

**Mark:** PROPOSED.
