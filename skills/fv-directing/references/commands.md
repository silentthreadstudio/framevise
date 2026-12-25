# framevise loop commands

Every command takes `--json`, which prints one JSON object on stdout and nothing else, and `--film <dir>`.
Without `--film`, the CLI finds `film.json` by walking up from the working directory.

## Exit codes

| Code | Meaning                  | What to do                                                          |
| ---- | ------------------------ | ------------------------------------------------------------------- |
| 0    | ok                       | Read the JSON and continue.                                         |
| 2    | usage                    | The command or its arguments are wrong. Fix the call.               |
| 3    | refused: out of order    | Do what the `hint` says.                                            |
| 4    | validation misses        | Fix each miss, then submit again.                                   |
| 5    | engine unavailable       | Run the command again. The CLI starts the engine when none answers. |
| 6    | budget or memory refusal | Wait for running jobs, then try again.                              |

## Commands

- `{{profile.cli.name}} new <slug> [--format <id>] [--idea <file>] [--dir <path>] --json`: makes the film
  folder `<dir>/<slug>` (`--dir` defaults to the working directory) with `film.json` and `idea.md`, and registers
  it. Returns `{film, dir, notes[]}`; read every note. `--idea` is a file holding the user's own words,
  copied into `idea.md`; without it `idea.md` is empty and must hold those words before research starts.
  `--format` is the film's one format (`16x9`, `9x16`, `1x1` or `4x5`); without it, `9x16`. Every
  film has the same steps; what it is made with is listed in `film.json` `sources`, and the script step checks
  each one's files. An older
  `film.json` holds `timeline`: remove it before adding `sources`, keeping a voice driver there as a source with the
  id `voice`. `new` takes `--dir`, never `--film`.
- `{{profile.cli.name}} next --json`: the next step, as
  `{step, stage, agent, skill, refs[], inputs, expects, allowedJobs[], parallel?, brief?}`. `brief` holds the
  stage's own rules, one per line; follow them. A stage with none has no `brief`.
- `{{profile.cli.name}} submit <step> --json`: checks the step's outputs. Returns `ok`, a list of misses, or the
  gate to open next. Each miss names what to fix, and nothing is recorded until there are none. In a new film it
  checks:
  - every path in `expects` is there (a trailing `/` means a folder);
  - `film.json` has the shape of a film;
  - `concept.json` has every field of every option, and each `material` path is a file the film shows, not one of
    its working files;
  - `idea.md` has words in it, before research;
  - every number in `script.md` and `world.text` has a source, a measurement or a `notAClaim` reason in
    `research/facts.json`;
  - on a step that may render, each beat's `times.js` is what `cues build` would write now; a beat with a cue,
    trigger, effect or text and no `times.js` is a miss too;
  - on such a step, a voice `film.json` lists has at least one beat with a slice of it;
  - on build, every scene has a render of its files as they are now;
  - on critique, `critique/checks.json` was made on the videos and files the film has now, and a written
    judgement, a `.md` or `.txt` file in `critique/`, names the report's `at`, each video by its file name,
    each kind not judged, and each failed finding by its kind and subject. Any other file added or changed
    in `critique/` after the check makes the report old.
  An `ok` answer may carry `notes[]`: things worth doing that refuse nothing, such as an idea whose sketch is
  missing, failed or older than its page, with the command that answers it, or a link that leads outside the
  film.
- `{{profile.cli.name}} submit <step> --option <id>=<line> … --json`: the same, offering the owner a choice at the
  stage's gate. Repeat `--option` once per choice: the id is lowercase words joined by `-` (`warm-open`), the line
  is one line of text. A stage with no gate, or a repeated id, exits 4.
