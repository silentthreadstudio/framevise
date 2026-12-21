# SVG and drawing traps

Read this before drawing strokes, morphing shapes or running a fluid. These are traps of the tools,
not techniques.

- **Strokes that draw on.** The DrawSVG plugin copes with hundreds of stroke reveals in one film.
- **Dots before a stroke starts.** Hiding a stroke with a dash exactly as long as the path leaves a
  dot at its start when the ends are round. Make the dash and its offset a little longer than the path.
- **Morphs that twist.** MorphSVG's linear mode gives clean shape changes. Its rotational mode can
  twist a shape into blobs. Look at the middle frame.
- **Morphs that do not move.** A paused morph needs lazy rendering turned off. A rotational morph
  jumped straight to its end can keep its start shape, so render the frame and look.
- **flubber is slow to set up.** Build each morph once, before the film plays, and reuse it on every
  frame.
- **Exact shapes.** For a shape that must be right at every step, such as a part of a disc, reveal it
  with a mask instead of morphing to it.
- **A hand-drawn look.** Rough.js makes one from the same geometry. Fix its seed, so every frame
  draws the same lines.
- **WebGL fluids need the GPU.** Without the browser's GPU they time out on the first frame. Rendering
  is in software unless the film opts into the GPU, and two renders must then match.
- **SVG filters.** Render twice and compare before you rely on one.
