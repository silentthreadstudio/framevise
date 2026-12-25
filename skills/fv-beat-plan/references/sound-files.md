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

The words lead (`fv-sound`), so it comes before the times.

1. `voice/lines.json`: `{ "lines": ["A cache is a bet."], "spoken": { "$5": "five dollars" } }`. Each line word for word from
   `script.md`; `spoken` for odd names and every amount.
2. `{{profile.cli.name}} job run voice --json`, again while `pending`: the free local voice. It is not installed? The refusal says
   what to run and how large it is: ask the user first.
3. `heard` in the answer is each `line` and how it is `said`. Show them every line beside `script.md`, and let them listen before
   anything is timed to it.
4. Make `sources` in `film.json` the list that the job returned.
5. Give each scene its part: `"voice": {"slice": [from, to], "at": 0}`, take seconds, then where it starts in the scene. Cut
   between words, and make `dur` long enough. A cue may name a word: `{"mark": "voice:w3.start"}`.

**The user's own recording** is added with `{{profile.cli.name}} asset add <file> --id take --capability voice` and listed in
`film.json`: `"sources": [{"id": "voice", "kind": "voice", "take": "take", "words": "timeline/words.json", "aligner":
{"model": "<what timed the words>", "stepMs": 20}}]`. That file is `[{"id": "w0", "text": "Why", "start": 0.4, "end": 0.7}]`
in take seconds, or `[]` if nobody timed them; then no cue names a word.