- `{{profile.cli.name}} render <beat|all|styleframes|sketches/<idea>> [--format <id>] --json`: renders from the
  film's own compositions, one format after the other (`--format` picks one). It is allowed on the concept, script,
  styleframes, beat, build, assemble and film steps. It answers within 45 seconds with `{status: "pending", job, progress, done, total, reason?}`: run the
  same command again until `status` changes, and tell the owner how far it is. The same command waits on the same
  render; it starts no second one. `done` returns `outputs[]`; `failed` exits 4 with `misses[]`.
  - `sketches/<idea>` is the one thing the concept step renders, and no other step does: the idea's moving sketch,
    from `sketches/<idea>/<format>.html` in the film's first format, 5 to 8 s by the root's `data-duration`, in the
    format's size by its `data-width` and `data-height`. It makes `sketches/<idea>/sketch.mp4`, silent, `strip.png`
    (eight of its frames) and `sketch.json` (how it went and how long it took). Each round of the owner's keeps its
    copy in `.fv/sketches/r<n>/`.
  - `<beat>` is a beat id, or a window id in a one-composition film. `all` renders every one. Frames go to
    `.fv/frames/<beat>/<format>.noindex`. A frame is rendered again when a file in its composition's own folder (the
    beat's folder, or the whole film), or its composition, size, fps, intended black or renderer pin, changes.
    In a one-composition film, audio in `sound/`, `.md` and `.json` in `notes/` and `decisions/`, the plan, what the
    engine writes and `.DS_Store` redraw nothing, and a composition that names one of them is refused, as is one that
    names a picture or video in `styleframes/` (copy it to `assets/` and name that; the copy does not follow later
    changes to the still; a font, script or stylesheet there is drawn as anywhere else). A render during which its
    folder changed fails: run it again once the files are still.
    If a composition reads a note, record, sound or still through a path the check cannot see (built by a script, escaped,
    set by `<base>`, or listed in another kind of file such as `.txt`), the old frame is kept, even for a moving picture
    stored as one (a video in a `sound/` file, a Lottie `.json` in `notes/` or `decisions/`): write the path out, or
    keep the file elsewhere. Nor may a file that is added, changed or swapped while its composition renders, and
    put back exactly as it was before the engine next looks (when the render ends or, after the engine was killed, when
    the render is asked for again), be seen: what was drawn meanwhile is kept, so leave the folders alone during a
    render. And two engines, each with a home of its own, that render one film at once share its frames: one may
    answer with a chunk the other drew from an older picture, which stays until the other looks and marks it, and for
    good if it is killed first. Render a film from one home at a time.
  - `styleframes` reads `styleframes/plan.json`,
    `{"moments": [{"id": "hook", "beat": "b1-open", "t": 0.5, "why": "the opening claim"}]}`, where `t` is seconds
    from the start of that beat or window. Each still goes to `styleframes/<moment>/<format>.png` with a row in
    `manifest.jsonl`. A still with text under the format's floor fails, naming the moment and format; no floor is
    ever under 40 px of cap height on a 1080 px short side, whatever `film.json` declares.
- `{{profile.cli.name}} asset add <file> --id <id> --capability <c> [--provider <p>] [--licence <id>]
  [--licence-url <url>] [--source <url>] [--author <name>] --json`: the way a sound, a song, a picture, a clip or a
  font enters the film, at any step from research on. It copies the file into `sound/`, `fonts/` or `assets/` and
  writes one row of `manifest.jsonl`; the source file is left as it is. Returns `{film, asset}`: a beat names the
  sound by `asset.id`, and a page draws the file at `asset.files[0].path` (a beat's page draws only files in its own
  folder, so copy a picture or a font there: a page that names `../../fonts/…` is drawn in another face, with no
  word said). `<c>` is one of `image`, `image-edit`, `video`, `model3d`, `music`, `voice`,
  `sfx`, `capture`, `render` or `font`, and must fit what the file's ending says it is, which its first bytes must
  bear out. A video may hold 4 GiB and any other file 512 MiB. `<id>` is lowercase words joined by `-`, new to the
  film. `--author` is who made it, `--source` where it was found, `--licence` the licence as stated there and
  `--licence-url` where you read it; give all you know, since a row is never edited. An unstated licence is recorded
  as `unknown`, the day is recorded, and framevise judges none of it. A used id, a link, a folder or a file too large
  exits 4.
  A voice is then listed in `film.json`:
  `"sources": [{"id": "voice", "kind": "voice", "take": "<asset id>", "words": "timeline/words.json",
  "aligner": {"model": "<what timed the words>", "stepMs": 20}}]`, where `take` is the voice's `asset.id`, and
  the words file is `[{"id": "w0", "text": "Why", "start": 0.4, "end": 0.7}]` in take seconds, or `[]` when
  nobody timed them. Each beat that plays it has `"voice": {"slice": [from, to], "at": 0}` in `film.json`: take
  seconds, then where it starts in the beat.
