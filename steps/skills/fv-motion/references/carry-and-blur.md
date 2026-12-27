# Carrying, swinging, bouncing, blur
*Numbers here are good first values, not measurements. Try, look, change.*

**Carrying something heavy.** Before it leaves the ground, the hand goes up a little and nothing happens: the thing gets longer or its near edge lifts first. Then it hangs behind the hand by 0.1 to 0.2 s, tilts against the way it travels, and swings two or three times when the hand stops. It goes down a bit when it is caught. Put the hand's own path through a spring (`fv-camera`, `follow.js`) and hang the thing on that.

**Swinging.** Turn it around the point where it hangs, not around its middle. Longer is slower: four times as long takes twice the time. Each swing a little smaller. What hangs on it swings later.

**Things that hang and stand up** (plants, cloth, hair, ears). Bend an angle along the stalk, more towards the end, and draw the stalk through those angles. Each one gets its own spring and its own start, from the place where the cause arrives. It overshoots once. What hangs at the end turns later than the stalk.

**Bouncing.** Each jump is lower and shorter: height times 0.35 and time times 0.6 is a good ball; stone 0.05, one small one. It turns with the contact, never in the air by itself. The last bounces go into a roll or a shiver.

**A path with several points** loses its speed at each point if every piece has its own easing. One easing over the whole length, or springs that take the speed over.

**Motion blur.** Draw several moments inside one picture and average them, in linear light. Half of the picture's time open. 8 instants for normal, 16 to 32 for a throw or a whip, one for things at rest. Too few give a row of ghosts.

**Shaking the picture.** Once, at the heaviest hit: 6 to 14 pixels on a picture 1080 wide, gone after a quarter of a second. Down first, if it fell.
