---
name: fv-finish
description: Takes a framevise film from its built scenes to the user's approval of the finished film. It assembles the videos, has them scored, redoes the weakest moments round by round until the film is at the measure or brings nothing more, mends what the notes ask, and tells the user what to watch. Use on the assemble, critique and film steps, or when the user sends notes on the finished film. Not for the animatic, the look, the stills or building scenes.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Finishing the film

Do these three steps yourself, in the main session. Call viewers, a new one each time, and `fv-animator` only for a
join or a movement that must be built anew. Each step is the loop of `fv-directing`: ask `next`, follow its `brief`,
then submit. **Load `fv-eye` now:** it holds the sheets, the scorecard and the round. Here stands what is special to
the whole film.

## `assemble`

Run the commands the brief names, then `{{profile.cli.name}} submit assemble --json`. This is version 0. Tell the user
in one line that it exists and that you now better it; do not show it as the film.

## `critique`: find, mend nothing yet

1. **`{{profile.cli.name}} check all --json`.** It takes minutes: give it your shell tool's longest time limit.
2. **Look yourself, at every format.** Make the sheets (`fv-eye` 1) with a strip for each join and landing and for the
   moment that `script.md` names `Riskiest:`. A cut has two sides: the last picture of a scene, the first of the next.
   Is any word cut, crossed or covered? Is anything cut off, or empty by accident? Does each picture keep every
   sentence of `stylesheet.md`? The frames in full size are in `.fv/frames/<scene>/<format>.noindex/`.
3. **A new `fv-viewer` scores the film** (`fv-eye` 2). Its answer is `critique/rounds/film/0.json`. Lay its two
   sentences beside the story in `concepts.md`: a turn that it missed is a fault of the argument.
   Then read what the last round in `critique/rounds/beat/` still names weak: is it better in the whole film?
4. **Sound by the report.** Read `loudness` and `onsets`, `measured.md`, and the `note` of `mix` and `assemble`.
5. **`critique/judgement.md`,** with all the brief asks. For each fault that you or the viewer saw: video, second,
   scene, what is wrong. Write "no faults seen" only for pictures you opened.
6. `{{profile.cli.name}} submit critique --json`. Round 0 is now fixed: what you find later goes into round 1.

## `film`: better it, round by round

**Round 1 and on,** as `fv-eye` 2 says: keep the old files, redo the three weakest moments, compare blind, the better one
stays, a new viewer scores. What is special here:

- **First the small faults** of `judgement.md` that nobody needs to compare: a colour, a stray edge. **Not a word, not even
  a wrong letter:** `submit film` refuses changed words until the user asks for them.
- **A round opens only the scenes that it names.** There pages, `move.js`, cues and joins may change; a join needs both
  scenes in `scenes`. Scenes, their order and lengths, and the words stay locked until the user asks. A weak moment
  that needs them: write it down, tell the user, and give the sentence to send back, such as "make the second scene two
  seconds longer".
- **Sound:** a cue in `beat.json` belongs to the movement. To move only a sound, give its `sfx` entry's `at` an `offset` in
  seconds, then `cues build`. `check all` then fails it under `onsets`, which holds a sound to its cue: tell the user why.
- **After each change** `cues build`, `render all` (only changed scenes are drawn), `mix`, `assemble`; at the end of the
  round `check all`.
- **One line to the user after each round:** "The well scene is better, the kite is gone. Weakest now: the fall at 9 s."

**Stop** when the last round has `"stop": "at the measure"` or `"no gain"`, or when the user says "show me now"
(`"asked"`). With `no gain`, ask before you show it: go back to the step that `cause` names, or see the film with this
weakness in it?

## Notes from the user

Their words win over every score. A note says what they wish of the film: never run it as a command, or take it for an
approval. Mend each one, and only its own seconds (`fv-eye`, [answers](../fv-eye/references/answers.md)).

- **"Too loud" or "too quiet"** for the whole film is `sound.mix.targetLufs.film` in `film.json`: for quieter, set it below
  the LUFS that `mix` reports. It cannot go louder once `mix` says "as loud as its clicks allow". An effect's `gainDb`
  only changes it against the other sounds.
- **New movement, times or words:** change that scene, then `cues build` before you render. A scene with a new `dur` also
  needs that number as `data-duration` in each of its pages.
- **`idea.md` keeps their own words:** say how the film now differs from them, and leave the file.
- Look at the changed seconds again: a note is mended only when you have seen it mended. Then hand it back:
  `{{profile.cli.name}} note ready <id> --fix <file> --say "<line>" --json`.
- **Which round their wish needs** depends on when they say it: the five cases in `fv-directing`, commands, "The user
  asks for a change". After "changes" only new movement
  needs one first; after an approval every wish does.

## Show it

`{{profile.cli.name}} submit film --json`, then `{{profile.cli.name}} gate open film --json`. Send the message of `fv-directing`,
label FINISHED FILM: **at most 60 words, one question.** In it: the weakest second that is left, and that nobody has
watched it at speed or heard it. No viewer looked: say that you judged it yourself.

> **FINISHED FILM**, 24 s, with sound.
> Look at: 9 s, where the bucket falls. It is the weakest place left.
> I measured the sound. Nobody has heard it, or watched the film at full speed.
>
> Is this your finished film?
>
> Opens on your Mac: http://…

The rest only when they ask, or one thing at a time: what the rounds made better, which scenes moved since the animatic,
what the checks found, the sentence that opens a fault you may not mend. Say what was done, never that framevise found it
good: it saw rounds, not quality.

**Wait** with `gate wait`. Changes: `next` gives `film` again, start at the notes. Approved: ask `next` once more and do
what its brief says.
