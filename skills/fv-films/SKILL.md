---
name: fv-films
description: Holds a whole finished framevise film to copy and change into another subject, with its storyboard, its animatic, two looks for one moment, its numbers with their source and its sound made from the movement. Use when starting the animatic of a film that draws a true thing from numbers, when several scenes must show one drawing without a jump, or when a film shall have sound without a music file. Not for one single join (fv-connect) or for choosing the idea (fv-idea).
license: Apache-2.0
metadata:
  version: 0.1.0
---

# A whole film to copy

`examples/venus/` is 30 seconds, 16:9 and 9:16. One line is drawn from Earth to Venus, then one
more each four days. After eight years there is a rose. Seen from Earth, the same lines are five
loops. Five scenes, one camera, one clock, no cut that shows.

## Run it

1. Copy what is inside `<this skill>/examples/venus/` into your film's folder, which `framevise new`
   made.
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
| `research/` | each number with its source, and the script that counts the rest | your own sources |

## Make it another subject

Change one thing, render that scene, look, then change the next.

1. **Numbers in `sky.js`.** Two things that go round, how long one round takes and how far out it is.
   Tried with Mars: `year: 686.98, away: 1.524`, `EVERY = 8`, `LAP = 5480`. Those three lines give a
   rose with seven petals and seven loops in 15 years, through all five scenes. For something that
   does not go round, write another `place` and `lineOf`.
2. **`LAP`:** the day when the figure closes. Count it with
   `research/measurements/eight-years/count.mjs`, do not guess it: "short of a whole round" should be
   a few degrees at most, and `LAP` a multiple of `EVERY`.
3. **The times** in each `beat.json`, then `framevise cues build`. Never a time in `move.js`.
4. **The words,** in the pages, in `film.json` and in `script.md`; the names in `sky.js`, and the side
   on which each stands. The last word has one letter for each near place: with seven places, take a
   word of seven letters or leave `fly` out.
5. **The look,** last.

## Why it holds together

- **One drawing for all scenes** (must). `JOINS` in `sky.js` says the state at each join and how fast
  it changes there. The scene before ends in it and the scene after begins in it.
- **One thing first** (must). One line, seen close, with three seconds of its own. 730 lines mean
  something only to somebody who has understood one.
- **Something always moves** (good). At rest the planets go on slowly; where they wait for a line, the
  camera comes nearer. No picture is frozen.
- **A quiet second before the turn** (good). Picture and sound both rest; so the turn is felt.
- **No sound without a cause** (must). A bell is a line that was born, and its height is the length of
  that line. When a time in the picture moves, run `node sound.mjs` again, and add the files under
  new ids: an id is never used twice.
