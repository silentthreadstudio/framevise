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

CSS animations and transitions, and those of `element.animate()`, run on the film's clock. Each frame
shows them where a browser would have them, to about one frame, and `animationend`,
`transitionend`, `finished` and `onfinish` reach the page on the first frame at or after the end: a
menu slides open, a toast stays for the length of its bar, a splash screen of 1.2 s is filmed for 36
frames at 30 a second. A paused one waits, and an endless one goes on. What the first page has
running when it has loaded starts on the first frame; on a later page it starts as the page loads.
From the first frame on, the page's `requestAnimationFrame` callbacks run on each frame, after its
animations are there and before its picture, in one pass for each paint a screen at 60 a second would
have made: two at 30 frames a second, in one task, so only what the second left is seen. In the
first of the two, `performance.now()` and `Date` read its earlier time, or the latest the page has
read since if that is later, and what the page awaits goes on before the second. A callback runs in
the first pass after the moment it was asked for, so one asked for on a frame, by a timer, an answer
or an ending's handler, runs after that frame. A page that comes in as a frame is taken is
photographed before its callbacks run. A timer of the page reads an animation where it is at that
moment, and one it begins while another is running starts then; any other code that runs between two
frames reads it where it was on the last one. A transition taken back half way, as by a menu or a
hover, is followed, and may end a frame after the browser's.

The recorder holds each at a rate of 0 and sets its time itself. The page still reads the
`playbackRate` it asked for, and `reverse()`, `updatePlaybackRate()`, setting `playbackRate` or
`currentTime`, `play()`, `pause()`, `finish()`, `cancel()` and `await animation.finished` do what
they do in a browser, and so does setting `startTime`. Not so: `new Animation(...)` is not held
until the page plays it, and `animation.overallProgress`, `ready` and reading `startTime` are the
browser's own.

Timed with them are the browser's own parts of an element (`::details-content`, `::placeholder`, the
bar of a `progress`), shadow roots that the page's markup declares, closed ones too, and SVG's
`<animate>`, whose `pauseAnimations()`, `unpauseAnimations()` and `setCurrentTime()` do what they do
in a browser.

`"motion": "instant"` in the tape ends them instead, which suits a quick demo: each frame first ends
those there are, a finite one finished and an endless one cancelled, whatever their length or delay,
so none is seen moving, the events reach the page on the first frame after the start, and an endless
animation is not in `getAnimations()` after. SVG's are shown as an hour after they began. A take of a
page that draws on `animationstart` or `transitionrun` may differ from one made before this recorder
could time animations: they now always come.

Some cannot be timed and are ended at once on either clock: those in a sandboxed frame or a frame of
another origin, and every view transition (below). `meta.json` names what was not shown (`notShown`). A scroll that
the page asks to be smooth (`scrollTo({ behavior: "smooth" })`, `scroll-behavior`) jumps at once on
either clock, and is named there too; to show it moving, scroll a step on each
`requestAnimationFrame`.

A page may go to another one, or reload, from the handler of an ending, as a splash screen does. On
the film's clock that is time passing like any other. Only the same step made 10 times over by
endings, with no step of the tape in between, is refused. With `instant` it would be at once, so
pages that send the visitor round a loop that way are refused by name the first time round: going
there and back twice by itself counts as a loop, even if it would have stopped there.

That rule has limits. A loop behind a handler that fetches or waits before it goes on is not seen, and
two looping pages once gave differing takes on a heavily loaded machine, for a reason not known. A loop
that is not refused may give takes that differ, or run to the step limit.

`document.startViewTransition` is the recorder's own, not the browser's: it calls the update in a task
of its own and is `finished` on the next frame, with `ready` rejected as the browser rejects it. A take
that meets one says so on stderr and in `meta.json` (`notShown`). A callback may wait for a timer or an
answer; the frames meanwhile show the page as it is, not the old one held. `document.activeViewTransition`
is set, but no `::view-transition` element is made, `:active-view-transition` and
`:active-view-transition-type()` match nothing, and what it returns is not `instanceof ViewTransition`.
In a sandboxed frame or a frame of another origin it is `finished` as soon as it has called back,
and is named in `notShown` like any other.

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
- An animation or transition in a sandboxed frame or a frame of another origin is ended before a
  frame is taken: what the page does on hearing of it may land a frame apart.
- An element that moves and fades at once under a transition may differ by a few levels of a colour
  at its edge, in a few frames: the film looks the same, its hashes do not.
- A slide under a transition beside a box moved by `requestAnimationFrame` may, in a take now and
  then, draw an edge differently for a few frames: faint, and again the hashes differ.
  A film that needs equal takes of either page can ask for `"motion": "instant"`.
- A card revealed on scroll by an `IntersectionObserver` may start a frame later in one take.
- A scroll-driven animation may differ while its box is scrolled a step at a time.
- `will-change` put on an element as it moves may draw its edge differently.
- An animated SVG shown by an `<img>` runs in real time.
- A loop that goes through a task between two animation frames (`setTimeout`, `MessageChannel`)
  steps once a frame: 30 times a second at 30 frames, where a browser does 60.
- In an animation frame callback `window.event` is set, and what a callback queues as a microtask
  runs after the other callbacks of its pass.
- A layer moved by a `setTimeout` or `setInterval` callback, between two frames, may keep a picture
  made there, at its edge: move it by `requestAnimationFrame`, or ask for `"motion": "instant"`.
- A `<meta>` refresh with a delay is timed by the browser's own clock: go on from a timer instead.
- Other work that answers in real time is not waited for: `crypto.subtle`, the Cache API and blob
  reading among it, and IndexedDB in a web worker or a frame inside the page. A page that goes on once
  such work is done may do so a frame later in one take than in another.
- `server.mjs` sees the real clock and an unseeded `Math.random`. Answer from the request alone.
- `document.timeline.currentTime` stands still. To draw from time, use `performance.now()` or the
  `requestAnimationFrame` timestamp.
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
