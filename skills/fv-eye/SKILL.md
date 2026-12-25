---
name: fv-eye
description: Judges and betters a framevise film - makes sheets of pictures from it, has a new viewer score it part by part, finds the three weakest moments, redoes only those and keeps the better version. Holds the scorecard, the polish rounds, the working loop for every drawn scene, and what to do with the user's answer. Use when drawing a scene, before any animatic, motion test or film is shown, when a polish round is asked for, and when an answer or a note comes back. Not for choosing the look or writing the story.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Judge the film, and make it better

A whole film is not yet a good one. It gets good here: somebody new names the three weakest moments, you redo only
those, and the better version stays.

**You cannot watch at speed or hear.** You see pictures and you measure. Mood and movement cannot be judged from
one still: good stills have made dead films, and quiet ones good films. So look at strips, write "the picture is
clear" and never "it is moving", and ask the user to play it.

## 1. Make the sheets

```sh
node <this skill>/scripts/sheets.mjs <video> --out <folder> --strip 0-30 --full 1.2,3,5.8
```

`bun` works too. The second stands under each picture. It writes:

- `whole-…png`: one picture a second, for the whole. Each is as small as on a phone.
- `strip-…png`: 10 pictures a second of a range (`--rate 8` to `12`). A film up to 40 s: one range over all of it. A
  longer one: every join, landing, start and camera move, and each second where `measured.md` shows much change.
  Something flickers, or was called strange: `--rate 30` there. A fault of one single picture is felt, and hides
  between ten.
- `full-…png`: one picture at full size. **Take the first, middle and last of every text**: a line through a word, or
  a word on a word, is seen only here.
- `measured.md`: what changes and how loud it is, second by second; rests; silences.

For movement that you drew yourself, `scripts/probe.mjs` tells from its numbers what jumps, slides or hangs.

## 2. A polish round

Never show the first try. Must: one round at the animatic and at the motion test, whatever the scores; at the film
as many as it needs (step 8). `<place>` is `animatic`, `beat` or `film`.

1. **Assemble first,** the whole of what you will show. That is version 0, not the thing to show.
2. **A new `fv-viewer` scores it.** Make the sheets in a folder outside the film whose name says nothing, and copy
   [the scorecard](references/scorecard.md) and `research/facts.json` beside them. Give it the full path of **every
   file** there (it cannot list a folder), the length, the spoken words with their seconds or "no voice", and which
   parts to score. Not the story, not the words on screen, not what you doubt.
   At the animatic the parts are argument, transitions, shapes, reading: say "a sketch in flat shapes".
   `Opened` in its answer must name every sheet. If not, ask another new one.
3. **Write `critique/rounds/<place>/0.json`** from its answer: [round 0 of a film](examples/rounds/film/0.json). You add
   the `scenes`. Do not soften a score, and do not swap a weak moment for one that is easier to mend. Only a claim
   that it calls wrong you check yourself, at the source, before you change it.
4. **Keep the old one:** `mkdir -p turns/polish-1`, then copy there the folder of each scene you will touch,
   `film.json`, and the video as `old.mp4`.
5. **Redo only those moments,** section 3. Then `cues build`, `render`, `mix`, `assemble`.
6. **Old beside new, blind.** Another new viewer gets both under each other, one `--strip` for each moment, and is
   told the ranges only, not what to look for there:
   ```sh
   node <this skill>/scripts/sheets.mjs <old.mp4> <new.mp4> --out <folder> --strip 12.5-14 --blind <key file>
   ```
   Chance decides which is A. Keep the key file out of that folder, do not name it to the viewer, and open it
   after the answer.
7. **The better one stays, also when it is the old one.** Then put the old files back and make the video again.
   A tie: the old one. A third new viewer scores what stands now, as in step 2.
   Write `1.json`, with a `redone` for each of the three. Whole files to copy, with the parts that each place asks
   for: [animatic](examples/rounds/animatic/1.json), [motion test](examples/rounds/beat/1.json),
   [film](examples/rounds/film/1.json).
8. **Go on or stop.** Animatic and motion test: done after round 1; tell the user in one line what is still weak.
   The film goes on until every part has 8, and at least the score of the film beside it, if one was scored:
   `"stop": "at the measure"`.
   Two rounds that raise no part above its best score so far: `"stop": "no gain"`, section 4.

- **The maker does not judge alone.** Only a host without agents does it itself: the same sheets, the same card,
  `"by": "maker"`, and the user is told.
- **The user's words win over every score.** They like what the viewer finds weak: it stays. They want
  something changed that has a 9: change it. "Show me now": send the file.
- **framevise only counts:** it sees that scenes were scored, drawn anew and compared. It cannot see that a
  judgement was honest or a film good. Never tell the user that it proved quality.
- The fields: [polish rounds](../fv-directing/references/commands.md#polish-rounds).

## 3. Redo a moment

- **Change what carries it, not only a number:** another cause, another path, another shape, or nothing at all in
  that place. New easing on a weak idea is a weak idea with easing.
- Ask in this order: Can it be cut? Can something that is already in the picture do it? Must it be drawn anew? Only
  then times and sizes.
- The usual faults and their repairs stand with each part of [the scorecard](references/scorecard.md). How to
  build: joins `fv-connect`, movement `fv-motion`, camera `fv-camera`, light `fv-light`, sound `fv-sound`.
- **Leave every other second alone,** and say what must stay before you begin. Then look at the neighbours: a repair
  often breaks the next join.
- Drawing is done in [the working loop](references/loop.md): at least three turns, a strip in each. **Open it before you
  draw,** in every step. In a polish round the blind comparison ends it: no other viewer is needed to stop.

## 4. When a part does not rise

- **The same moment is weak after two repairs:** throw it away. The idea of it is wrong, not its timing.
- **Two rounds without gain:** stop polishing. The cause lies in an earlier step; write that step into `cause`:
  argument `concept` · transitions, shapes, a missing quiet `script` · look, reading `styleframes` · animation `beat`.
  Tell the user in two lines what does not get better and where you would go back to, and ask
  (`fv-directing`, "When a step fails").

## 5. Is a rest meant?

`check` warns when next to nothing changes for over 1 s, and fails over 2.5 s, or when more than 30 % of the film
stands still. That is **a question, not a verdict**: look at those seconds.

- **Meant:** words are being read, something has just landed, a hit is about to come. Name it in `intendedStill`, with
  that reason. Before a line that must be felt it may be almost 3 s, when something small in it stays alive: a
  breath, a flicker, a thread that swings.
- **Not meant:** the film waits for itself. Bring the next cause earlier, or cut the rest.
- A named rest passes, and still counts for the 30 %. Do not make things tremble to please the number: say it to
  the user, and why.

## 6. The first sheet of pictures

It shows most later faults, if you do not judge its beauty. Answer in writing:

1. With the words covered, what is this?
2. Which two pictures could swap?
3. What is new in each, apart from the background?
4. What in picture 2 comes out of picture 1?
5. Does each thing obey its own rule? A car follows its road.

## 7. The user's answer

**"Good" is not a yes to finishing,** and a note changes only its own seconds. As soon as an answer comes back, open
[answers](references/answers.md): what each word usually means, and the six causes of "strange".

**Tell the user:** "Somebody who knew nothing looked at the pictures, and I measured movement and sound. Nobody has
watched it at speed or heard it. Please play it once. What is it about, and where did you want to leave?" Say what you
redid, and name the weakest seconds that are left. Do not explain the story.
