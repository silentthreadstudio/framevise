# Architecture

framevise is a Bun-workspaces monorepo: TypeScript packages under `packages/`, Python workers under
`workers/`. Every package changes for one reason, and dependencies point inward to `spec`.

## The pieces

- **`packages/spec`**: The Film Spec (`film.json` plus one `beat.json` per beat) and the engine API types, as schemas validated at every boundary.
- **`packages/engine`**: A separate process, and the only writer of the journal. It runs the stage graph, the gates and the jobs under a memory and GPU budget. `@framevise/engine/client` is how everything else talks to it.
- **`packages/cli`**: The `framevise` command. Drives the process through the engine client and installs host adapters.
- **`packages/hosts`**: Compiles framevise's agents and skills into each host's format (Claude Code, OpenCode).
- **`packages/desktop`**: The director's room, an Electron app. It holds the compiled program, starts it as the engine and talks to it as a client.
- **`steps/`**: The Director, the other agents and the skills of the six steps, which `framevise install` writes into a folder.
- **`scripts/pack`**: Makes what is shipped: the command and the engine as one program, the files it needs beside it, the install command and the release.
- **`workers/audio`**: Python (uv): voice, alignment, mixing and stems.
- **`workers/capture`**: Node: records a page and its code as a take. It is not shipped, and no command runs it yet.
- **`workers/blender`**: The place of the Blender worker, which is not built yet. GPL-3.0-or-later.

`agents/` and `skills/` at the root are the set from before the six steps. No install writes them any more; tests still
read them.

## How a film moves

A film goes through six steps: Intent, Explore, Film Plan, Look, Big moment and Film (`STEP_IDS` in the spec,
`engine/src/steps`). Each ends at a gate, and the next opens only with the yes of the person who directs it.

The host's agent, the Director, asks the CLI what to do next. The CLI asks the engine, which reads the journal and
answers with the open step, who may work in it and what is still closed. Work happens in jobs the engine schedules,
one GPU-heavy job at a time on small machines. `framevise show` puts a step in front of the person. The answer comes
from the room, or from the chat with `framevise yes`, which takes only words the person wrote after the step was shown.
Every decision is written to the journal.

**Films from before the six steps** keep the stages they began with, and `framevise new --pages hyperframes` still
starts one. They go by `framevise submit` and `framevise gate`. There a submission can offer the director options at
its stage's gate (`framevise submit <step> --option <id>=<line>`, repeated once per option): each an id and one line.
The engine refuses options on a stage with no gate and a repeated id. The decision records the options offered and,
when the director picks one (`framevise gate decide <gate_id> <verdict> --pick <id>`), the id picked; a pick the stage
never offered is refused.

## Dependency rules

`bun run deps` checks these on every gate run (`scripts/check-deps.ts`):

1. `spec` imports nothing in the workspace. Everything may import `spec`.
2. `engine` imports `spec` only. `engine/src/client` imports `spec` only, so clients never pull in server code.
3. `cli` imports `spec`, `@framevise/engine/client` and `hosts`. Never engine internals.
4. `desktop` imports `spec` and `@framevise/engine/client`. It starts the engine binary; it never imports it.
5. `hosts` imports `spec` only.
6. Nothing imports `cli` or `desktop`.
7. Python workers are reached only as processes exchanging JSON files. No TypeScript imports Python.
8. GPL code lives only in `workers/blender`, run as a separate program.
9. Bun-only APIs (`bun:sqlite`, `Bun.spawn`, `Bun.serve`) appear only in the engine's runtime adapters
   (`journal/db/`, `jobs/proc/`, `api/transport/`), each with a Node twin.
10. `scripts/pack/main.ts`, the entry of the shipped program, imports the `main.ts` of the engine and of the command
    and nothing else.

## Inside the director's room

`packages/desktop/src/renderer` has three layers, and tests in `packages/desktop/test/renderer` hold them:

- **`app/`** starts the room, routes a link to a screen and draws the bar. It may use everything below it.
- **`features/<name>/`** is one screen, with its own style file. A feature never imports another feature:
  what two of them need moves to `shared`.
- **`shared/`** imports neither a feature nor the app. `shared/engine` talks to the engine, `shared/review`
  is what every review screen does (load, show files, decide, say what changed), `shared/player` plays a
  film, or several clips on one second, over its timeline, and `shared/ui` is the parts.

