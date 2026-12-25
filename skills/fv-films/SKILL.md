---
name: fv-films
description: Holds a whole finished framevise film to copy and change into another subject, with its storyboard, its animatic, two looks for one moment, its numbers with their source and its sound made from the movement. Use when starting the animatic of a film that draws a true thing from numbers, when several scenes must show one drawing without a jump, or when a film shall have sound without a music file. Not for one single join (fv-connect) or for choosing the idea (fv-idea).
license: Apache-2.0
metadata:
  version: 0.1.0
---

# A whole film to copy

`examples/venus/` is 30 seconds, 16:9 and 9:16. One line is drawn from Earth to Venus, then one
more each four days. In about eight years there is a rose. Seen from Earth, the same lines are five
loops. At the end both stand side by side, and one light runs through the same lines in both. Five
scenes, one camera, one clock, no cut that shows.

## Run it

1. Copy what is inside `<this skill>/examples/venus/` into your film's folder, which `framevise new`
   made, but not `critique/`: those are the rounds of this film, not of yours.
2. `sh share.sh plain` puts the shared scripts and the animatic's paint into every scene. A page may
   load only what lies beside it, so without this no page works.
3. `framevise cues build`, then `node sound.mjs`, then add each file of `made/` once:
   `framevise asset add made/line.wav --id movement-line --capability sfx --provider film`.
4. `framevise render all`, `framevise mix`, `framevise assemble`.
5. After the look is picked: `sh share.sh`, and the same pages have the finished paint.

## What is where

| File | Holds | Change it for |
|---|---|---|
| `shared/sky.js` | the numbers, what one line means, where each scene begins and ends, the layout of each format | another subject |
| `beats/<scene>/move.js` | what the sky does in this scene, as a function of time: 20 to 70 lines | another story |
| `beats/<scene>/beat.json` | every time of the scene, for picture and sound | another rhythm |
| `shared/look/` | the finished paint | another look |
| `plain/look/` | the animatic's paint | nothing, mostly |
| `looks/thread/look/` | the second look: thread and pins, where the first is light | a look to offer |
| `sound.mjs` | plays every `move.js` without a picture and makes a sound from its numbers | other instruments |
| `sketches/venus/` | the storyboard: six held pictures in plain shapes | another story |
| `critique/rounds/film/` | what a viewer found weak, what was redone, and what was better | nothing: read it before your own rounds |
| `research/` | each number with its source, and the script that counts the rest | your own sources |

## Make it another subject

Change one thing, render that scene, look, then change the next.

1. **Numbers in `sky.js`.** `VENUS` means "the other planet": keep that name and the classes in the
   code, and change its numbers and the word on screen in `names`. Tried with Mars: `year: 686.98,
   away: 1.524`, `EVERY = 8`, `LAP = 5480` give a rose with seven petals in 15 years, and the framing
   and the sides of the names follow. For something that does not go round, write another `place` and
   `lineOf`.
2. **`LAP`:** the day when the figure closes, a multiple of `EVERY`. Count it with
   `research/measurements/eight-years/count.mjs`, do not guess it. "Short of a whole round" must be
   under 10 degrees: the turn hides that much.
3. **The times** in each `beat.json`, then `framevise cues build`. Never a time in `move.js`. `near`
   in the scene `loops` needs one time for each close pass: five here, seven for Mars.
4. **The last word** in `beats/name/move.js`, with one time in `letter` for each letter. It may be
   shorter than the number of near places. `letters.js` holds only V, E, N, U and S, and says which
   letters cannot be made this way. For a word with one of those, such as MARS, take out the letters
   and `fly`, and put the word in the page as a second title with its own time.
5. **Every other word:** the pages of both formats, `film.json`, `script.md`, `research/`, `idea.md`,
   `concepts.md`, `concept.json`, the storyboard, and `what` in each `beat.json`. A new number needs
   its own source: open the page, never carry a date over.
6. **The look,** last.

## Why it holds together

- **One drawing for all scenes** (must). `JOINS` in `sky.js` says the state at each join and how fast
  it changes there. The scene before ends in it and the scene after begins in it.
- **One thing first** (must). One line, seen close, with three seconds of its own. 730 lines mean
  something only to somebody who has understood one.
- **What the words say must be true in that second** (must). When the counter stands, the planets
  stand. Venus only seems to turn back, so the title says "seems".
- **One thing moves at a time** (must). While Venus is to be followed, the Sun is dim and the line
  fades. After the first loop there is a rest, so that it is read before the others come.
- **Nobody leaves the stage** (must). While the camera moves back, both planets stay in the frame in
  each format. Count it from `place` for each frame; do not judge it from one picture.
- **The end shows, then says** (must). The lines of the loops fly over and build the rose, so one sees
  that both are the same lines; then the names; then the sentence; then the word. `sky.play` is called
  twice in `beats/name/move.js`: one drawing, two views. `from` and `flown` let the lines fly.
- **Close for what counts** (must). The first loop is small, so the camera comes near before it.
- **Something always moves** (good). At rest the camera still comes a little nearer. At the end the
  light in the lines goes on.
- **A quiet second before the turn** (good). Picture and sound both rest; so the turn is felt.
- **No sound without a cause** (must). A bell is a line that was born, and its height is the length of
  that line. When a time in the picture moves, run `node sound.mjs` again, and add the files under
  new ids: an id is never used twice.
