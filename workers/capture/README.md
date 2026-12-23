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

The first frame has the code in its final colours, those of a language inside another too (CSS and
JavaScript in HTML, a Markdown fence), and so does a language typed into the file during a take, or one an
edit brings into lines that a scroll shows later. The
recorder waits for the editor to load it, and after 30 s fails, naming the file. A file too large for the
editor to colour (over 300,000 lines or 20 MB) is recorded plain, and the worker says so.

## How long an answer takes

By default the page has every answer at once: it lands on the first frame that shows its request.
The tape can say that some take time on the film's clock:

```json
"answerMs": { "/find?q=c": 900, "/find?q=cat": 100 }
```

The key is the request's path and query exactly as `events.json` writes it, the value whole
milliseconds (1 to 60000), for every `fetch` or XHR sent to that address. The page's code is
untouched and `server.mjs` still runs as soon as the request leaves; only the answer waits. It
lands on the frame where that time has passed since the frame that shows the request: 900 ms at
30 frames a second is 27 frames later. So a slow answer can overwrite a newer one, and a later key
can cancel a search still on its way.

The page is given answers only while its clock stands still: right after a `type` or `press` key,
and otherwise on reaching a frame. They go one at a time, and the page reads each of its own before
the next:

- A cancel made before then always wins: one by a timer, a key or an earlier answer the page itself
  has read.
- Answers due together land by the frame they are due on, then in the order the page sent the
  requests, whatever their addresses; so a server that takes longer over one does not move it
  behind the next. The page and the frames inside it that share its origin have one count. A page
  that sets `top.__sent` can change its own order. Writing the recorder's own `Accept` value changes
  a page's order only when the `Accept` is also too long to add to, in `no-cors` mode, from a
  sandboxed frame's XHR, or on a web worker's request.
- On one frame, after those come a sandboxed frame's `fetch` calls, by the count each such frame keeps for itself,
  then by method, address and body.
- Last on a frame come the requests that carry no number: a web worker's, a sandboxed frame's asynchronous
  XHRs, and a `fetch` from a sandboxed frame or in `no-cors` mode whose `Accept` is too long to add
  to (over about 100 characters). They go by method, address and body, not by when they were sent.

