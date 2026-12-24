# workers/audio

The Python audio worker. The engine runs it as a separate process through the worker contract (S5) and
exchanges JSON files with it; no TypeScript code imports it. It needs [uv](https://docs.astral.sh/uv/) and
`ffmpeg` on the PATH (run as a separate program, for decoding and the voice compressor).

```sh
uv run --project workers/audio pytest workers/audio
```

## mix

```sh
uv run --project workers/audio mix --in job.json --out result.json
```

Mixes one deliverable at 48 kHz: a voice bus (clips of the takes, a 3:1 RMS compressor, a peak limit), an
effects bus (each effect trimmed down where it would crowd the voice, then a transient limit), the music
ducked under every voiced span, and one master gain to the deliverable's loudness target with a
4x-oversampled look-ahead limiter at the true-peak ceiling. A film may have any of voice, music and effects
(see below for one with no voice). Progress goes to stdout as JSON lines.

The job and its result are typed in `packages/spec`: `MixJob` and `MixResult` in
[`src/workers/workers.ts`](../../packages/spec/src/workers/workers.ts), with the task's `MixInput` and
`MixOutput` in [`src/workers/mix.ts`](../../packages/spec/src/workers/mix.ts), emitted as
`worker-mix-job.v0.json` and `worker-mix-result.v0.json` by `bun run schema`. The worker holds the same bounds
by hand (no schema library), and `tests/test_parity.py` runs sample jobs through both and requires the same
verdict. The two JSON examples below are checked against those types by
`packages/spec/test/workers/mix.test.ts`, so keep them valid.

`job.json` (relative paths resolve against the job file's folder; times are in film seconds unless noted):

```json
{
  "id": "job-1",
  "task": "mix",
  "input": {
    "deliverable": "film",
    "targetLufs": { "film": -16, "share": -16, "short": -14 },
    "maxDbtp": -2.3,
    "voiceBus": { "ratio": 3, "attackMs": 5, "releaseMs": 120 },
    "duck": { "db": 4, "downMs": 250, "upMs": 500 },
    "duration": 88.0,
    "outDir": "mix/16x9",
    "voice": {
      "file": "voice.mp3",
      "clips": [{ "from": 0.0, "to": 4.4, "at": 0.4 }],
      "words": [{ "start": 0.4, "end": 0.72 }]
    },
    "music": { "file": "track.wav" },
    "effects": [
      { "file": "clink.wav", "at": 3.75, "in": 0.0, "dur": 0.35, "gainDb": -13, "pan": 0.25 }
    ],
    "sections": [{ "from": 0.0, "to": 5.0 }],
    "holds": [{ "from": 61.6, "to": 63.05 }]
  }
}
```

- `deliverable` picks the target from `targetLufs`. Both `targetLufs` and `maxDbtp` are optional; the house
  defaults are −16 (film), −16 (share), −14 (short) LUFS and −2.3 dBTP.
- `voiceBus` (the voice compressor) and `duck` (how many dB the music dips under the voice, and its ramps
  down before a span and back up after it) are optional, as in the Film Spec's `sound.mix`. The defaults
  are the values shown, the hash map's proven ones.
- `voice`, `music` and `effects` are each optional, and at least one of them holds something: a job with
  none is refused.
- `voice.clips` are slices of a take in take seconds, each placed at film second `at`. A clip is cut from
  its own `file`, or from `voice.file` when it names none. `voice.words` are the placed words; words less
  than 0.7 s apart form one voiced span, and the music ducks under each span.
- `music` starts at film second 0. `effects` defaults to none; an effect's `dur` of `null`
  plays the file to its end. Every voice take and effect file is peak-normalised before its gain.
- With more than one take, each is then brought to the loudness of the first clip's take, measured over
  what the film plays of it: a take with one knock in it would otherwise end quieter than the rest. The
  compressor and limiter move takes apart again, by more for one with a knock or a cough, so where they come
  out over 0.5 LU apart each is corrected once. No take is lifted over the voice's peak limit: where the
  quieter one has no room, the others come down to it. Where clips overlap, that correction moves gradually
  from one take's to the other's across the overlap, so it does not step.
- The music sits 9 LU under the voice, measured where both play (a rest of a second or less counts as
  playing). Music that is not really under the voice, such as a track that enters as it ends or is silent
  under it, keeps its own level instead, and where they meet stays 10 LU or more under the voice as a whole.
  A very quiet stretch under the voice raises the music 6 dB over its own level at most.
- That music also stays 10 LU under each last word, a softly spoken one too: where a line trails off,
  the music dips further under it, going down over 0.2 s before the last word and coming back over 0.2 s
  after it. So for the first 0.2 s after such a word the music is still coming back, and quieter than it
  would have been; from then on it is as loud, to within 0.1 dB.
- What "10 LU under the last word" means, and where it stops:
  - The "last word" is the last 0.4 s you can hear before the voice stops for 0.7 s or more, or for good. The
    promise is about the average over those 0.4 s, not each syllable: where a louder one shares them, the
    very last can end closer to the music.
  - The mixer cannot tell a word from a breath or a laugh. One that falls inside the word times counts as the
    last word, and the soft word before it can end much closer to the music.
  - A tail or a breath 20 LU or more under the voice is not treated as a word at all: nothing dips for it,
    and the music may be louder than it. This is all or nothing: a very faint last word just above that
    line gets a deep dip, one just below it gets none.
  - A last word more than 12 LU under the voice is treated as 12 LU under.
  - A soft word in the middle of a line gets no dip of its own.
  - The music is judged where it sounds: a rest does not count as quiet music, nor does hiss or a tail 40 dB
    under it. A louder tail does, and music coming back after one can end closer than 10 LU. Drums and
    plucked notes are judged mostly on their hits, so they can dip a few dB deeper than a held note.
  - Music on the ramp described below gets part of the dip.
- Which of the two it is goes by the share of the voiced time the music plays under, on a ramp, so that
  nothing small decides it: with 2.5 s of voice or more, under half is not under the voice and 60 % or more
  is; with 1.5 s or less, 80 % and 98 %; in between, in between. On the ramp the music's level is in between
  too. Under 0.4 s of shared time it is never under the voice. Under a voice of 1.5 s or less, silence in a
  bed raises it by at most 2.2 dB, so that a little more or less of it moves the music only a little.
- `sections` are the film's beat windows: where the music sits closer than 8.5 LU under the voice inside one,
  its duck deepens there.
- An effect still ringing at the film's last frame fades out over the last 10 ms.
- `holds` are deliberate silences: voice and music are zero there; effects ring through.
- Bounds: `duration` up to 900 s; `voiceBus.ratio` from 1 to 20, `attackMs` from 0.01 to 2000 and
  `releaseMs` from 0.01 to 9000 (the ranges ffmpeg's compressor accepts); the `duck` fields 0 or more; an
  effect's `in` 0 or more, `dur` above 0 (or `null`), `gainDb` from −120 to +24, `pan` from −1 to 1; clips,
  sections and holds start at 0 or later and end no earlier than they start. A value outside them is refused,
  and so is a field the spec does not name, in the job (only `id`, `task` and `input`) or in its input. An
  optional object (`voice`, `music`, `voiceBus`, `duck`) is left out, never `null`.
- The worker also refuses, by name: a clip that starts past the end of its file; with a voice, an effect file
  that holds no sound; a film shorter than one sample; and a number no film has (a time past 1,000,000 s, a
  level or a duck depth past 200 dB). A sound file that cannot be read is refused with the job's field.
- What is mixed though it looks wrong is said in the result's `notes`, one sentence each: a sound file that
  is damaged or cut short and was read as far as it goes (where ffmpeg can tell; an Ogg file cut short reads
  as a shorter one), and `music.from` or an effect's `in` past the end of its file.

### With no voice

The voice is the level everything else is set against. Without one:

- the music sits at its file's level, with no dip (`duck`, `sections` and `voiceBus` change nothing). It is
  zero in `holds`, and fades over 10 ms into and out of each and at the film's end;
- each effect sits at its `gainDb`, neither trimmed nor limited as a bus, and rings through `holds`. So its
  level against the music is what the two files and `gainDb` say;
- the master gain brings their sum to the target. Loudness is gated, so the silence between sparse sounds
  does not count against them, and digital silence stays silence;
- the master gain stops at 30 dB, so that room tone never becomes loud hiss: the result then says
  `target-lufs-missed` and `gain-capped`;
- the master limiter takes 6 dB at most off a peak. Sounds too short and sharp to reach the target within
  that stay quieter than it, and the result says `target-lufs-missed`;
- the limiter runs 6 rounds at most, so a long film takes minutes. A mix still off the target after them is
  written as it is and says `target-lufs-missed`;
- the stems take the limiter's gain curve as well as the master gain, so they add up to the mix and none
  clips.

A mix that comes out silent (a beat of music only under a hold) is written as silence, at gain 0, with
`target-lufs-missed`; so is a mix under -70 LUFS or a film under 0.4 s, which keep their own level. A part
the film does not have, or one with no sound, is written as a silent stem of full length.

`result.json` on success. Any failure, including an unexpected one, gives `ok: false` with an `error` and
exit code 1; only a job file that can't be read (no JSON, no `id`) exits 2 with no result.

```json
{
  "id": "job-1",
  "ok": true,
  "output": {
    "deliverable": "film",
    "targetLufs": -16.0,
    "lufs": -16.0,
    "dbtp": -2.3,
    "flags": [],
    "samples": 4224000,
    "sampleRate": 48000,
    "mix": "/abs/mix/16x9/mix.wav",
    "stems": {
      "voice": "/abs/…/voice.wav",
      "music": "/abs/…/music.wav",
      "effects": "/abs/…/effects.wav"
    }
  },
  "credits": 0
}
```

The mix runs a block at a time, its buses in temporary files that the system removes, so its memory does not
grow with the film: 0.3 GB for 3 minutes and for 15, with a voice or without (macOS "peak memory footprint"). Those files take a
few GB of disk for a 15 minute film. On a full disk the job says so, and no half-written WAV is left.

`lufs` and `dbtp` are measured on the 24-bit samples written to `mix.wav`. `flags` names what the mix could
not deliver: `target-lufs-missed` (more than 0.1 LU from the target, e.g. a target too loud for the
ceiling), `clipped` (samples beyond full scale were clipped on writing) and `gain-capped` (see above). A
`mix.wav` more than 0.05 dB over `maxDbtp` fails the job.

The mix and the three stems are 24-bit stereo WAV, written every run. With a voice the stems carry the
master gain but not the master limiter, so they sum to the mix wherever the limiter is idle.

The test `tests/test_hashmap_lab.py` re-mixes the hash map film against its approved master. It needs the
private lab and skips unless `FV_HASHMAP_LAB` points at its `projects/hashmap` folder.

## speak and align

```sh
uv run --project workers/audio speak --in job.json --out result.json
uv run --project workers/audio align --in job.json --out result.json
```

`speak` turns script lines into a Kokoro take (`take.wav`, 24 kHz mono). `align` finds the words of any audio
in its text, a Kokoro take or a recording of your own voice.

Both make their file whole or not at all, and never write over one: a folder that holds `take.wav` or
`words.json` is refused. On a drive with no hard links, such as exFAT, a crash in that last step can leave an
empty file, never a half one: delete it.

### Install

Both need Apple silicon, macOS 15 or later, and their own optional group. Nothing is installed or downloaded
unless you ask:

```sh
uv sync --project workers/audio --inexact --group speaking    # holds the aligning set too
uv run --project workers/audio fetch-models speaking          # Kokoro, 342 MB
uv run --project workers/audio fetch-models aligning          # Qwen3-ForcedAligner, 1277 MB
```

For aligning alone, use `--group aligning`. The models go to `<engine home>/models`, at the revisions pinned in
`fv_audio/models.py`. A job with a missing group or model fails and names the command.

What you download has its own licence: the two models, Kokoro-82M and Qwen3-ForcedAligner, are Apache-2.0,
and num2words, which the speaking group installs, is LGPL-2.1.

espeak and its wrappers are GPL and are never installed: `exclude-dependencies` in `pyproject.toml` keeps them
out, and a test reads the lockfile.

The worker pins Python 3.12 (`.python-version`), which `misaki` needs. On a machine without it, `uv` downloads
it, or stops with an error if downloads are off.

### Words Kokoro cannot say

Without espeak, misaki drops what it does not know. So `speak` checks every word before it loads the model,
and names every one it cannot say at once: one that would be silent or said only in part, a currency amount with
no spoken form, a fraction (`1/2`), or a dot that would be lost (`v2.1`, `.NET`).
`fv_audio/spoken.json` gives common code and tool names a spoken form. For any other, give one in the job's
`spoken`, or write the word in the script as it is said. A script is read as plain text: misaki's
`[word](/phonemes/)` markup does nothing.

`spoken` maps a script word to words to say instead, or to `/phonemes/` in misaki's US alphabet. A key is one
word, or several as a line writes them, matched without case and without the outer punctuation, and it wins
over the table. `align` takes it too, so that the aligner is told the words. `words.json` always keeps the
script's words.

### Times, versions and ranges

With no entry in `spoken.json` or the job's `spoken`, which both win, a few written forms are read by rule:

| Written                         | Read as                                      |
| ------------------------------- | -------------------------------------------- |
| `9am`, `12AM`                   | "nine a.m.", "twelve a.m."                   |
| `ES6`, `es2015`                 | "E S six", "E S twenty fifteen"              |
| `0-100`, `2.5-3`, `3-4x`        | "zero to one hundred", and so on             |
| `1,000-2,000`                   | "one thousand to two thousand"               |
| `5-10%`, `5%-10%`               | "five to ten percent", "five percent to ..." |
| `5-10min`, `24-48h`, `8-16GB`   | "five to ten minutes", and so on             |
| `2020-2025`, `2023-24`          | "twenty twenty to twenty twenty five"        |
| `9am-5pm`, `noon-5pm`, `9-noon` | "nine a.m. to five p.m.", and so on          |
| `Q1-Q4`, `FY23-FY25`            | "Q one to Q four", and so on                 |

Numbers joined by a dash are read in these shapes only. A hyphen, an en dash, and a pasted hyphen or
non-breaking hyphen (U+2010, U+2011) are the same dash. In each shape the second number is the larger, except
in a range of hours:

- two numbers of up to three digits, or more with the thousands grouped by commas, with one or two decimals
  or none and no leading 0; with nothing after them, `x` or `%` after the second, `%` after both, or one of
  these units after the second: `min`, `mins`, `h`, `hr`, `hrs`, `sec`, `secs`, `ms`, `km`, `cm`, `kg`, `KB`,
  `MB`, `GB`, `TB`, `MHz`, `GHz`;
- two years from 1500 to 2099, four digits each;
- a year from 1900 to 2099 and the last two digits of the next one, when they are over 12;
- two hours from 1 to 12, `noon` or `midnight`, with `am`, `pm`, `noon` or `midnight` at the second end;
- two quarters from `Q1` to `Q4`, or two fiscal years such as `FY23`;
- the names `x86-32` and `x86-64`, read as they are written.

Some words fit a shape and are refused all the same, since they may be something else: `7-11` and `9-11`
(names), `1-800` and `8-800` (toll-free numbers), a time with a dot (`9.30-10.30`) and `12-noon`. A number of
four or more digits needs its commas: `500-1000` has the shape of a phone number, `500-1,000` is read. A
year and a month look like `2011-12`, so that is refused too.

Every other word that joins digits with a dash is refused by name: `9-5`, `24-7`, a score such as `3-1`, a
date, a phone number, `5k-10k`, `1st-3rd`, `1990s-2000s`, `-5-10`, `5-10m`, `3.8-3.11`. So are two numbers with
letters on them (`H1-H2`, `A1-A5`, `v2-v4`, `B12-B14`), a time joined to a word (`5pm-late`), `noon`,
`midnight` or an hour joined to `late`, `close`, `end`, `dusk`, `dawn`, `midday`, `sunset` or `sundown`
(`9-close`), `noon` or `midnight` joined to `morning`, `afternoon`, `evening` or `night`, `noon`, `midnight`, `Q` or `FY` joined to a number in any other way, a comma between digits that does not group
thousands (`2,5`), a doubled hyphen on a number (`--10`), an underscore between digits, units of time joined to numbers (`3m2s`), an `am` joined to
a number in any other way (`9am-ish`) and a word of more than 100 digits. Clock times with a colon (`9:30`),
versions with a dot (`v2.1`) and `250ms` are refused as before. In a phone number after its country code, a
part that starts with 0 is refused, since the voice would drop the 0: write it digit by digit. It is taken
for a phone number when the code has two digits or more, seven digits or more follow it, or a `(0)` does.

A plus is read "plus". Whether a leading zero after it is said depends on how it is written:

- joined to the plus, it is kept: `+020` is "plus zero two zero" and `+05%` "plus zero five percent";
- joined to the plus, it is dropped from four digits, which are read as a year (`+0044`, "plus forty four"),
  and from an ordinal (`+05th`, "plus fifth");
- in a number that stands apart, it is dropped: `+ 05` is "plus five", and `+3 020` ends in "twenty".

In the words joined to `late` and the like, an end word that a dash joins to another word ends no time:
`front-end-2`, `5-end-user` and `2-late-stage` are read as compounds.

A word whose number the voice would leave out is refused too, with or without a dash (`-10C` or `~10C` in
some sentences): the error offers it with the sign in words ("minus ten C", "about ten C") when it can.

For a dashed number the error offers the wordings it may stand for, each with when it is the one: digits one
by one for the shape of a phone number or a zip code, years as years are said, and no "to" for a pair that
falls. When none is sure, it says to write the word out as it should be said.

**Read the result's `numbers` before the take is used.** A score that goes up (`3-5`, `0-2`) or a part number
(`737-800`, `123-456`) looks like a range and is read as one; nothing in the text tells them apart. `speak`
and `align` list each line that holds a word with a digit and a dash, such as `GPT-4` or `24-hour`, or a
dash standing alone between two numbers (`5 - 10`), as written and as said. In `said`, `—` is a pause
(`5 - 10` is "5 — 10": write "to" if it is meant) and a hyphen before a number shows as "minus" (`5 -10` is
"5 minus 10"):

```json
{ "numbers": [{ "line": "Pages 101-105 cover it.", "said": "Pages 101 to 105 cover it." }] }
```

Where the reading is wrong, write the word out or give it a form in `spoken`. `align` also lists such a word
that it has no words for, as written. `tests/test_times.py` and `tests/test_script_lines.py` hold what is
read, in both accents, and what is refused.

### Currency amounts

The voice reads no currency amount itself: say in `spoken` how each one is said. The key is the whole amount as
the line writes it, sign, number, scale, range and unit together, and the value is the words to say. Those are
said and nothing is added. `words.json` keeps the script's words, which share the form's time by their length.

```json5
{
  "$2.5 million": "two point five million dollars",
  "$5 to 10m": "five to ten million dollars",
  "$5/month": "five dollars a month",
  "USD 20": "twenty US dollars",
  "99¢": "ninety nine cents"
}
```

- A line that holds a currency sign (`$`, `£`, `€`, `¥`, `₹`, `¢` or any other) or a code (`USD`, `EUR`, `GBP`,
  `US$` and the like) that no key covers is refused before any audio, by `speak` and by `align`.
- Give the whole amount. Nothing checks that a key takes in the scale or the range: with a key for `$2.5` alone,
  the form is said and `million` is read after it.
- A key is matched without case and without the punctuation around it, but the punctuation inside it counts:
  `$5 million` does not match `$5. Million`. It does not run over two lines.
- An amount's form is words as they are said: no sign, no code beside a digit, no `10m` or `5 bn`. It may be
  `/phonemes/` only when the written stretch holds no digit, as for `$PATH`.
- A code word such as `$PATH`, `main.rs` or `RS-232` holds a sign or code too and needs a form. Letters that
  spell a code are fine in it (`RS two three two`, `main dot RS`).
- Not seen as currency: names and letters such as `50p`, `99c`, `R 500` or `Fr 5`, and the codes that are also
  words or names, such as `TRY`, `PHP`, `RUB`, `CAD` or `SAR`. Write those amounts in words.

**Read the result's `amounts` before the take is used.** `speak` and `align` list each line that holds a sign or
code, as written and as it is said:

```json5
{ "amounts": [{ "line": "It raised $5 million.", "said": "It raised five dollars million." }] }
```

Here a key made for `$5` alone is used on a longer amount, and only this list shows it. The key to add is
`$5 million`. The field is absent when no line holds an amount.

These marks may stand alone: `-`, `–`, `—`, `--`, `...`, `…`, `.`, `,`, `;`, `:`, `!`, `?`. Kokoro reads each
as a pause, and `words.json` keeps it as a word with no length. Any other symbol alone fails, and so does a
script of marks only. A line of marks alone is 0.25 s of silence.

The words of a worded form pass the same checks as the script's, and `spoken` keys and words match however
their accents are encoded.

### Slow speech

`speak` refuses a `speed` under 0.8, and `align` moves a word it placed across a long pause. Both come from
one measurement: four voices (`af_heart`, `am_michael`, `bf_emma`, `bm_george`), eight speeds and three
scripts of four short sentences, 96 takes and 48 sentence starts a speed. A start is off when `align` puts the
sentence's first word more than 150 ms from where the take's sound starts after the silence before it.

| Speed                                  | 0.5 | 0.6 | 0.7 | 0.8 | 0.9 | 1.0 | 1.1 | 1.2 |
| -------------------------------------- | --- | --- | --- | --- | --- | --- | --- | --- |
| Starts off, of 48, as the aligner says | 8   | 6   | 2   | 0   | 1   | 0   | 0   | 0   |
| The same with the move                 | 8   | 6   | 2   | 0   | 0   | 0   | 0   | 0   |
| The worst one with the move, seconds   | 3.4 | 1.2 | 1.3 | .06 | .06 | .07 | .06 | .07 |

- Under 0.8 the aligner loses its place for whole stretches, many words with no length, and nothing in its
  answer says so. No move repairs that, and cutting the pauses short before aligning did not either.
- The move: when the aligner starts a single word at most 0.25 s before a pause of 0.4 s or more and ends it
  after the pause, with more sound after the pause than before, the word starts where the sound starts again.
  The pause may also begin up to 0.08 s, one step of the aligner, before the word.
  It fixed the one start off at 0.9 (`bf_emma`, 1.1 s early), the case it was fitted on. Of the 96 takes it
  moves that word and one more, at 0.7, which was wrong too.
- A pause is 35 dB under the take's own speech level, so a quiet take has the same pauses. When the take's
  noise floor is less than 45 dB under its speech, as in most rooms, no word is moved.
- Speeds over 1.2 were not measured. Neither was a slow reading of your own, or a take made under 0.8 by
  other means: `align` cannot tell how fast audio was said, so check the times of a slow one by ear.

### Limits and memory

- One `align` job takes 120 s of audio at most. For longer audio, cut at a pause and give each part its own job,
  with its `window`, the lines said inside it and its own `outDir`. Each part's ids start at `w0` again, so
  renumber them when you join the parts.
- Split a script that will run over two minutes before `speak`, so that each take can be aligned in one job.
- `align` cannot tell that the text is not what was said: a wrong text can give times and no error. It does
  refuse silent audio (nothing above -60 dBFS), and words placed after the audio ends.
- A sound file is an audio or video file, not a playlist. An ffmpeg or ffprobe that shows no progress for
  120 s is stopped and tried once more.
- Peak memory of one job (macOS "peak memory footprint", Apple silicon, 16 GB):

| Job                                            | Peak   |
| ---------------------------------------------- | ------ |
| `speak`, 20 words or a 940-character paragraph | 2.8 GB |
| `speak`, its longest single chunk              | 3.6 GB |
| `align`, 8 s of audio                          | 2.5 GB |
| `align`, 116 s of audio                        | 3.9 GB |
| `transcript`, 60 s, read 20 s at most at once  | 3.1 GB |

The jobs and results are typed in `packages/spec`: `SpeakJob`, `SpeakResult`, `AlignJob` and `AlignResult`,
with their inputs and outputs in [`src/workers/voice.ts`](../../packages/spec/src/workers/voice.ts).
`packages/spec/test/workers/voice.test.ts` checks these examples against them.

```jsonc
{
  "id": "job-2",
  "task": "speak",
  "input": {
    "lines": ["A cache is a bet."],
    "voice": "af_heart",
    "speed": 1,
    "spoken": { "Medellín": "Med a yin" },
    "outDir": "voice/take-1"
  }
}
```

```jsonc
{
  "id": "job-3",
  "task": "align",
  "input": {
    "audio": "me.wav",
    "lines": ["A cache is a bet."],
    "window": { "from": 2.5, "to": 8 },
    "outDir": "voice/take-2"
  }
}
```

- One line of `lines` is 10,000 characters at most, for `speak` and `align`: a longer one is refused at once.
  Split it into sentences, one line each. A refusal quotes the start of a long line or word, names the first
  five faults and says how many more there are.
- A letter carries 30 accents or marks at most, far more than any language writes, in `lines` and `spoken`: one
  with more is refused at once, by its place.
- A key of `spoken` is 20 words at most.
- `voice` is one of Kokoro's English voices (`af_`, `am_`, `bf_` or `bm_` and a name). A job's `speed` is from 0.5
  to 2, 1 when left out, and `speak` refuses one under 0.8 (see "Slow speech").
- `window` is optional, in file seconds, and ends after it starts. Without it the whole file is aligned.
- `speak` writes its take into `outDir`. `align` writes `words.json` there, in the shape the engine reads,
  with times in file seconds.
- The two install groups are separate: `align` never needs the speaking one.

## transcript

```sh
uv run --project workers/audio transcript --in job.json --out result.json
```

Writes a clip's words with times, marks the hesitation sounds, measures the pauses, finds one stretch of
room tone and lists where there is sound and no word. The speech model is NVIDIA's Parakeet TDT 0.6B v3
(credit in [NOTICES.md](NOTICES.md)), which reads 25 European languages, English and Spanish among them.

**The model can miss words**, fillers and whole sentences among them, above all a soft or far voice. On the
footage lab's 8.5 minute interview it left out 3 of the 54 fillers the lab's own transcript holds, and how
many depends on where the clip is cut. Read `unheard`, and listen, before anything is cut on the strength of
a transcript.

It needs Apple silicon, and its own optional group and model. The other tasks install and run without them,
and nothing is downloaded unless you ask:

```sh
uv sync --project workers/audio --inexact --group transcribing
uv run --project workers/audio fetch-models transcribing      # Parakeet, 2509 MB
```

```jsonc
{
  "id": "job-4",
  "task": "transcript",
  "input": { "audio": "interview.mp4", "outDir": "clips/interview" }
}
```

`audio` is any audio or video file of 60 minutes at most; its first audio track is read. `outDir` gets
`transcript.json`, never written over, with times in seconds from the start of that sound:

```json5
{
  "words": [
    { "id": "w0", "text": "So,", "start": 0.32, "end": 0.48 },
    { "id": "w1", "text": "uh,", "start": 0.56, "end": 0.72, "filler": true },
    { "id": "w2", "text": "okay.", "start": 0.8, "end": 1.04, "unsure": true }
  ],
  "pauses": [{ "from": 0, "to": 0.29 }],
  "roomTone": { "from": 3.1, "to": 3.62 },
  "unheard": [{ "from": 8.3, "to": 8.66 }],
  "soundOffset": 0,
  "noiseFloor": -52.4,
  "voiceLevel": -22.4
}
```

The result carries `unheard`, `soundOffset`, `noiseFloor` and `voiceLevel` too.

- The task keeps every word of the first read, except three or more on one moment. The place of such a pile,
  in either read, is listed in `unheard` unless a second read adds a word there, and the place of any other
  second-read word that is not kept is listed unless it overlaps a word in the transcript.
- `filler` marks a sound of hesitation: ah, eh, em, er, erm, hm, hmm,
  mm, uh, uhm, um, umm. Phrases such as "you know" or "o sea" are not marked, since only reading tells a
  filler from a word.
- A clip over 20 s is cut in its pauses, and each piece of 10 to 20 s is read alone.
- After that, each stretch that sounds and has no word near it is read again alone. A word is added only
  when two reads of it, framed differently, both give it, and it does not repeat the words beside it, since
  on a short sound the model makes words up. An added word carries `"unsure": true`: show it as unsure. Two
  reads can still agree on a word nobody said, as on a blow into the microphone.
- Three words or more on one moment are what the model gives when it runs out of audio, often invented.
  They are not kept; that end is read again.
- `unheard`: what is left with sound and no word that could be kept. It is speech the model missed, or a
  cough, a laugh, music or other noise. **An empty `unheard` does not prove that nothing was missed**: a
  missed sound right beside a heard word, or quiet enough to count as a pause, is not listed.
- `soundOffset` is the seconds the sound starts after the picture, 0 for a sound file. Add it to a time to
  put it on the picture's clock.
- Word times come from the model in steps of 0.08 s, and a word can start and end at the same time. A word
  ends with its last sound, not with the comma or full stop after it. Cut in a pause, not at a word time.
- `pauses` are measured on the sound in 10 ms frames: 20 ms or more under the room's floor plus 8 dB. A short
  one can fall inside a word, as before a "p" or a "t". `roomTone` is the longest stretch of 0.35 s or more
  under the floor plus 3 dB, and is absent when the clip has none.
- **When `voiceLevel` is under 20 dB over `noiseFloor`, `pauses` and `roomTone` are unsure** and can hold
  soft speech. It happens in two cases: the voice is 15 dB or less over the room's noise; or it hardly ever
  stops (under 8 % of the clip is quiet), and the floor is read from the speech itself. Soft speech in such a
  pause is not in `unheard` either.
- A silent clip is refused (nothing above -60 dBFS), and so is a file with no sound track.
- The job and result are `TranscriptJob` and `TranscriptResult`, and the file is `Transcript`, in
  [`src/workers/transcript.ts`](../../packages/spec/src/workers/transcript.ts).
