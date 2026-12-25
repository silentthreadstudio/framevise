# Is a library better?

**What it says to the viewer:** nothing. They see the line, never the tool.

A library is worth it when it does something that these scripts do not, and when its licence lets this
film use it. framevise gives you none for its pages, and a page reads only its own folder: so the user
must want it, and the file goes into the scene's folder. (The renderer has a copy of GSAP's core
inside for templates of its own. That is not a yes to use it here.) Versions and licences are as we
read them when this was written; read them again.

| Library | Good for | Not for | Licence |
|---|---|---|---|
| perfect-freehand 1.2.3 | a line recorded from a real hand, with real pressure, 5 KB | points you made up: time and pressure are still yours to make. Use `ink.js` | MIT |
| Rough.js 4.6.6 | sketchy charts and hatched fills, 28 KB | a sketch that becomes exact. Use `pencil.js`. Without a `seed` it is another drawing in each frame | MIT |
| flubber 0.4.2 | two solid outlines that you did not draw | holes: they vanish, and pop back at the end. Your own shapes: `fv-connect`, `outline.js` | MIT |
| lottie-web 5.13.0 | playing an animation that somebody gives you, 306 KB | making one. Some files do not draw the same frame twice: compare | MIT |
| GSAP 3.15.1 with its SVG plugins | long timelines, drawing on, morphs, paths, all in one, by people who know it | nothing it cannot do; the question is the licence | its own "no charge" licence, **not open source** |
| Rive | figures made in its own editor | code alone: without that editor there is no file | runtime MIT |

**About GSAP.** Free for most films, also paid ones. But its terms forbid use in tools that let people
build animations without code and that compete with its owner. Whether that touches this film or the
tool it is made with is for the user to decide, not for you. Do not add it by yourself.

**How to use one, if the user says yes**
- One file, already built for the browser, in the scene's folder. Nothing from a network address: the
  render has no network, and shows nothing without saying so.
- Its result must follow from the time. Give it a seed, turn off its own clock, and ask it for one
  moment on each `hf-seek`.
- Do its slow set-up once, before the first frame.
- Render the same strip forwards and backwards and compare the pictures.
- Keep the licence's text beside the file, with the address it came from. `asset add` takes pictures,
  sound and fonts, not code.

**The usual mistake.** A library for one line, and then its look for the whole film: everybody knows the
sketch of Rough.js and the bounce of a Lottie file. Choose the line first.

**Look for in the strip:** cover the name. Could it be anyone's? Then the line is the library's, not
yours.

**Mark:** that good libraries should be used more is CONFIRMED (said of the lines reel, as a whole).
Which one for what: PROPOSED.
