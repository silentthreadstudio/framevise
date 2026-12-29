# Three.js
*Tried with 0.188. MIT licence. It is in `node_modules/three` of the video already when the user installed the film tools; otherwise ask as before, then `npm install three`. Look up the current documentation before you use something that is not here.*

**What it is best at:** solid things, real light, a camera that goes round them, a thousand equal pieces that each move. **Not for:** pages with text, 30,000 flat pieces (PixiJS is quicker).

## What must be so in a film
- **You call `render`.** No `setAnimationLoop`, no `Clock`, no damping that remembers. Everything is set again from `t` for each picture.
- **`preserveDrawingBuffer: true`,** or a picture taken from outside is empty.
- **Real graphics chip.** Without it some shaders draw black. Check that one picture is not empty before you render a thousand.
- **Wait** for fonts, pictures and models before you say `ready`.
- **Chance from a fixed seed,** never `Math.random()` while rendering.

## What cost us time
- **`envMapIntensity` does nothing** when the light comes from `scene.environment` (since 0.163). The material needs its own `envMap`. `stage.add()` does that.
- **Lights are physical.** One sun of 1 is dark. About 2 for the sun and 1 for the sky gives a ground near its own colour. If the ground is white in the picture, everything else is wrong too: set the light on the ground first.
- **No tone mapping** when brand colours must be exact. With it, a yellow becomes mustard.
- **Shadows:** a 4096 map only over the part that is seen, small `bias` and `normalBias`, `radius` 2 to 4. A shadow camera that is too big gives blocks.
- **Glass sees only what is not glass.** One see-through thing disappears behind another. Put lines, letters or matt things behind it.
- **Text:** draw it on a canvas in the size it will have on screen, twice as fine, `anisotropy` 16, and put it on a smooth, matt surface. Letters on knobs, or in glass, cannot be read.
- **A drawing buffer that is lost.** In very heavy pictures the chip can give up and return blanks. Save each picture, continue where it stopped, and look for blanks at the end.

- **A shape you built yourself is grey or black:** its faces look the other way. Turn the order of the points, before you touch the light.
- **A tube that grows** (straw, cable, stalk): make it once in full length and only draw as far as it has come.
- **A wall:** the stage has only a floor. Add a plane behind, in the same material, with a round corner between them if you do not want to see the edge.

## Many equal pieces
`InstancedMesh`: one shape, one material, a matrix and a colour for each piece. 1,090 bricks with soft shadows: 0.18 s a picture at 1080x1350. Set `instanceMatrix.needsUpdate` after moving them. If one piece must become special (picked up, turned, thrown), hide it in the group and draw it alone.

## A different surface without a new shader
`material.onBeforeCompile` lets you put a line into the finished shader: light of water on a floor, a dark rim, day that becomes night from one point. Give the material its own `customProgramCacheKey`, or two materials share the first one's shader.

## The same picture twice
Plain scenes gave the same picture each time. With see-through materials, a new start of the page can differ by 1 step of 255: nobody sees it, but a strict comparison fails. Compare with a small tolerance.
