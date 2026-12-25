# Is a library better?

**What it says to the viewer:** nothing. They see the line, never the tool.

**Libraries are welcome when they do something that these scripts do not, and when their licence is written
down.** MIT, BSD, Apache and ISC let a film use them: take them without asking. Any other licence: name it to
the user, and wait for a yes. framevise ships none, and a page reads only its own folder, so the file goes
into the scene's folder. Versions and licences are as read when this was written: read them again.

| Library | Good for | Not for | Licence |
|---|---|---|---|
| three.js | true depth: a globe, a box, a turning thing, few and simple | shine, soft shadows, thousands of faces: there is no graphics card, so time one frame first | MIT |
| perfect-freehand 1.2.3 | a line recorded from a real hand, 5 KB | points you made up: use `ink.js` | MIT |
| Rough.js 4.6.6 | sketchy charts, hatched fills, 28 KB. Give it a `seed` | a sketch that becomes exact: `pencil.js` | MIT |
| flubber 0.4.2 | two solid outlines that you did not draw | holes: they vanish. Your own shapes: `fv-connect`, `outline.js` | MIT |
| lottie-web 5.13.0 | playing an animation that somebody gives you, 306 KB | making one. Some files draw a frame differently twice: compare | MIT |
| GSAP 3.15.1 | long timelines, drawing on, morphs, in one | what the scripts here do | its own "no charge" licence, **not open source** |
| Rive | figures made in its own editor | code alone | runtime MIT |

**GSAP is an open question.** It is free for most films, also paid ones, but its terms forbid tools that let
people build animations without code and that compete with its owner. Whether that touches this film is for
the user to decide. (The renderer holds a copy for its own templates; that is no yes.)

**How to use one**
- One file, built for the browser, in the scene's folder before the animatic is approved. Nothing from a
  network address: the render has no network.
- Its result follows from the time: give it a seed, turn off its clock, ask it for one moment on `hf-seek`.
- Do its slow set-up once, before the first frame.
- Render the strip forwards and backwards and compare.
- **Write the licence down:** its text beside the file, with name, version and the address it came from.
  (`asset add` takes pictures, sound and fonts, not code.)

**The usual mistake.** A library for one line, and then its look for the whole film: everybody knows the
sketch of Rough.js. Choose the line first. Cover the name: could the line be anyone's?