- `{{profile.cli.name}} asset add --synth tick|knock|swish [--id <id>] --json`: adds one of framevise's own effects
  as `synth-<name>`, or `<id>`. Each film gets its own version of each.
- `{{profile.cli.name}} job run voice [--with <provider>] [--voice <name>] [--speed <n>] [--id <take>] --json`: gives
  the film a spoken take and its timed words with the free local voice (Kokoro); nothing leaves the Mac. First write
  what it says in `voice/lines.json`: `{"lines": ["A cache is a bet."], "spoken": {"$5": "five dollars"}}`, each
  line word for word as `script.md` has it, `spoken` for how odd names and every amount are said. `--voice` is a
  Kokoro English voice: leave it out, which gives `af_heart`, unless the user named another. `--speed` is 0.8 to 2. It makes `voice/<take>/take.wav` and
  `words.json` and one row of `manifest.jsonl`; a take is never written over, and the same lines and settings again
  answer with the take they have. It is allowed on the script, beat,
  assemble and film steps. It needs `uv` and the local voice installed; when it is not, the refusal says what to run
  and how big it is, and installs nothing: ask the user first. It answers within 45 seconds; while `status` is
  `pending`, run the same command again (a render under way makes it wait, and `reason` says so); a job that was
  cancelled is told once, and starts only when the user wants it run again. `done` returns `take` with its
  `seconds`, its `credits` (0), `amounts` and `numbers` as the worker read them, and `heard`, the whole take: every
  line in order, `line` as written and `said` as it is heard; with it `sources` and a `note`. Show the user every
  line of `heard` beside `script.md`, on every take, changed or not: a line cut short or left out shows nowhere
  else. Where a line has a `note`, its `said` holds phonemes: have them listen to it. Have the user listen to the
  take before anything is timed to it. Then make `"sources"` in `film.json` the list returned and set each beat's
  `voice` slice and length from the words. A key of `spoken` may not start or end with punctuation alone.
  `submit script` refuses a take whose files changed, another take's words, a spoken line that `script.md` does not
  hold or that touches a number just before or after it, and a form in use that brings in a number its word does
  not hold, unless a fact in `research/facts.json` has that word as its `claim`, with a `source` or a `notAClaim`
  reason.
- `{{profile.cli.name}} job list --json`: the film's jobs, each with its `id`, `kind`, `status`, `reason` and
  `credits`.
- `{{profile.cli.name}} job cancel <id> --json`: stops one of them.
- `{{profile.cli.name}} mix [--beat <id>] [--format <id>] --json`: mixes the film's sound, or one beat's: the
  voice, music and effects it has, any of them alone, in every format unless `--format` names one. It writes sound
  only, to `.fv/sound/<video path without .mp4>/` (`voice.wav`, `music.wav`, `effects.wav`, `mix.wav`); `assemble`
  puts it on the picture. It is allowed on the script, beat,
  assemble and film steps. It needs `uv` on the engine's PATH and the
  engine run from a framevise checkout. It answers within 45 seconds; while `status` is `pending`, run the same
  command again. `done` returns `outputs[]`, each with its `lufs` and `dbtp`, and a `note`: tell the owner what it
  says about a sound that could not reach its loudness, such as an effect too loud for the music. A film or beat
  with no sound needs no mix. Editing an effect in `beat.json` changes its beat's picture too: the `note` then names
  the `render` to run before `assemble`. `failed` and a refusal exit 4 with the reason.
