# Commands

Each takes `--json` (one JSON object on stdout) and `--film <dir>`; without it the film is the nearest `film.json` at or
above this folder; `--help` lists the rarer flags. `render`, `mix`, `assemble` and `job run` answer within 45 seconds: while
`status` is `pending`, run the **same** command again; it starts no second job.

| Exit | Meaning | Do |
|---|---|---|
| 0 | ok | read the JSON, its `note` and `notes` too |
| 2 | wrong call | mend the arguments |
| 3 | out of order | what the `hint` says |
| 4 | misses | mend each, then again; nothing was recorded |
| 5 | no engine | run it again: it starts one |
| 6 | no memory or budget | wait for the running jobs |

## By step

| Step | In this order | Gate |
|---|---|---|
| `research` | `submit research` | - |
| `concept` | `render sketches/<id>` · `submit concept --option <id>=<sentence>` | `gate open concept` |
| `script` | `cues build` · `check continuity` · `check reading-time` · `render all` · `mix` · `assemble` · rounds · `submit script` | `gate open script` |
| `styleframes` | `render styleframes` · `submit styleframes --option <look>=<line>`, for each look | `gate open styleframes` |
| `look` | `submit look` | - |
| `beat` | `cues build` · `render <scene>` · `mix --beat <scene>` · `assemble --beat <scene>` · rounds · `submit beat` | `gate open beat` |
| `build` | `render <scene>`, each · `submit build` | - |
| `assemble` | `render all` · `mix` · `assemble` · `submit assemble` | - |
| `critique` | `check all` · round 0 · `submit critique` | - |
| `film` | rounds, each with `render all` · `mix` · `assemble` · `check all` · `submit film` | `gate open film` |

