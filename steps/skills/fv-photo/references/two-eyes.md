# Moving inside a stereograph

Around 1850 to 1930 millions of cards were made with two photographs of the same moment, taken about 7 cm apart. Between the two one can really move: nothing behind things has to be invented.

1. **Cut out the two halves** without the edge of the card. Some have an arch at the top: keep it, or crop below it.
2. **Straighten and measure:** `framevise python scripts/stereo.py card.jpg out <x> <y> <width> <height> <x of the right half>` finds equal points, sets the right half straight and equally bright, and writes `L.jpg`, `R.jpg`, and two pictures of the distance, `DL.png`, `DR.png` (light = near). It takes a minute or two. The rest error should be below 1 pixel. Look at `look.png`: smooth walls, clear things in front.
3. **Show it:** go from 0.12 to 0.88 of the way from one eye to the other, in 2 to 3 seconds, not back and forth. For each pixel look from near to far until it meets the distance, in both pictures, and mix them by how near the eye stands; where one eye did not see the place, take the other.
4. **By hand:** glass, lamps, candelabra and polished things fool the measuring. Give them one distance each.

Reversed depth (near things look far)? The halves are swapped. Different light or moving people between the halves: another card.
