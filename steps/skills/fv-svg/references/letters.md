# Letters with opentype.js
*Tried with 2.0.2. MIT licence. 244 KB, so read the font once while you prepare, and keep only the outlines.*

**What it gives:** every letter as its real points and curves, at any weight of a variable font. So a letter can be pulled by its own point, become thinner, lose its accent, or turn into a frame.

```js
const font = opentype.parse(await (await fetch('font.ttf')).arrayBuffer());
const path = font.charToGlyph('O').getPath(x, baseline, size, { variation: { wght: 700 } }, font);
path.toPathData(2);      // for an SVG path or a morph
path.commands;           // the points, to pull them yourself
```

## What to know
- Accents of a composed letter stay where the thinnest weight has them. Move them by hand, some pixels.
- Ask for the width of a letter after you asked for its outline; before it can be wrong.
- Some letters of variable fonts cross themselves. Join their parts once.
- Read the licence of the font. Open Font License: may be used in films; some names are reserved for the original.