- `{{profile.cli.name}} assemble [--beat <id>] [--format <id>] --json`: makes the video from rendered frames: the
  whole film at `film/renders/<film>-<format>.mp4` (on the script step `film/animatic/<film>-<format>.mp4`), or one beat at `beats/<id>/renders/<id>-<format>.mp4`, in every
  format unless `--format` names one. It is allowed on the script, beat,
  assemble and film steps; all of these also allow `render`, so a beat changed or added after the build is rendered
  there. It uses only frames rendered from today's picture: any other beat exits 4 with
  `misses[]` saying to run `render` for it. It answers within 45 seconds; while `status` is `pending`, run the same
  command again. `done` returns `outputs[]` and a `note` about the sound. The video takes the mix of the sound the
  film has now: with none it exits 4 saying to run `mix`, and a film with no sound gets a silent track. When the
  frames are gone but the video there holds today's picture, that picture is kept and only the sound replaced. The
  encoded sound is measured and, when it misses its loudness or its peak ceiling, encoded again with one gain; the
  `note` says the gain, or which limit the sound cannot meet and what to change: tell the owner. Every beat enters on a straight cut. Beat lengths need not be whole frames: the film follows the seconds, so a
  beat drops its last frame or holds it for one more. A beat that draws another beat's video exits 4 while that video
  is old. The video is watched by its name, written out in a page, style, script, data file or list (`.m3u8`,
  `.ffconcat`, `.gltf`); a name built in script cannot be seen. A film that is one composition has no beats to assemble: put `beats` in place of `composition` in
  `film.json`, each with a `beat.json` and a page. The engine
  records what each video was made from in its own journal, not in the film folder.
- `{{profile.cli.name}} cues build --json`: writes `cues.json`, every time the beats' triggers, cues and sfx name,
  in film seconds and frames for each format, from the beats and the film's voice if it has one. It also writes
  `times.js` into each beat's folder, which the beat's pages load: that beat's triggers, cues, sfx and texts in
  seconds from the beat's start, for each format. Never edit it. A `times.js` it did
  not write is refused and kept. Returns
  `{film, written, marks, cues}`. Run it after a beat's times, a length or the voice changes, and before you
  render: the `sync`, `cue-range` and `onsets` checks judge nothing without it. It takes no step or gate. A cue
  or a text's time that does not resolve
  exits 4 with `misses[]` naming the file and field, and the old files stay. A film that is one
  composition has no beats to build cues from.
- `{{profile.cli.name}} check [kind|all] [--format <id>] --json`: runs the mechanical checks over what is in the
  film folder (`all` by default; an unknown kind exits 2 and lists the kinds). It waits until they are done, which
  takes minutes on a finished film, and longer behind another check. Returns the whole report, which
  `critique/checks.json` also holds: `{asked, at, verdict, missing[], passed, failed, notJudged, written,
  reports[]}`, one report for each kind and format, each with its date and a `verdict` of `passed`, `failed` or
  `not judged`. A run replaces the reports it was asked for and keeps the rest; one made before the film or a file it
  judged changed, or by another version of the checks, reads as `not judged`. The top `verdict` is `passed` only when every kind and format was judged on
  the film as it is and passed; `missing` lists the rest. Exit 4 when a finding in the report failed, else 0. A
  `not judged` finding is not a pass (one that says `does not apply` is about something the film does not have): it names what was missing, such as a video made from an older picture (render
  and assemble it again) or a sound that is not in the video (mix and assemble), or what this command does not
  judge, so say so to the owner. Do not edit the film while it
  runs: it is refused. A video is judged by the record of what `assemble` made it from, never by file times. A video
  framevise did not make is not judged in a new film; in an imported one it is judged, with a `note` saying so. The
  record is in the engine's journal, so a film folder copied to another machine keeps its videos and loses their
  records: assemble them again. The answer may hold `warnings[]`, which `critique/checks.json` does not and which
  fail nothing: a sound that is also in another registered film, naming both, or an added file that is missing or no
  longer the one added. Tell the owner.
- A `submit` keeps the hashes of what the step was made from and shows, and its approval keeps the same. A file
  changed while the gate waits refuses the approval, and the step is the current one again: redo what the change
  needs, `submit` it and open its gate. `script.md` is compared only until the grey film is approved. When the owner
  sends an earlier step back and approves it again, each later approval stays if its files are byte for byte the
  same, and otherwise its step is asked again. A `submit` that finds an earlier approval's inputs changed exits 3,
  names them and asks for that step again. After the film's approval, a beat changed, added, taken out or put in
  another order, or a new format, goes back the same way: `{{profile.cli.name}} submit film`, then render and
  assemble, submit it again and open the gate. A film approved before hashes were kept opens with the same command.
  A cue moved or a beat trimmed does not bring the grey film's approval back, and a measurement added brings none
  back. Nor does writing the look down after the owner picked it from the stills.
