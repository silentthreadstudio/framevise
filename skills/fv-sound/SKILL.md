---
name: fv-sound
description: Makes picture and sound of a framevise film one event - one list of times, silence before the peak, two songs to choose from and how to measure them, effects made from the movement, a voice with real pauses. Use when writing cues, effects or a music prompt, when bringing in a song or a recording, or when sound feels late, flat or pasted on. Not for cloning a voice.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Picture and sound are one event

Work on sound while the film is grey. Sound changes the timing, and after the animatic is approved the
lengths are locked.

**You cannot hear.** You can measure, and the user can listen. Never say that a sound is good. Say what
you measured and ask them to listen once.

## Order of work

1. Write the silences into the story: where, how long, what follows.
2. The voice, if there is one. **The words lead:** make it first; its word times set the picture.
3. Two songs, or two scores made in code. The user picks. Measure the winner. With a voice, cut or shift
   the song to the words; without one, move the scenes to its hits.
4. One list of times for picture and sound, then the effects.
5. `mix`, `assemble`, measure the delivered video, and ask the user to listen.

## Rules

1. **Must: one list of times drives picture, voice and sound.** Two lists drift apart at the first
   change. In framevise it is the scene's `cues`: `move.js` reads them through `times.js`, and each
   effect's `at` names the same cue or word. Run `cues build` after any change of time. A cue in
   `beat.json` is `"cues": { "stops": { "t": 1.1 } }`, in scene seconds; `move.js` reads it as
   `window.TIMES[root.dataset.format].cues.stops` (more: `fv-beat-plan`).
2. **Must: silence before what matters.** About **1 s before a hit** and **almost 3 s before a line the
   viewer should feel**; less is not noticed as waiting. Keep the picture alive in it: a long black
   reads as the end.
3. **Must: no room noise under a drawn film.** No hum, air or hiss: viewers hear it as a fault.
   Silence is true silence.
4. **Must: new music and new sounds for each film.** The same ones again make every film the same.
5. **Must: the voice wins.** The mix already sets music and effects under it. `sound.mix.duck` in
   `film.json` changes the music's dip (`db`, `downMs`, `upMs`). Never bake a dip into a file.
6. **Good: continuous sounds follow speed.** Faster is louder and brighter; still is silent.
7. **Good: effects in the music's key**, so that a run of steps becomes a melody.

A silence goes in `film.json`, in film seconds. It cuts voice and music; effects ring on, so put none
inside it. Use it
even when the song stops by itself: the take may not stop where you asked.

```json
"sound": { "holds": [{ "from": 24.0, "to": 26.8 }] }
```

## Music

Ask for **two songs that differ in instrument**, not in mood: the user tells instruments apart in a
minute. A prompt has **five parts**:

1. instruments by name,
2. the exact tempo and count (`96 BPM, 4/4`),
3. what happens, second by second,
4. room for the voice,
5. a list of noes.

**No music tool?** Make two scores in code from the picture's own times: for a short,
drawn or counting film. How: [music](references/music.md).

The music model does not keep your seconds. **Never plan a cut on the prompt: measure the take.** Read
[music](references/music.md) before you write a prompt.

## Effects

Make them from the movement: the speed of a thing gives its sound, a contact gives a knock. Small and
hard is high and short; large and soft is low and long.

- Quick: `{{profile.cli.name}} asset add --synth tick|knock|swish`.
- Your own: copy [effects.mjs](scripts/effects.mjs) outside the scene folders, put in the function that
  `move.js` moves the thing by, and run `node effects.mjs <folder>`. It writes a slide that follows
  speed and three knocks. Add each file: `{{profile.cli.name}} asset add <folder>/slide.wav --id slide --capability sfx
  --licence "made for this film"`.

Then give each sound its entry in the scene's `sfx`. A contact takes `"align": "peak+1f"`, so its peak
lands one frame after the picture. A sound that follows speed takes `"align": "start"`, on the cue
where the movement starts.

```json
{ "id": "stop", "at": { "mark": "beat:open.cue:stops" }, "asset": "drawer-stop", "gainDb": -8,
  "align": "peak+1f", "kind": "action", "what": "the drawer hits its stop" }
```

Make one sound clearly the loudest, with `gainDb`. A generated effect needs a prompt with material, gesture, room, length and what must not be there.

**Many become one:** knocks that come faster and faster (45 a second and up) melt into one note.

## Voice

- **Must:** use the default voice, Kokoro's Heart, without `--voice`, and ask nothing about it. Another
  voice only when the user asks. Keep its natural speed.
- **Must:** make the voice first: write `voice/lines.json`, run `{{profile.cli.name}} job run voice --json`.
  A cue then names a word, `{ "mark": "voice:w3.start" }`, never a guessed second (`fv-beat-plan`,
  sound files).
- **Good:** write short pauses into the line with punctuation, and keep the pauses that the take has.
  Actions play under them.
- **A long silence inside one take:** cut the take between two words and place the second piece later.
  `from` and `to` are take seconds, `at` is scene seconds:

```json
"plays": [{ "source": "voice", "segments": [
  { "from": 0, "to": 4.2, "at": 0.4 },
  { "from": 4.2, "to": 6.1, "at": 7.4 }] }]
```

**The user's own recording** comes in with `{{profile.cli.name}} asset add rec.wav --id take --capability voice`
(`fv-beat-plan`, sound files, has the rest). Word times come from the tool or service that made them.
With none, leave the word list `[]`, find where each phrase starts and cue by `{ "t": seconds }`:

```sh
ffmpeg -nostdin -hide_banner -nostats -i rec.wav -af silencedetect=noise=-35dB:d=0.25 -f null - 2>&1 | grep silence_
```

Each `silence_end` is the start of a phrase. Raise `-35dB` to `-30dB` if a noisy room shows no silence.

## Check the delivered film

Read loudness and holes from the video that `assemble` wrote: in `film/animatic/` at the script step,
in `film/renders/` later. Read **hits against frames from the effects alone**, where no music hides them:

```sh
node take.mjs film/renders/<film>-<format>.mp4
node take.mjs .fv/sound/film/renders/<film>-<format>/effects.wav
ffmpeg -nostdin -hide_banner -nostats -i film/renders/<film>-<format>.mp4 -af ebur128=peak=true -f null - 2>&1 | tail -n 14
```

[take.mjs](scripts/take.mjs) is run from where you copied it. Aim at **I: about -16 LUFS** and **Peak:
under -2 dBFS**; `film.json` holds both targets.

| Ask | Read in the numbers |
|---|---|
| Is the silence there? | `holes` shows it, at the right second and length |
| Are the hits on their frames? | each `hits` time of `effects.wav` against its contact |
| Is one moment the biggest? | the level of each second; if all are alike, none matters |

**Tell the user:** "I cannot hear this. I measured that the hits are on their frames and that it is
silent before the peak. Please listen once, all through, with your eyes closed. Which sound is wrong?"