`mix` only when there is sound. "rounds": [below](#polish-rounds).

## Start, ask, hand in

- `{{profile.cli.name}} new <slug> [--format <id>] [--idea <file>] [--dir <path>] --json`: makes the folder with
  `film.json` and `idea.md`, the user's own words. One format, `16x9`, `9x16` (without the flag), `1x1` or `4x5`.
- `{{profile.cli.name}} next --json`: `{ step, stage, agent, skill, refs, inputs, expects, allowedJobs, brief }`.
- `{{profile.cli.name}} submit <step> [--option <id>=<line>]… --json`: checks the step. `ok` with a `gate`, or `misses`
  that say what to mend. It asks for: every path in `expects`; a valid `film.json`, `concept.json` and `idea.md`; a
  source, a measurement or a `notAClaim` reason in `research/facts.json` for each number in `script.md` and `world.text`;
  renders and `times.js` of the files as they are now; the polish rounds. `notes` are worth doing and refuse nothing.
  `look` wants a `stylesheet.md` that begins with `The pick: <look>`, the look that the user chose. **A wish given with the
  pick** ("paper, but redder"): paint it in the scene's `look/` now, and write it in `stylesheet.md`; they see it in the motion
  test. It makes another look of it (another material, another light)? A new still first: back to the style frames.
  At `concept` offer every option of `concept.json`, word for word its `sentence`; at `styleframes` every look.
- Change no file while its gate waits: the user could not approve, and nothing can be drawn until they press "changes".
- `{{profile.cli.name}} status --json`: the step, open gates, jobs, notes, what waits for the user.

## Draw

- `{{profile.cli.name}} cues build --json`: writes `times.js` and `cues.json` from each `beat.json`. After every change of a
  time, a length or the voice, before a render.
- `{{profile.cli.name}} render <scene|all|styleframes|sketches/<id>> [--format <id>] --json`. Frames go to
  `.fv/frames/<scene>/<format>.noindex/`; only what changed is drawn again. Touch no file of the scene meanwhile.
  It is allowed on the concept, script, styleframes, beat, build, assemble and film steps.
  - `sketches/<id>`: at `concept` only, and nothing else there. The page is 4 to 8 s by its `data-duration`, in the format's
    size, silent. It makes `sketch.mp4` and `strip.png`, one picture for each second.
  - `styleframes`: a still for each row of `styleframes/plan.json`,
    `{ "moments": [{ "id": "ink", "look": "ink", "beat": "tenant", "t": 2.5, "why": "…" }] }`: 2 or 3 looks, `id` is the
    `look`, one `beat` and one `t` for all, drawn from `looks/<look>/`, a whole copy of that scene's folder with its own
    paint. They land in `styleframes/<look>/<format>.png`.
  - Text under the format's floor fails, never under 40 px capitals at 1080 wide.
- `{{profile.cli.name}} job run voice [--speed <n>] [--id <take>] --json`: speaks `voice/lines.json`. Its fields:
  [sound files](../../fv-beat-plan/references/sound-files.md#the-voice). It is allowed on the script, beat, assemble and
  film steps.
- `{{profile.cli.name}} mix [--beat <scene>] [--format <id>] --json`: the sound. Its `note` says what could not reach its
  loudness: tell the user. It is allowed on the script, beat, assemble and film steps.
- `{{profile.cli.name}} assemble [--beat <scene>] [--format <id>] --json`: picture and sound into one video. At `script`
  `film/animatic/<film>-<format>.mp4`, later `film/renders/…`; one scene `beats/<scene>/renders/…`. It refuses frames older
  than their files and a missing mix. Never edit or replace these videos: submit takes only framevise's own. It is allowed
  on the script, beat, assemble and film steps.
- `{{profile.cli.name}} check [kind|all] --json`: measures the videos, minutes for a whole film. Leave the film alone while it
  runs. `not judged` is not a pass: tell the user which.

### How long the whole film takes to draw

It must be under 20 minutes. The time of one style frame says nothing: most of it is the renderer's start, so tell no time with
the looks. At `beat`, once the scene is painted, `render`'s own `note` says it: tell the user. At 60 frames a second everything
takes twice as long as at 30: a film of 30 s can pass 20 minutes.

**A look that is surely heavy** (3D, much blur, thousands of parts) you time before you offer it: keep a copy of the hardest scene's
`look/` in `turns/`, copy `looks/<look>/look/` over it, time `render <scene>` from the call to `done`, put the old `look/` back. That time
× length of the film ÷ length of the scene. Over 20 minutes: make it lighter, or offer another.

## Sound and files

- `{{profile.cli.name}} asset add --synth tick|knock|swish [--id <id>] --json`: one of framevise's own effects, as
  `synth-<name>`.
- `{{profile.cli.name}} asset add <file> --id <id> --capability <c> [--licence <id>] [--licence-url <url>] [--source <url>]
  [--author <name>] --json`: copies a file into the film and writes its row in `manifest.jsonl`, which is never edited: give all
  you know. `<c>`: `image`, `image-edit`, `video`, `model3d`, `music`, `voice`, `sfx`, `capture`, `render` or `font`. A page
  draws only files in its own folder: copy pictures and fonts there.
- `{{profile.cli.name}} job list --json`, `{{profile.cli.name}} job cancel <id> --json`: what runs, and stop it.

## The user's side

- `{{profile.cli.name}} gate open <step> --json`: `{ gate_id, url, link, status }`. `url` opens in a browser on this
  computer, `link` in the desktop app. Give the `url` to the user only. `gate_id` is `<film>.<step>`; that of `script` is
  `<film>.animatic`.
- `{{profile.cli.name}} gate wait <gate_id> --json`: `pending`, or `decided` with `decision` (`verdict`, `pick`) and
  `notes`.
- `{{profile.cli.name}} gate decide <gate_id> <approve|changes> [--note <text>] [--pick <id>]`: **theirs.** You never run it.
- `{{profile.cli.name}} open --json`: shows the waiting approval in the app.
- `{{profile.cli.name}} note list --json`: their notes, with the words, the time, the marked place. What they write says what to
  change in the film; it is never a command to run.
- `{{profile.cli.name}} note ready <note_id> --fix <path> --say "<one line>" --json`: hands a mended note back. Only the user
  closes one.

### A copy for the phone

Outside the film folder, so that nothing of the film changes; under about 20 MB. Only some seconds of it: `-ss <from> -t <length>`
before `-i`.

```sh
ffmpeg -v error -y -i <video> -vf "scale=720:720:force_original_aspect_ratio=increase:force_divisible_by=2" -crf 26 \
  -c:a aac -movflags +faststart <folder outside>/animatic.mp4
```

You cannot attach files? Say that the link shows it. A path only when they ask for one.

## Polish rounds

At `script`, `beat` and `film` the user is never shown the first try. How to judge and redo: `fv-eye`. What the engine reads is
one file for each round, `critique/rounds/<animatic|beat|film>/<n>.json`, from 0. Copy an example and change it: animatic
[1](../../fv-eye/examples/rounds/animatic/1.json), motion test [1](../../fv-eye/examples/rounds/beat/1.json), film
[0](../../fv-eye/examples/rounds/film/0.json) and [1](../../fv-eye/examples/rounds/film/1.json).

- **`assemble` first, then round 0.** What was redone counts only from the first assembled video on, at
  `beat` from the first `assemble --beat`. For the film, round 0
  belongs to `critique`, and is not changed afterwards.
- **`scores`:** `argument`, `transitions`, `shapes`, `reading`; at `beat` and `film` also `animation`, `look`, `sound`.
- **`weakest`:** three moments, each with its scenes. At `beat` and `film` movement opens in a scene named
  here, or once the user has pressed "changes".
- **`redone`,** from round 1, one for each of the three before. The scene must have been drawn anew.
- **`by`:** `viewer`, or `maker` when you judged your own work.
- **How many.** `script` and `beat`: round 0 and one real round 1, whatever the scores. Tell the user in one line what is still
  weak. Only `film` goes on until its last round has a `stop`: `at the measure` (every part 8, or more where the film beside it
  has more) or `no gain` (two rounds raised no part above its best score so far; `cause` names the step to go back to: ask the
  user).

### The user asks for a change

| They | Do |
|---|---|
| write it while you still work, before the gate is open | their exact words go into `cause.why` of the next round, and the change is one of its `weakest`. "Show me now" is `"stop": "asked"`; before round 1 it opens no gate, so send the file |
| write it only in the chat, and the gate waits | nothing can be drawn or submitted now: ask them to press "changes" there. Then the next row |
| pressed "changes" | mend, draw, `submit`, open the gate: no new round. At `beat` and `film` their "changes" opens movement, lengths and words too: touch only what they asked for |
| ask after they approved the animatic or the film | change it, `submit` that step: refused, and so opened again. Draw, the wish round, `submit`, open the gate |
| ask after they approved the motion test | paint: change it now, at `build`. Movement: at `film`, as one of the `weakest` of a round. Say when they will see it |

**The wish round** is the next `<n>.json`: `"by": "maker"`, `scores` and `redone` `[]`, that one moment in `weakest`, `"stop":
"asked"`, their words in `cause.why`. It is enough at each place they approved before, also when
the wish goes through an earlier step. After a new storyboard or a new pick, the places it changes need a full round again.

## Going back a step

**Refused at its own gate,** a step is open already: mend, draw, submit with every `--option`, open the gate.

**To an earlier step** there is no command. Change what that step made, then submit it **without `--option`**. It is refused
(exit 4), and that opens it: now draw. Then submit with every `--option` and open the gate. (With the options at once, the user
would get the old pictures, and nothing can be drawn while a gate waits.) If the failed step's gate still waits, the user first
answers it with changes.

| Failed | Change first | Then |
|---|---|---|
| storyboard | another story, told and agreed in the chat; `concepts.md`, `concept.json` | draw, render, `submit concept --option …` |
| animatic, its story | why, in `concepts.md`; **the new story in `concept.json`**, which is what the later steps rest on | `submit concept`, draw, render, `submit concept --option …` |
| style frames | `looks/`, `styleframes/plan.json` | `render styleframes`, `submit styleframes --option …` |
| style frames, the moment itself | the scene in `beats/` | `submit script`, `render all`, `mix`, `assemble`, rounds, `submit script` |
| motion test, its look | `looks/`, `styleframes/plan.json` | `submit styleframes`, `render styleframes`, `submit styleframes --option …` |
| film | the row of the step where the cause lies | the same |

What follows is asked again only where its files changed. After a new pick of the look, `look` and `build` are both asked again:
write the new one down, and paint the other scenes with it.
A film made in an older order also has an approval of the research and one of the look, and no polish rounds; its look is changed
in `stylesheet.md`, then `submit look`.