What this order cannot settle is listed under [Repeatable takes](#repeatable-takes).

A take fails, naming the address, when a time cannot be honoured: a time that is not 1 to 60000, a
request that was never logged (one sent while the page loads is not), an answer due after the last
frame, or a synchronous `XMLHttpRequest`.

## The page

`app/` holds static files, `index.html` among them, and an optional `server.mjs` that exports
`fetch(request)` and returns a `Response`. The worker takes a copy, so a save never touches your files: a
link inside `app/` stays inside the copy. A link leading out of it, or back to a folder it lies in, is
refused, and so is an `outDir` that holds `app/` or lies inside it. A read-only editor file fails the save.

The page reaches the worker and nothing else. Any other address is refused and fails the job by name,
redirects and web workers included (a socket or an HTTPS request from a worker is named by host and port).

While a take runs, a proxy listens on this machine's loopback address. It answers only the take's own
browser, which carries a secret made for that take.

Every `request` in `events.json` gets one `end` event: its own `id`, the `request`'s id, an `outcome`
and the first frame that shows it, with `t` that frame's time.

| `outcome`  | The request                                                                           |
| ---------- | ------------------------------------------------------------------------------------- |
| `answered` | got a `status`: a followed redirect ends at its last hop, any other at its own        |
| `aborted`  | was cancelled: `AbortController`, `xhr.abort()`, `xhr.timeout` or the page going away |
| `failed`   | came to no answer any other way                                                       |
| `open`     | was sent after the last frame, answered since or not; its frame is one past the last  |

Requests that leave on one frame, and a frame's ends (after its other events), are listed by method,
address, outcome and status: the order they were sent in within a frame is not recorded, save that a
request stays on its own side of a `navigate` event. An `open` line stands before the first
request of its frame that the page sent after it. So the lines of one frame stand in a listed
order, the same every time, and not always in the order they were sent in. A request
may so be listed before the key or click that sent it: match it to its cause by `t`, not by position.

A request's `t`, like an end's, is its frame's time. After the last frame no answer is given, so a
page that sends again on each answer sends no more.

Two things run on the real clock and can make takes differ. A web worker's requests may land on
different frames. `xhr.timeout` and `AbortSignal.timeout` may fire in one take and not another, on a
request whose answer is timed or on a slow machine.

A request a shared worker makes, or one a web worker never reads, never counts as finished: the step
runs to its limit and the error names the address it was waiting for. Fetch from the page instead.

`server.mjs` is your own code and is **not sandboxed**: it can read your files and use the network. It runs
on a thread of its own, so a call that never returns still meets the step limit.

## Going to another page

A take stops, naming the address, when the browser cannot show a page and would put up its own: a
redirect loop, or a page whose `X-Frame-Options` or `frame-ancestors` keeps it out of a frame. A page
of `app/` that answers 404 or 500 with a body of its own is filmed like any other.

A page the film's page goes to is on the first frame taken after it asks to go, and no frame before
shows anything of it. The recorder holds the new document back, lets the film's clock stand and waits for
it to load as for the first one, so neither the server's speed nor the machine's moves that frame.

This holds for a link, `location` set by a script, `location.reload()`, a form, a server's redirect, a
`<meta>` refresh of no delay, and back and forward by `history` or `navigation`. A page that sends the
visitor on at once is followed to where it stops. `events.json` gets one `navigate` event for each new
document, with its `method`, its `url` (path and query), the answer's `status`, `t` and the first frame
that shows it. After a redirect `url` is still the address asked for, and `shown` is the one it landed
on; what the page then does to its own address (`pushState`, `replaceState`) is not followed. Those made
while the first page loads are followed, and logged as one line, `url` `/` on frame 0, only when they end
at another address. A `blob:`, `data:`
or `about:blank` document has one too, with no `status`, and `blob:` or `data:` alone as its `url`.

The film's page's frame has no name, so `window.name` is `""` as in a new tab, and a link or
`window.open` naming a window asks for a new one, `page` as much as any other name.

The page stays where it is, and nothing is logged, for a link to an anchor, `pushState`, a navigation
the page cancels or handles itself, a step back that moves only a frame inside it or goes past its first
page, and an answer the browser does not show as a page: a download, a PDF, a CSV or zip file, or one
with no content. What the page does within its document runs on the film's clock like the rest of its
code: a router's `intercept()` handler may wait for a timer, a frame or an answer.

The page's history begins with its first document, as in a new tab, so `history.length` is 1 there.

In the new page the clock goes on from where it was, the pointer stays where it is (and hovers what is
under it), the keyboard types into whatever is focused, and `answerMs` and the order of answers work as
before. What the old page had asked for and not been given ends as `aborted`. Every cookie an answer
sets reaches the page.

A script's `window.open` opens nothing and returns `null`, as when a browser blocks a popup; a web
address it asked for is an `open` event in `events.json`, and the take goes on. `mailto:`, `tel:` and
other addresses that are not web pages open nothing and are ignored. A take fails, saying which, when a
link or a form opens a web page in a new window (remove its `target="_blank"`), when the page asks for
the whole window (`target="_top"` or `_parent`), goes to another site, or is answered with a status of
400 or more and an empty body.

## Repeatable takes

The page's clock stands still except between frames, it loads at the same date every time, and the page's
`Math.random` is seeded by the tape.

`performance.now()` reads 1000 as the page loads, in every take, and the first frame is 500 ms later. It
and the `requestAnimationFrame` timestamp (the multiples of 16 on the same clock, so the first is 1008)
move only with that clock. Inner frames read the same clock whenever they are made, and a page loaded
again after a save goes on from where it was, not from 1000. `performance.timeOrigin` is 12:00 UTC on
1 January 2026, and adding `performance.now()` to it gives 599 s less than `Date.now()`.

CSS animations and transitions, and those of `element.animate()`, are never seen moving: animate from a
timer or `requestAnimationFrame` if it must be seen. The browser's clock for them stands still, and each
frame first ends those there are: a finite one is finished, an endless one cancelled, whatever their
length or delay. So `animationend`, `animationcancel`, `transitionend`, `finished` and `onfinish` reach
the page for the first frame after the start. One started by the page on hearing that is shown at its
start on that frame, and ends on the next. An endless
animation is cancelled on the first frame that meets it and stays cancelled: it is not in
`getAnimations()` after, and its `animationcancel` handler runs once.

A page may go to another one, or reload, from the handler of such an ending, as a splash screen does.
Such a page is seen for one frame today, however long its animation: start the next page from a timer
to film it in full. Pages that send the visitor round a loop that way, with no step of the tape in
between, are refused by name.

Known limits of that rule:

- Once, two pages that moved to each other that way gave takes that differed, on a heavily loaded
  machine.
- Why is not known: it has not happened again, however it was provoked.
- A loop the rule does not see is not refused: its takes may differ, or run to the step limit. It
  does not see a handler that fetches or waits before it goes on, or an ending the browser delivers
  later than the recorder expects.

`document.startViewTransition` is the recorder's own, not the browser's: it calls the update in a task
of its own and is `finished` on the next frame, with `ready` rejected as the browser rejects it. A take
that meets one says so on stderr and in `meta.json` (`notShown`). A callback may wait for a timer or an
answer; the frames meanwhile show the page as it is, not the old one held. `document.activeViewTransition`
is set, but no `::view-transition` element is made, `:active-view-transition` and
`:active-view-transition-type()` match nothing, and what it returns is not `instanceof ViewTransition`.
In a sandboxed frame or a frame of another origin it is `finished` as soon as it has called back.

The film's page's IndexedDB work is waited for after each input and before each frame, since it
answers in real time and a page often goes on once it has. A page that asks it again and again with no
pause runs to the step limit.

Not supported, as before this recorder could change pages:

- A `javascript:` address that gives back a string, which replaces the document, is not followed as a
  navigation: it has no `navigate` event, and a take can fail on it.
- A page that calls `window.stop()` while it loads runs to the step limit.
- A page with timers that replaces `MessageChannel` with one that delivers nothing runs to the step
  limit: the browser driver's own clock posts on it.

Not repeatable, and not detected:

- A transition or animation started and taken back between two frames may or may not have begun, so its
  `animationcancel` or `transitionend` may come in one take and not another. The same holds for
  `animationstart` and `transitionrun`, which the browser sends on its own clock.
- An animation or transition in a sandboxed frame or a frame of another origin is finished by the
  screenshot, and one in a declarative shadow root too: what the page does on hearing of it may land a frame apart.
- A `<meta>` refresh with a delay is timed by the browser's own clock: go on from a timer instead.
- Other work that answers in real time is not waited for: `crypto.subtle`, the Cache API and blob
  reading among it, and IndexedDB in a web worker or a frame inside the page. A page that goes on once
  such work is done may do so a frame later in one take than in another.
- `server.mjs` sees the real clock and an unseeded `Math.random`. Answer from the request alone.
- `document.timeline.currentTime` runs on the real clock. To draw from time, use `performance.now()`
  or the `requestAnimationFrame` timestamp.
- A web worker in the page runs on the real clock (`performance.now()` and `Date` too), with its own
  unseeded `Math.random`.
- Requests due together that the [order of answers](#how-long-an-answer-takes) cannot tell apart land
  in the order the server finished them. These are identical requests (method, address and body)
  that carry no number, as from web workers or as a sandboxed frame's asynchronous XHRs, and
  identical `fetch` calls from two sandboxed frames that have the same number in their own counts.
- Two frames that share the page's origin and send at the same moment may be counted in either order.
- The take waits for the page itself to read an answer, not for a frame inside it (sandboxed or
  not), a web worker or a `no-cors` `fetch` that carries no number. What a frame or worker draws from
  an answer can show one or more frames later (up to 10 in a probe), with its logged end moving too,
  whether the answer is timed or not.
- Takes have been compared on one machine only. Another operating system, processor or browser build may
  draw text differently.

## Output

In `outDir`: `frames.noindex/f00000.jpg` onward; `frames.json` (mouse, caret, focus and scroll per
frame); `events.json` (each key, click, save, navigation, `window.open`, request and its end, with an id and the
first frame that shows it);
`marks.json`; `meta.json` (versions, sizes, hashes and measured cost); and `saved/<file>`. Positions are
CSS pixels of the recorded screen; multiply by `scale` for frame pixels. The text caret of the page's own
inputs is not drawn: draw it from the log.

`meta.json` records `peakRssMb` (the worker and its browser summed, so shared memory counts more than once)
and timings, which differ from run to run; every other file is the same for the same tape and app on the same machine.

## Checks

```sh
bun run --cwd workers/capture test          # what the gate runs
bun run --cwd workers/capture test:matrix   # every navigation case, eight takes each
```

`test` records one navigation case for each mechanism in `test/mechanisms.ts`, two takes each. A
new group of cases in the matrix says which mechanisms it goes through, and `test` fails when it
names none, or one it has nothing to do with. `test:matrix` runs the
`test/*.matrix.ts` files as well and takes far longer. Run it by hand **when `src/navigation.ts` or
`src/init.ts` changes**, and before a release.
