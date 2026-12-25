# SVG and drawing traps

Traps of the tools, not techniques. Read them before drawing strokes, morphing shapes or planning a fluid.

- **Dots before a stroke starts.** A dash exactly as long as the path leaves a dot at its start when the
  ends are round. Make the dash and its offset a little longer, or hide the line until it has a length.
- **Morphs that twist or do not move.** Look at the middle frame of each. With a plugin: MorphSVG's linear
  mode is clean, its rotational mode can twist into blobs or keep its start shape; a paused morph needs lazy
  rendering turned off. flubber is slow to set up: build each morph once, before the first frame.
- **Exact shapes.** A shape that must be right at every step, such as a part of a disc, is shown through a
  mask instead of morphed.
- **Hand-drawn looks.** Fix the seed, so that every frame draws the same lines.
- **Many nodes.** More than a few hundred that change in each frame are slow: join copies into one path
  string, or paint them on one canvas.
- **Thin lines close together** flicker in the moving film, and not in a still. Look at it 270 px wide, moving.
- **WebGL fluids are not available.** They need the GPU and time out on the first frame without it.
  Rendering is in software, and a film cannot change that today. Show the flow another way.
- **SVG filters.** The slow ones, in seconds: `fv-styleframes`, looks. Render twice and compare before you
  rely on one.
