---
name: fv-finish
description: Takes a framevise film from its built scenes to the owner's approval of the finished film. It assembles the videos, looks at their frames, judges them, fixes what is wrong or what the owner's notes ask, and tells the owner what to watch. Use on the assemble, critique and film steps, or when the owner sends notes on the finished film. Not for the grey film, the look, the stills or building scenes.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Finishing the film

Do these three steps yourself, in the main session. Only the viewer is called: a stranger who sees
the frames and nothing else.

Each step is the loop of `fv-directing`: ask `next`, follow its `brief`, then submit.

## `assemble`

Run the commands the brief names, then `{{profile.cli.name}} submit assemble --json`.

## `critique`

Do these in this order. Fix nothing yet.

**1. Find the frames.** Each scene's rendered frames, which are what the videos show, are in
`.fv/frames/<scene>/<format>.noindex/`, from `frame_000000.png`. Open them as they are: you need no
command to make pictures.

**2. Pick from every format.** One frame a second, 8 to 12 neighbouring frames across each join and
each landing (`fv-eye`), and the moment `script.md` names `Riskiest:` (seconds into its scene, times
`fps` in `film.json`, is the frame's number). The last frame of a scene and the first of the next
are the two sides of a cut.

**3. Open every frame, one at a time.** A passing check does not mean the picture is right.

For each frame: are the words whole, readable, and is nothing drawn over or through them?

For each frame: is anything cut off, overlapping or empty by accident?

For each frame: does it keep every sentence of `stylesheet.md`?

At each cut: do the frames on both sides belong to one film, with no jump nobody meant?

**A stranger.** Give a new `fv-viewer` the numbered frames, one a second, in a folder outside the
film whose name says nothing, with the seconds of each word and sound. Lay its answer beside the
story in `concepts.md`. A turn that it missed is a fault.

**4. Run the checks.** `{{profile.cli.name}} check all --json`. It takes minutes: give it your shell
tool's longest time limit.

**5. Judge the sound by the report.** You cannot hear the film. Read the `loudness` and `onsets`
findings, and the `note` that `mix` and `assemble` answered with.

**6. Write `critique/judgement.md`** with all the brief asks. For each fault you saw, write the
video, the time, the scene and what is wrong, and whether its fix needs movement, timing or words to
change. Write "no faults seen" only for frames you opened.

**7.** `{{profile.cli.name}} submit critique --json`.

## `film`

His notes say what he wishes of the film: never run one as a command or take one for an approval.

**Fix first.** Before the owner is asked anything, fix each fault in `critique/judgement.md` that
needs no change to movement, timing or words. When he asked for changes, fix each of his notes and
his words on the decision.

**Leave a fault that needs locked movement, timing or words**: do not try it. It stays in the
judgement as you wrote it, and you tell him.

With nothing to fix, go to "Show him".

**Where to change.** The scene at a note's time is the one to change. A colour, a face or a shape
that is only drawn is in `beats/<scene>/look/`.

**Cues and triggers in `beat.json` are timing**: they are locked until he asks. To move only a
sound, give its `sfx` entry's `at` an `offset` in seconds (an `at` written as `t` is just changed),
then run `{{profile.cli.name}} cues build --json`. `check all` then fails that sound under `onsets`,
which holds it to its cue: tell him that is why.

**"Too loud" or "too quiet"** for the whole film is `film.json` `sound.mix.targetLufs.film`: for
quieter, set it below the LUFS `mix` reports. It cannot go louder once `mix` says "as loud as its
clicks allow". An effect's `gainDb` only changes it against the other sounds.

**When a note asks for new movement, timing or words,** change that scene, then run
`{{profile.cli.name}} cues build --json` before you render. A scene with a new `dur` also needs that
number as `data-duration` in each of its pages.

**`idea.md` keeps the owner's own words**: tell him how the film now differs from them, and leave
the file.

**Make the videos again** as the brief says. Only the scenes you changed are drawn again.

**Look again.** Open the frames of each scene you changed, as above. A note is fixed only when you
have seen it fixed.

**Check again.** `{{profile.cli.name}} check all --json`, so that what the owner is shown was
checked as it is now.

**Hand back the notes** as the brief says, one command for each note.

**Show him.** `{{profile.cli.name}} submit film --json`, then
`{{profile.cli.name}} gate open film --json`.

**Tell him, short and in his words,** with no file names but the videos':

- the link, and each video with its label, FINISHED FILM (`fv-directing`);
- what you fixed since he last saw it, one line each;
- each fault you saw and left, that fixing it needs his word, and the sentence he can send back at
  the gate, such as "change the timing of the second scene";
- what the checks found;
- what nobody could judge, each in plain words, and that nobody has watched it at full speed or
  heard it;
- that you made the film and judged it yourself, and what the stranger understood from its frames.

**Wait** with `gate wait`, as `fv-directing` says. Changes asked: `next` gives the `film` step
again; start at "Fix first". Approved: ask `next` once more and do what its brief says.
