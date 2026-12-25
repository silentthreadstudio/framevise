# Commands

Each takes `--json` (one JSON object on stdout) and `--film <dir>`; without it the film is the nearest `film.json` at or
above this folder; `--help` after any of them lists the rarer flags. `render`, `mix`, `assemble` and `job run` answer within 45 seconds: while `status` is `pending`, run the
**same** command again; it starts no second job.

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
  `look` wants a `stylesheet.md` that begins with `The pick: <look>`, the look that the user chose.
  At `concept` offer every option of `concept.json`, word for word its `sentence`; at `styleframes` every look.
- A file changed while its gate waits makes the approval impossible: submit again, open the gate again.
- `{{profile.cli.name}} status --json`: the step, open gates, jobs, notes, what waits for the user.

## Draw

- `{{profile.cli.name}} cues build --json`: writes `times.js` and `cues.json` from each `beat.json`. After every change of a
  time, a length or the voice, before a render.
- `{{profile.cli.name}} render <scene|all|styleframes|sketches/<id>> [--format <id>] --json`. Frames go to
  `.fv/frames/<scene>/<format>.noindex/`; only what changed is drawn again. Touch no file of the scene meanwhile.
  - `sketches/<id>`: at `concept` only, and nothing else there. The page is 4 to 8 s by its `data-duration`, in the format's
    size, silent. It makes `sketch.mp4` and `strip.png`, one picture for each second.
  - `styleframes`: a still for each row of `styleframes/plan.json`,
    `{ "moments": [{ "id": "ink", "look": "ink", "beat": "tenant", "t": 2.5, "why": "…" }] }`: 2 or 3 looks, `id` is the
    `look`, one `beat` and one `t` for all, drawn from `looks/<look>/`, a whole copy of that scene's folder with its own
    paint. They land in `styleframes/<look>/<format>.png`.
  - Text under the format's floor fails, never under 40 px capitals at 1080 wide.
- `{{profile.cli.name}} mix [--beat <scene>] [--format <id>] --json`: the sound. Its `note` says what could not reach its
  loudness: tell the user.
- `{{profile.cli.name}} assemble [--beat <scene>] [--format <id>] --json`: picture and sound into one video. At `script`
  `film/animatic/<film>-<format>.mp4`, later `film/renders/…`; one scene `beats/<scene>/renders/…`. It refuses frames older
  than their files and a missing mix. Never edit or replace these videos: submit takes only framevise's own.
- `{{profile.cli.name}} check [kind|all] --json`: measures the videos, minutes for a whole film. Leave the film alone while it
  runs. `not judged` is not a pass: tell the user which.

### How long the whole film takes to draw

Under 20 minutes, and known **before** a look is offered. The time beside a style frame is a first hint only: most of it is the
renderer's start. So for each look, at `styleframes`:

1. Keep a copy of the hardest scene's `look/` in `turns/`. Copy `looks/<look>/look/` over it, and time `render <scene>` from the call
   to `done`. Open one frame: is it painted in that look? After the last look put the old `look/` back.
2. That time × length of the film ÷ length of the scene = the whole film, in one format. Say it beside the look.

Take the short scene if the hardest is long: 30 frames or more. The `look` step copies the picked look in again. At `beat` the
render's own `note` says it exactly. At 60 frames a second everything takes twice as long as at 30: a film of 30 s can pass
20 minutes.

## Sound and files

- `{{profile.cli.name}} asset add --synth tick|knock|swish [--id <id>] --json`: one of framevise's own effects, as
  `synth-<name>`.
- `{{profile.cli.name}} asset add <file> --id <id> --capability <c> [--licence <id>] [--licence-url <url>] [--source <url>]
  [--author <name>] --json`: copies a file into the film and writes its row in `manifest.jsonl`, which is never edited: give all
  you know. `<c>`: `image`, `image-edit`, `video`, `model3d`, `music`, `voice`, `sfx`, `capture`, `render` or `font`. A page
  draws only files in its own folder: copy pictures and fonts there.
- `{{profile.cli.name}} job run voice [--speed <n>] [--id <take>] --json`: speaks `voice/lines.json`,
  `{ "lines": ["A cache is a bet."], "spoken": { "$5": "five dollars" } }`, each line word for word from `script.md`, `spoken`
  for odd names and every amount. The free local voice; `--voice <name>` only when the user named another. `done` returns
  `heard`, each `line` and how it is `said`: show the user every line, and let them listen before anything is timed to it. Then
  put the returned `sources` into `film.json`, and give each scene `"voice": { "slice": [from, to], "at": 0 }`. If the voice is
  not installed, the refusal says what to run and its size: ask the user first.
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

Outside the film folder, so that nothing of the film changes; under about 20 MB:

```sh
ffmpeg -v error -y -i <video> -vf "scale=720:720:force_original_aspect_ratio=increase:force_divisible_by=2" -crf 26 \
  -c:a aac -movflags +faststart <folder outside>/animatic.mp4
```

If you cannot attach files, give the full path, alone on its line. Say that the copy is smaller than the film.

## Polish rounds

At `script`, `beat` and `film` the user is never shown the first try. How to judge and redo: `fv-eye`. What the engine reads is
one file for each round, `critique/rounds/<animatic|beat|film>/<n>.json`, from 0. A missing or unfinished one is refused, with
its whole form in the message.

- **`assemble` first, then round 0.** What was redone counts only from the first assembled video on. For the film, round 0
  belongs to `critique`, and is not changed afterwards.
- **`scores`:** `argument`, `transitions`, `shapes`, `reading`; at `beat` and `film` also `animation`, `look`, `sound`. Each with
  its second and its reason.
- **`weakest`:** three moments, each with its scenes. At `beat` and `film` movement opens only in a scene named here.
- **`redone`,** from round 1, one for each of the three before: `{ "id", "change": "<what>", "kept": "new", "why" }`, or `"old"` when
  the first one was better. The scene must have been drawn anew.
- **`by`:** `viewer`, or `maker` when you judged your own work.
- **How many.** `script` and `beat`: round 0 and one real round 1, whatever the scores. Tell the user in one line what is still
  weak: the next step's round 0 looks there too. Only `film` goes on until its last round has a `stop`: `at the measure` (every part 8, or
  the score of the film beside it) or `no gain` (two rounds raised no part above its best score so far; `cause` names the step to
  go back to: ask the user).
- **The user speaks up meanwhile:** their exact words go into `cause.why` of that round. A change they ask for is one of its
  weakest moments. "Show me now" is `"stop": "asked"`; before round 1 it opens no gate, so send the file.
- **They want a change after they approved:** the next round is only their wish: `scores` and `redone` `[]`, that one moment in
  `weakest`, `"stop": "asked"`, their words in `cause.why`. Then change it, make it anew, submit, open the gate.
- **"Changes" at a gate** needs no new round at that gate. Once an earlier step is submitted again, the steps after it need their
  rounds again.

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
