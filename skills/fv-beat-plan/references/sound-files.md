# Sound files of the animatic

What to choose and why is in `fv-sound`. Here is where it goes.

## Effects

- `{{profile.cli.name}} asset add --synth tick|knock|swish --json` makes an effect: a `manifest.jsonl` row with `id`
  `synth-<name>` and capability `sfx`. Your own sound, made as `fv-sound` shows, enters with
  `{{profile.cli.name}} asset add <file> --id <id> --capability sfx`. Never invent an asset id.
- An effect is one entry in a scene's `sfx`, its `asset` a `manifest.jsonl` row with capability `sfx`:
  `{"id": "shiver", "at": {"mark": "beat:winter.cue:shiver"}, "asset": "<that row's id>", "gainDb": -12, "kind": "action",
  "what": "something moves inside"}`. `kind` is `action` or `accent`. Cue each contact, so its sound lands on it.

## The voice

1. Write `voice/lines.json` and run `{{profile.cli.name}} job run voice --json`, again while `pending`. The fields, and what
   the answer holds, are in `fv-directing`, commands. Leave `--voice` out. It installs nothing: when the local voice is
   missing, the refusal says what to run and how large it is; ask the user first.
2. Show the user every line of `heard` beside `script.md`, and have them listen to the take before anything is timed to it.
3. Make `sources` in `film.json` the list that the job returned.
4. Give each scene its part: `"voice": {"slice": [from, to], "at": 0}`, take seconds, then where it starts in the scene. Cut
   between words, and make `dur` long enough. A cue may name a word: `{"mark": "voice:w3.start"}`.

**The user's own recording** is added with `{{profile.cli.name}} asset add <file> --id take --capability voice` and listed in
`film.json`: `"sources": [{"id": "voice", "kind": "voice", "take": "take", "words": "timeline/words.json", "aligner":
{"model": "<what timed the words>", "stepMs": 20}}]`. That file is `[{"id": "w0", "text": "Why", "start": 0.4, "end": 0.7}]`
in take seconds, or `[]` if nobody timed them; then no cue names a word.