`shared/ui/tokens.css` is the only file with a colour in it. Vermilion means a decision, yellow the director
and blue the agent, each beside a word; an error or a warning takes no hue, only a mark and words. A pair of
colours that may be used together is listed in `tokens.test.ts`, which computes its contrast. The fonts are
files in the app (`shared/ui/fonts/SOURCE.md`); nothing is fetched.

## Two kinds of page

A film says in `film.json` what draws its pages, all of them, and at which version. What a page holds is never
asked, and a film never mixes the two:

- **`"runners": { "page": "1.0.0" }`**: pages framevise draws itself. `framevise new` starts every film so
  (`PAGES` in `engine/src/api/new.ts` is the one place that chooses).
- **`"runners": { "hyperframes": "0.10.52" }`**: HyperFrames compositions, drawn by its CLI. Films that began so
  stay so, an imported film is one, and `framevise new --pages hyperframes` starts one.

A page of the second kind is plain HTML that sets:

- **`window.ready`**: a promise, settled once the page can draw.
- **`window.draw(second, { text, draft })`**: draws that second, and may give a promise. With `text: false` it
  leaves out the letters it draws on a canvas. `draft` is true for a quick look, where it may draw more roughly.
- **`window.texts(second)`**, optional: the lines it draws on a canvas, each `{ text, x, y, w, h }` in the page's
  pixels.
- **`window.film = { before: 2 }`**, optional: for a page that remembers what it drew, the seconds that have to be
  drawn before any that counts. A page without it draws each second from the second alone.

A sketch says its length by `data-duration` on an element.

Its version names this contract and the browser that draws it: `1.0.0` is Chrome 158.0.8127.107, which the app
or `framevise tools install browser` fetches from Google. The page is drawn on the graphics chip, twice, in two
browsers; where the two pictures differ, the check says that it could not tell. It reads the files of its film
and reaches no address, and a file it asks for that is not there stops it.

**Its video** is the job `page-film`. The page stands in a canvas of framevise's own page, and the video chip packs
each picture nearly without loss; the film is packed once more, by ffmpeg, when it is finished. One picture of
each video is held against the browser's own screenshot, since the way a page is painted into a canvas is young.
A page at fault stops the job in one sentence that names the second. A browser or a chip that gave up is started
once more, and that is always said.

- **A clip** (`engine/src/jobs/clip.ts`) is one page from one second to another with a finished sound file, as a
  finished video. As a draft it is half the size, has at most 30 pictures a second and is packed once.
  It is kept in pieces of 2 seconds in the engine's home (`pieces/`), at most 3 GB of them. Made again, a piece
  stays while the files the page read are the same; where one is another, the page draws ten pictures of each
  second, and only the pieces that look different are filmed. What is smaller, fainter or shorter than that is
  missed: `framevise clip --anew` films all of it.
- **A scene** is kept as `.fv/frames/<scene>/<format>.noindex/scene.mp4` until its page changes, and `assemble` joins
  the scenes. A page in its scene's folder counts the scene's seconds. One in a folder of its own, that several
  scenes name, counts the film's: a change in it makes all of them again, and `cues build` writes the film's
  times beside it as `times.js`.

**A maker's look** (`framevise picture`, job `picture`) and a draft use a browser that stays open with the page in
it (`page-engine/keep.ts`), at most two of them, three minutes each. A picture is drawn once, and one second is
asked for again after another: a page that then shows something else is drawn twice in new browsers, as for a
check. Once a file the page read changes, a new browser loads it. A browser that waits ends when memory is short,
when a job needs its memory and with the engine. In the scheduler a picture is a light job: it passes the heavy
ones that wait, one at a time, and runs beside a clip.

A check asks for a page's picture and for the list of what stands on it, and gets the same from both kinds
(`engine/src/jobs/page-copies.ts` is the one place that chooses). What that list cannot tell:

- **Letters on a canvas** are pixels. Small ones are a doubt, never a pass. A page that names them in
  `window.texts` and leaves them out when asked has them judged as any other text; doing only one of the two
  turns no fault into a pass.
- **An element behind a mask, and text cut by its own `overflow`**, are listed with their whole box, as HyperFrames
  lists them.

## Determinism

Every frame is a pure function of time. Motion replays from time, never from per-frame deltas, and renders are
checked by rendering twice plus a cold start and comparing.
