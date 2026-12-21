# workers/capture

The capture worker records a portrait take of a film's demo: a code editor above, the film's page below,
driven by a **tape** (a list of steps, never a script). It runs as a separate program through the worker
contract (S5); nothing imports it. It needs Node 24 or newer.

```sh
bun install --cwd workers/capture --frozen-lockfile
bun run --cwd workers/capture browser   # once: fetches the headless browser
node workers/capture/src/main.ts --in job.json --out result.json
```

The browser is Chrome Headless Shell (the build the pinned `playwright-core` names, about 110 MB
downloaded, with a small FFmpeg). It is fetched to your machine, never bundled here, and Google's Chrome
terms apply to it. The editor is Monaco; its icon font is turned off.

## The job

`CaptureJob`, `CaptureResult`, `Tape` and `CaptureOutput` are typed in
[`packages/spec/src/workers/capture.ts`](../../packages/spec/src/workers/capture.ts) and
[`workers.ts`](../../packages/spec/src/workers/workers.ts). `input` holds the `tape`, the `app` folder and
`outDir`, the last two relative to the job file's folder. A whole tape:
[`test/fixtures/debounce/tape.json`](test/fixtures/debounce/tape.json). Progress goes to stdout as JSON
lines; exit 0 with a result, 1 with a failed result, 2 when the job file cannot be read.

| Step                     | What it does                                                                     |
| ------------------------ | -------------------------------------------------------------------------------- |
| `move` `{to, ms?}`       | moves the mouse to `{"editor": {line, column?}}` or `{"page": "<css selector>"}` |
| `click`                  | clicks where the mouse is                                                        |
| `type` `{text}`          | one key per character; `\n` is Enter                                             |
| `press` `{key}`          | one key or chord; `ControlOrMeta+s` in the editor saves and reloads the page     |
| `hold` `{ms}`            | lets time pass                                                                   |
| `scroll` `{line, ms?}`   | scrolls the editor until `line` is at the top                                    |
| `mark` `{name, target?}` | names this moment, with a box when it has a target                               |

Nothing waits and nothing is guessed: a missing element, a line out of view or a step past `limitMs`
(300 s of real time when absent) fails the job and names the step.

## The page

`app/` holds static files, `index.html` among them, and an optional `server.mjs` that exports
`fetch(request)` and returns a `Response`. The worker takes a copy, so a save never touches your files.
The page reaches the worker and nothing else: any other address is blocked and fails the job by name.
`server.mjs` is your own code and runs in the worker's process; it is not sandboxed.

## Repeatable takes

The page's clock stands still except between frames, it loads at the same date every time, and
`Math.random` is seeded by the tape. CSS animations and transitions are not on that clock, so each
screenshot finishes them: animate from a timer or `requestAnimationFrame` if it must be seen.

## Output

In `outDir`: `frames.noindex/f00000.jpg` onward; `frames.json` (mouse, caret, focus and scroll per
frame); `events.json` (each key, click, save and request, with an id and the first frame that shows it);
`marks.json`; `meta.json` (versions, sizes, hashes and measured cost); and `saved/<file>`. Positions are
CSS pixels of the recorded screen; multiply by `scale` for frame pixels. The text caret of the page's own
inputs is not drawn: draw it from the log.

`meta.json` records `peakRssMb` (the worker and its browser summed, so shared memory counts more than once)
and timings, which differ from run to run; every other file is the same for the same tape and app on the same machine.
