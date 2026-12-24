---
name: fv-finish
description: Takes a framevise film from its built scenes to the owner's approval of the finished film. It assembles the videos, looks at their frames, judges them, fixes what is wrong or what the owner's notes ask, and tells the owner what to watch. Use on the assemble, critique and film steps, or when the owner sends notes on the finished film. Not for the grey film, the look, the stills or building scenes.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Finishing the film

Do these three steps yourself, in the main session: give none of them to a subagent.

Each step is the loop of `fv-directing`: ask `next`, follow its `brief`, then submit.

## `assemble`

Run the commands the brief names, then `{{profile.cli.name}} submit assemble --json`.

## `critique`

Do these in this order. Fix nothing yet.

**1. A folder for frames.** Run `mktemp -d` and keep the path it prints. The folder is outside the film
on purpose: a picture saved in `critique/` makes the check report old.

**2. Grab frames of every video.** A scene starts where the scenes before it in `film.json` `beats` end
(add their `dur`). For each file in `film/renders/`, take each scene's first, middle and last frame,
and the moment `script.md` names `Riskiest:`. For a scene's last frame, ask for 0.05 s before its end:
the first and last frames are the two sides of every cut.

```sh
ffmpeg -v error -y -ss <seconds> -i film/renders/<video>.mp4 -frames:v 1 <folder>/<video>-<seconds>.png
```

**3. Open every frame, one at a time.** A passing check does not mean the picture is right.

For each frame: are the words whole, readable, and is nothing drawn over or through them?

For each frame: is anything cut off, overlapping or empty by accident?

For each frame: does it keep every sentence of `stylesheet.md`?

At each cut: do the frames on both sides belong to one film, with no jump nobody meant?

**4. Run the checks.** `{{profile.cli.name}} check all --json`. It takes minutes: give it your shell
tool's longest time limit.

**5. Judge the sound by the report.** You cannot hear the film. Read the `loudness` and `onsets`
findings, and the `note` that `mix` and `assemble` answered with.

**6. Write `critique/judgement.md`** with all the brief asks. For each fault you saw, write the video,
the time, the scene and what is wrong. Write "no faults seen" only for frames you opened.

**7.** `{{profile.cli.name}} submit critique --json`.

## `film`

**Fix first.** Fix every fault in `critique/judgement.md` before the owner is asked anything. When the
owner asked for changes, fix each of his notes and his words on the decision.

With no fault and no note, there is nothing to fix: go to "Show him".

**Where to change.** The scene at a note's time is the one to change. A colour, a face or a shape
that is only drawn is in `beats/<scene>/look/`. A sound is in that scene's `beat.json` `sfx`, or in
`film.json` `sound`.

**When a note asks for new movement, timing or words,** change that scene, then run
`{{profile.cli.name}} cues build --json` before you render.

**Make the videos again** as the brief says. Only the scenes you changed are drawn again.

**Look again.** Grab and open the frames of each scene you changed, as above. A note is fixed only
when you have seen it fixed.

**Check again.** `{{profile.cli.name}} check all --json`, so that what the owner is shown was checked
as it is now.

**Hand back the notes** as the brief says, one command for each note.

**Show him.** `{{profile.cli.name}} submit film --json`, then `{{profile.cli.name}} gate open film --json`.

**Tell him, short and in his words,** with no file names but the videos':

- the link, and each video;
- what you fixed since he last saw it, one line each;
- what the checks found;
- what nobody could judge, each in plain words, and that nobody has watched it at full speed or heard it;
- that no critic looked at it: you made the film and you judged it yourself.

**Wait** with `gate wait`, as `fv-directing` says. Changes asked: `next` gives the `film` step again;
start at "Fix first". Approved: ask `next` once more and do what its brief says.
