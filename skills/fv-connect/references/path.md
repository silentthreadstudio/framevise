# Travel along a path

**What it says to the viewer:** follow this. And, by its speed, what it weighs.

**Copy:** `examples/path`, 3.7 s. Good for a marble, a car, a parcel, a drop on a pane, a pen. Not for a person or an animal: they would slide.

**The strip, in words**

| Second | Seen |
|---|---|
| 0.0 to 0.4 | a ball at the top left; a rail draws itself from under it |
| 0.4 to 1.4 | it rolls off, slowly, then faster and faster down the slope |
| 1.4 to 2.4 | through the bottom, round the loop on its inside, slower at the top |
| 2.4 to 2.8 | up the far side, and off the end |
| 2.8 to 3.7 | a throw, up to its highest place; the rail runs off behind it |

**Change, in this order**

1. **Shape and path are one here:** `WAY`, the way of the ball's **middle**. The rail is worked out from it.
2. **Speed.** `rolling(G, y at the top, speed there)`. For a pen `careful(line, fast, slow)`. A thing with
   a front also gets `rotate(p.turn)`.
3. **Times.** Only `GO`. How long it takes follows from the height.

**How it comes in, what it can become**

- *From:* anything with a speed: put its speed into `rolling`.
- *Into:* it lands: in `string`, on the pole of `gust`, as the seed of `stem`. End the page at the top of its throw and give the next page its place and speed.
- *Sound:* rolling, louder and higher with the speed; nothing from the moment it leaves the rail.

**Values that worked.** `G` 1500, 250 px a second at the top, 2.4 s for this way. One `G` for the whole picture.

**The usual mistake.** An easing over the whole way: a program. It stops where the line stops. Too slow at the top of the loop: it would fall; give it more height before.

**Look for:** frames of equal time apart: narrow gaps at the top, wide at the bottom. The ball touches the rail in every one and turns as far as it rolls.

**Mark:** real physics CONFIRMED (`fv-motion` 1); the numbers PROPOSED.