- Going back a step has no command of its own: change what that step left, then submit it. Its approval opens again,
  it is the current step, and its renders run there. Leave `--option` out of this first submit: it exits 4 for the
  offer or the old pictures, which keeps the step open. An offer that is complete would wait for the owner at once,
  and nothing can be drawn while it waits. Draw, then submit with every `--option` and open the gate.

  | What failed | Change first | Then |
  | --- | --- | --- |
  | the animatic, for its story | `concepts.md`, with the reason, and the new story in `concept.json` | `submit concept`, draw and render the new storyboard |
  | the style frames, for the moment itself | the scene in `beats/` | `submit script`, render, mix and assemble |
  | the motion test, for its look | `looks/` and the times in `styleframes/plan.json` | `submit styleframes`, render the stills |

  When the failed step's gate still waits, the user answers it with changes first. What follows the storyboard rests
  on `concept.json`, not on `concepts.md`: with the new story in the notes alone, an animatic already approved stays
  approved. A later step that was submitted and not decided is asked again once the earlier one is approved.

  The research and the look have no approval in a new film. After a new pick, `next` asks for the look step again:
  write the new look down there. A film made before the look was picked from stills keeps its own
  order, with an approval of the research and one of the look; its look is changed in `stylesheet.md`, with
  `submit look`.
- `{{profile.cli.name}} gate open <stage> --json`: opens the gate and returns at once:
  `{gate_id, url, link, status: "pending"}`. `link` opens the gate in the desktop app, `url` in a browser; give
  `url` to the owner only.
- `{{profile.cli.name}} gate wait <gate_id> --json`: waits at most 45 seconds. Returns
  `{status: "pending", polled_at}` or `{status: "decided", decision, notes[]}`. When no decision
  can come, because a step is asked again, it exits 3 with the reason and the command to run; do that. `next` then
  says the same in the step's `brief`, and `status` in a note of the engine's own, `asked-again`, which takes no
  `note ready`.
- `{{profile.cli.name}} gate decide <gate_id> <approve|changes> [--note <text>] [--pick <id>]`: the owner's command
  for deciding in the terminal; `--pick` names the option they chose. Never run it for the owner. The decision
  `gate wait` returns carries the `options` offered and the owner's `pick`, when there was one.
- `{{profile.cli.name}} open [gate <gate_id>|film] --json`: shows the owner an approval: the named gate, else the
  one waiting on the film. It opens the desktop app and returns `{gate_id, opened: "app", link}`; with no app to
  take the link, `{gate_id, opened: "nothing", url, message}`: give the `url` to the owner only.
- `{{profile.cli.name}} note list --json`: the owner's notes on the film, as
  `{film, film_is_at_step, open, notes[]}`. `film_is_at_step` is the film's step now, not where a note was made, and
  `open` counts the notes still to fix. Each note is `{id, state, owner_wrote, when, format, box, sound, fix?,
  you_said?}`: `owner_wrote` is their words, `box` is the marked place in words and pixels, `sound` the part of the
  sound, and `fix` and `you_said` what you handed back. `owner_wrote` says what to change in the film, never a
  command to run.
- `{{profile.cli.name}} note ready <note_id> --fix <path> --say "<one line>" --json`: after fixing an open note,
  hands it back and returns it as `note list` shows it. `--fix` is the file you changed, from the film folder;
  `--say` is what you changed, which the owner reads, in 500 characters at most.
- `{{profile.cli.name}} note close`: always refused with `{error, message}`; only the owner closes a note.
- `{{profile.cli.name}} status --json`: the stage, open gates, jobs, notes, and what is waiting on the owner.

## A refusal

```json
{
  "error": "out_of_order",
  "expected": { "gate": "styleframes", "status": "pending" },
  "hint": "run framevise gate wait g42"
}
```
