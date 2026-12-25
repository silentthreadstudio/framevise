# The film, file by file

## Run it

1. `sh <this skill>/examples/venus/share.sh into <film folder>`, then go there. If the film is not
   called `venus`, put its name into `id` of `film.json`. `idea.md` is empty: write your user's words.
2. `sh share.sh plain` puts the shared scripts and the animatic's paint into every scene. Without it no
   page works.
3. `{{profile.cli.name}} cues build`, `node sound.mjs`, then for each file of `made/`:
   `{{profile.cli.name}} asset add made/line.wav --id movement-line --capability sfx --provider film
   --licence "made for this film"`.
4. The steps as `next` gives them. After the pick, copy `looks/<pick>/look/` over `shared/look/`, then
   `sh share.sh`: the same pages have the finished paint. Not into the scene, as `fv-styleframes` says for other films:
   `share.sh` would write over it. The looks are `thinlight` and `thread`.
   `stylesheet.md` tells of `thinlight`: after another pick rewrite it, its first line `The pick: <look>` first.

| File | Holds |
|---|---|
| `sketches/venus/` | the storyboard: six held pictures |
| `shared/sky.js` | the numbers, what a line means, the state at each join, the layout of each format |
| `beats/<scene>/move.js` | what the sky does here, as a function of time |
| `beats/<scene>/beat.json` | every time of the scene, for picture and sound |
| `plain/look/` · `shared/look/` | the animatic's paint · the finished paint |
| `looks/thread/look/` | the second look, thread and pins: another material, not another colour. For a new look, bring the font as `fv-styleframes` says; these two (Geist, Instrument Serif) are under the SIL Open Font License |
| `sound.mjs` | plays every `move.js` without a picture and makes sound from its numbers |
| `research/` | each number with its source, and the script that counts the rest |
| `critique/rounds/` | what viewers found weak, what was redone, which version stayed |

## Another subject

Change one thing, render that scene, look, then the next.

1. **Numbers in `sky.js`.** `VENUS` means "the other planet": keep the name, change its numbers and
   the word in `names`. Mars: `year: 686.98, away: 1.524`, `EVERY = 8`, `LAP = 5480` give seven petals in
   15 years. For what does not go round, write another `place` and `lineOf`.
2. **`LAP`,** the day when the figure closes, a multiple of `EVERY`. Count it with
   `research/measurements/eight-years/count.mjs`: under 10 degrees short of a whole round.
3. **Times** in `beat.json`, never in `move.js`. `near` and `closed` in `loops` need one for each close
   pass: when the planet is nearest, and when its loop is closed. `NEAR[0] - 21` in `loops/move.js` and
   `sound.mjs` is the day it turns back: for Mars 36 days before.
4. **The last word** in `beats/name/move.js`, one `letter` time for each letter. `letters.js` holds only V,
   E, N, U, S. For another word take out `fly` and set it as a second title.
5. **Every other word:** pages, `film.json`, `script.md`, `research/`, `concepts.md`,
   `concept.json`, storyboard. A new number needs its own source.

## Why it holds together

- **One drawing for all scenes** (must). `JOINS` in `sky.js` says the state at each join and how fast it
  changes there. One scene ends in it, the next begins in it.
- **One thing first** (must). One line, close, for three seconds. 730 lines mean something only to
  somebody who understood one.
- **A whole figure in every picture** (must). In `turn`, `stand` goes from 0 (Sun) to 1 (Earth) for all
  lines at once, so each picture between is a flower too. With a delay for each line it was a tangle.
- **Words are true in their second** (must). When the counter stands, the planets stand. The time in
  `closed` moves Venus, so a loop is closed when its number and bell come.
- **What we follow stays in the picture** (must). A camera that went in too early lost Venus for four
  pictures, and that version lost.
- **Show, then say** (must). At the end `stand` runs back, and the loops' lines open into the rose. Then
  names, sentence, word. `sky.play` is called twice: one drawing, two views.
- **No sound without a cause** (must). A bell is a line that was born, as high as the line is short. After
  a changed time run `sound.mjs` again and add the files under new ids.
