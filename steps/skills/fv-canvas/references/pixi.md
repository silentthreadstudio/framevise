# PixiJS
*Tried with 8.24.0. MIT licence, about 118 KB packed. Look up the current documentation; version 7 code from the internet does not work.*

**Best at:** very many flat pieces, and filters over the whole picture. 30,000 pieces, each turning, took 0.02 s a picture. **Not for:** solid things, light that goes round something, pages with text.

```js
const r = new WebGLRenderer(); await r.init({ canvas, width: 1080, height: 1350, background, antialias: true, preserveDrawingBuffer: true });
const box = new ParticleContainer({ texture, boundsArea: new Rectangle(0, 0, 1080, 1350), dynamicProperties: { position: true, rotation: true, vertex: true, color: true } });
box.addParticle(new Particle({ texture, anchorX: .5, anchorY: .5 }));
window.draw = (t) => { /* set x, y, rotation, scaleX, scaleY, tint of box.particleChildren */ box.update(); r.render({ container: stage }); };
```

- **You call `render`.** Do not use `Application` with its ticker; it runs by the clock.
- **`dynamicProperties`:** what is not named there stays as it was at the start.
- **`update()`** after you changed particles, or nothing moves.
- **One texture sheet** for all kinds of pieces, a `Texture` with a `frame` for each.
- **Filters** (wave, colour split, melt): `Filter.from({ gl: { vertex: defaultFilterVert, fragment }, resources })`. Set `filterArea` to the whole picture, or the effect ends at the edge of the pieces.
- **Liquid:** `RenderTexture` with `format: 'rgba16float'`, soft spots with `blendMode = 'add'`, then one filter that cuts at a limit.

Strong when a cause sends it: a ring of bending that starts where something lands. An effect that lies over the whole film is a filter, and everybody has it.
