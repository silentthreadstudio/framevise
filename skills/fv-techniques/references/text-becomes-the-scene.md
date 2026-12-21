# Text becomes the scene

Job: join two beats
The viewer: watches a word open into the thing it names.
Use when: a word already on screen names what comes next.
Not when: the word does not name the next beat; the word is long, thin or small.
Write first: "The word <word> opens into <next picture>."

Rules
- Take over the word exactly where it sits, so nothing jumps.
- Dim the rest, then grow the word to the centre: start near 0.9 s.
- Turn its fill into a window on the next picture, and hold so it can be seen: start near 0.75 s.
- Push into one thick stroke until that stroke fills the frame, speeding up: start near 0.75 s.
- Keep the edges of the letters sharp all the way in.
- Once a film is usually enough.

Build it: use the letters as a mask over the next picture; aim the zoom at a point inside a stroke,
found from the letter's own outline, and compute it all from time. See
[the drawing traps](svg-traps.md) for masks and filters.
Sound: a tick as the word lifts, a sweep on the push, one low hit when the picture is full.
Serves: "Winter" into a snowed valley; "Engine" into its pistons; a town's name into its square.

Fails when: the push lands between letters, or the word was never readable as a word.
Check: the word reads before the push, and the last frame shows only the next picture.
