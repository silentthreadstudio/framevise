/**
 * The take's clock. The page's time stands still except when the take advances it, and every frame
 * boundary it passes is photographed. An action happens between two frames; `frame` on an event is
 * the first frame that shows it. An answer is given to the page at a moment of this clock: at once,
 * or, when the tape says how long it takes, on the frame where that time has passed.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { coloured } from "./editor.ts";
import type { EndingsWindow } from "./endings.ts";
import type { RecorderWindow } from "./init.ts";
import { sha256 } from "./measure.ts";
import type { Film, Leave, Navigation } from "./navigation.ts";
import type { Parts } from "./parts.ts";
import type { Point } from "./rhythm.ts";
import { type Held, ORIGIN, type PageEnd, type Site } from "./site.ts";

/** How often the same hop may come round by itself on the film's clock. */
const LOOPS = 10;

export interface Caret {
  x: number;
  y: number;
  h: number;
}

export interface FrameState {
  f: number;
  t: number;
  mouse: Point;
  down: boolean;
  cursor: "arrow" | "text";
  focus: "editor" | "page" | null;
  caret: Caret | null;
  scroll: { editor: number; page: number };
}

export interface TakeEvent {
  id: string;
  t: number;
  frame: number;
  kind: "key" | "click" | "save" | "request" | "end" | "navigate" | "open";
  [detail: string]: unknown;
}

export const round = (value: number) => Math.round(value * 100) / 100;
export const roundBox = <T extends object>(box: T) =>
  Object.fromEntries(Object.entries(box).map(([k, v]) => [k, round(v as number)])) as T;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Orders two keys of the same shape, part by part, the same on every machine. */
function byKey(a: (string | number)[], b: (string | number)[]): number {
  const i = a.findIndex((part, n) => part !== b[n]);
  return i < 0 ? 0 : (a[i] as string | number) < (b[i] as string | number) ? -1 : 1;
}

/** Runs in the film's page: what has the focus, and where the caret is in a one-line field. */
function pageState() {
  const el = document.activeElement;
  let caret = null;
  if (el instanceof HTMLInputElement && el.selectionStart !== null) {
    const style = getComputedStyle(el);
    const context = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const box = el.getBoundingClientRect();
    const h = Number.parseFloat(style.fontSize) * 1.2;
    const x =
      box.left +
      Number.parseFloat(style.borderLeftWidth) +
      Number.parseFloat(style.paddingLeft) +
      context.measureText(el.value.slice(0, el.selectionStart)).width -
      el.scrollLeft;
    caret = { x, y: box.top + (box.height - h) / 2, h };
  }
  return {
    focused: document.hasFocus() && el !== null && el !== document.body,
    caret,
    scroll: window.scrollY,
  };
}

/**
 * An `open` is read from the page and a request is announced: which reaches the recorder first says
 * nothing. So on its frame, and its side of a `navigate`, each `open` goes before the first listed
 * request the page sent after it, opens among themselves by the page's count. Only requests are
 * looked at, so every order of arrival gives the same lines.
 */
function placeOpens(
  lines: TakeEvent[],
  sent: ReadonlyMap<TakeEvent, number | undefined>,
): TakeEvent[] {
  const count = (line: TakeEvent) => sent.get(line) ?? 0;
  let pages = 0;
  const opens: { open: TakeEvent; page: number }[] = [];
  const placed = lines.filter((line) => {
    if (line.kind === "navigate") pages++;
    if (line.kind === "open") opens.push({ open: line, page: pages });
    return line.kind !== "open";
  });
  opens.sort((a, b) => count(a.open) - count(b.open));
  for (const [i, { open, page }] of opens.entries()) {
    let passed = 0;
    let at = 0;
    for (; at < placed.length; at++) {
      const line = placed[at] as TakeEvent;
      if (line.frame === open.frame) {
        if (line.kind === "end") break;
        if (passed === page && line.kind === "navigate") break;
        if (passed === page && line.kind === "request" && count(line) > count(open)) break;
      } else if (line.frame > open.frame) break;
      if (line.kind === "navigate") passed++;
    }
    placed.splice(at, 0, { ...open, id: `open-${i + 1}` });
  }
  return placed;
}

export class Take implements Film {
  /** Virtual milliseconds since the first frame. */
  now = 0;
  /** The next frame's number, and the frames taken so far. */
  frame = 0;
  mouse: Point;
  down = false;
  cursor: FrameState["cursor"] = "arrow";
  readonly frames: FrameState[] = [];
  readonly events: TakeEvent[] = [];
  readonly frameHashes: string[] = [];
  screenshotMs = 0;
  /** Set once something in a document the recorder cannot reach was ended at once. */
  untimed = false;
  /** The real time the last frame was taken. */
  shotAt = 0;
  #boundary = 0;
  /** Where an ending has just sent the page, until that navigation is brought in. */
  #hop: string | undefined;
  /** The steps endings have made one after another, with nothing of the tape's in between. */
  #chain: [from: string, to: string][] = [];
  readonly #counts = new Map<string, number>();
  /** Where the page's shared count stood at a request or an `open`, by the line's id. */
  readonly #sent = new Map<string, number>();
  /** How each request that has ended did, and the first frame that shows it, by its id. */
  readonly #ends = new Map<string, { frame: number; end: PageEnd }>();
  readonly page: Page;
  readonly site: Site;
  readonly fps: number;
  readonly folder: string;
  /** The tape's `answerMs`: film time by path and query. */
  readonly answerMs: Readonly<Record<string, number>>;
  readonly navigation: Navigation | undefined;
  /** The file the editor shows. */
  readonly file: string;
  /** Whether page animations run on the film's clock, not each to its end at once. */
  readonly onFilmClock: boolean;
  readonly parts: Parts;
  /** What is waited for now, in words: a step that runs out of time says it. */
  waiting = "the page to load";

  constructor(
    page: Page,
    site: Site,
    fps: number,
    folder: string,
    mouse: Point,
    answerMs: Readonly<Record<string, number>> = {},
    navigation?: Navigation,
    file = "",
    onFilmClock = true,
    parts: Parts = async () => {},
  ) {
    this.parts = parts;
    this.file = file;
    this.onFilmClock = onFilmClock;
    this.navigation = navigation;
    this.answerMs = answerMs;
    this.page = page;
    this.site = site;
    this.fps = fps;
    this.folder = folder;
    this.mouse = mouse;
  }

  get app() {
    // By its place: a page may give its window any name.
    const frame = this.page.mainFrame().childFrames()[0];
    if (!frame) throw new Error("the film's page is gone");
    return frame;
  }

  event(kind: TakeEvent["kind"], detail: object = {}, sent?: number): TakeEvent {
    const n = (this.#counts.get(kind) ?? 0) + 1;
    this.#counts.set(kind, n);
    const event = {
      ...detail,
      id: `${kind}-${n}`,
      t: this.now / 1000,
      frame: this.frame,
      kind,
    };
    this.events.push(event);
    if (sent) this.#sent.set(event.id, sent);
    return event;
  }

  /**
   * Brings in the documents the page has asked for, so that the next frame or input meets the new
   * page. Returns whether there was one. `until` is a load of the rig's own.
   */
  async arrive(until?: Promise<unknown>): Promise<boolean> {
    if (this.navigation) return this.navigation.arrive(until);
    await until;
    return false;
  }

  leaving(method: string, url: string): Leave {
    if (url !== this.#hop) this.#chain = [];
    this.#hop = undefined;
    // Logged before the new page can send anything, and taken back if there is none.
    const event = this.event("navigate", { method, url });
    const left = this.site.leaving();
    return {
      committed: (status, shown) => {
        event.status = status;
        // Only after a redirect: where the viewer is, beside what was asked for.
        if (shown !== undefined && shown !== url) event.shown = shown;
        left();
      },
      stayed: () => {
        this.events.splice(this.events.indexOf(event), 1);
        this.#counts.set("navigate", (this.#counts.get("navigate") as number) - 1);
      },
    };
  }

  /** The tape does something: what endings did before it is no part of what they do after. */
  scripted(): void {
    this.#chain = [];
  }

  /**
   * An ending sends the page on to `to`. Pages that did the same before, with nothing of the
   * tape's since, would go round for ever. With `instant` that is at once, and the first time over
   * is refused; on the film's clock it is time passing, and only a long run of it is.
   */
  #hopping(to: string): void {
    const from = this.navigation?.page() ?? "/";
    const start = this.#chain.findIndex(([a, b]) => a === from && b === to);
    const before = this.#chain.filter(([a, b]) => a === from && b === to).length;
    if (before >= (this.onFilmClock ? LOOPS : 1)) {
      const pages = [...new Set(this.#chain.slice(start).map(([page]) => page))];
      const what =
        pages.length === 1
          ? "this page reloads itself"
          : `the pages of a loop, ${pages.join(", ")}, go on to each other`;
      throw new Error(
        this.onFilmClock
          ? `${what} again and again when an animation or transition ends, ${LOOPS} times with ` +
              `no step of the tape in between; let ${from} stay, or go on from a click or a key. ` +
              "If it is meant to go round, split a long hold: each step starts the count again"
          : `${what} each time an animation or transition ends, which in a take is at once; ` +
              `go on from a timer in ${from} instead`,
      );
    }
    this.#chain.push([from, to]);
    this.#hop = to;
  }

  replaced(url: string): void {
    this.event("navigate", { method: "GET", url });
  }

  opened(url: string, sent: number): void {
    this.event(
      "open",
      { url: url.startsWith(`${ORIGIN}/`) ? url.slice(ORIGIN.length) : url },
      sent,
    );
  }

  async arrived(): Promise<void> {
    // The pointer is where it was: the new document is told, so it hovers what is under it.
    this.cursor = "arrow";
    await this.page.mouse.move(...this.mouse);
  }

  answer(): "released" | "parked" | "busy" {
    const held = this.site.held();
    if (held.length === 0 || this.site.pending() !== held.length) return "busy";
    const next = this.#due(false);
    next?.release();
    return next ? "released" : "parked";
  }

  /** The request logged as `request` has ended: the next frame taken is the first to show it. */
  end(request: string, end: PageEnd): void {
    this.#ends.set(request, { frame: this.frame, end });
  }

  /** A frame's time in seconds, as the log writes it. */
  #seconds(frame: number): number {
    return Math.round((frame * 1000) / this.fps) / 1000;
  }

  /** The logged request of this id, how many frames its answer takes and the frame it is due on. */
  #timing(id: string) {
    const event = this.events.find((e) => e.id === id) as TakeEvent;
    const takes = Math.ceil(((this.answerMs[String(event.url)] ?? 0) * this.fps) / 1000);
    return { event, takes, due: event.frame + takes };
  }

  /**
   * The held answer to give the page now, if one is due. A timed one is due only once the clock
   * stands on its frame. Several due at once go one at a time: by the frame they are due on, then
   * in the order the page sent them. A sandboxed frame's go after the page's, and a web worker's,
   * which carry no number, last and by method, address and body.
   */
  #due(onFrame: boolean): Held | undefined {
    const [first] = this.site
      .held()
      .map((held) => ({ held, ...this.#timing(held.id) }))
      .filter(({ takes, due }) => due <= this.frame && (takes === 0 || onFrame))
      .map(({ held, event, due }) => {
        const [kind, n = 0] = held.mark?.split("-") ?? [];
        const whose = kind === "sent" ? 0 : kind === "apart" ? 1 : 2;
        const sent = [String(event.method), String(event.url), held.request.postData() ?? ""];
        return { held, key: [due, whose, Number(n), ...sent] };
      })
      .sort((a, b) => byKey(a.key, b.key));
    return first?.held;
  }

  /** Why the tape's `answerMs` could not be honoured; undefined when it was. */
  unhonoured(): string | undefined {
    for (const url of Object.keys(this.answerMs).sort()) {
      const name = `answerMs "${url}"`;
      const sent = this.events.filter((e) => e.kind === "request" && e.url === url);
      if (sent.length === 0) {
        return (
          `${name}: the page never sent this request; write the address as events.json does ` +
          "(one sent while the page loads is not logged and cannot be timed)"
        );
      }
      for (const { id } of sent) {
        if (this.site.synchronous(id)) {
          return `${name}: a synchronous XMLHttpRequest cannot wait for the film's clock`;
        }
        const { due } = this.#timing(id);
        if (!this.#ends.has(id) && due >= this.frame) {
          return (
            `${name}: its answer is due at ${this.#seconds(due)} s, after the last frame ` +
            `at ${this.#seconds(this.frame - 1)} s`
          );
        }
      }
    }
    return undefined;
  }

  /**
   * The log as written. The browser announces requests, and answers come, in an order that is not
   * the same from take to take, so the order within a frame comes from what is logged: requests
   * that leave on one frame, and ends a frame shows, are listed by method, address, outcome and
   * status, and numbered in that order. A request is never moved past a `navigate` event: what the
   * old page sent stays before that line, and what the new one sent after it. A frame lists its ends after its other events. A request
   * sent after the last frame, or never heard of again, is open, one frame past the last. A
   * request's time, like an end's, is its frame's.
   */
  log(): TakeEvent[] {
    let pages = 0;
    const requests = this.events
      .flatMap((event) => {
        if (event.kind === "navigate") pages++;
        return event.kind === "request" ? [{ event, page: pages }] : [];
      })
      .map(({ event, page }) => {
        const known = event.frame < this.frame ? this.#ends.get(event.id) : undefined;
        const { frame, end } = known ?? { frame: this.frame, end: { outcome: "open" } };
        const status = "status" in end ? end.status : 0;
        const key = [String(event.method), String(event.url), end.outcome, status];
        return { event, page, frame, end, key, count: this.#sent.get(event.id) ?? 0 };
      })
      // Where the four match, the frame of the end still tells two requests apart, and then the
      // page's count, so that an `open` between two of them falls the same way in every take.
      .sort((a, b) =>
        byKey(
          [a.event.frame, a.page, ...a.key, a.frame, a.count],
          [b.event.frame, b.page, ...b.key, b.frame, b.count],
        ),
      );
    const ends = requests
      .map(({ frame, end, key }, i) => {
        const t = this.#seconds(frame);
        const line = { ...end, request: `request-${i + 1}`, t, frame, kind: "end" as const };
        return { key: [frame, ...key], line };
      })
      .sort((a, b) => byKey(a.key, b.key))
      .map(({ line }, i) => ({ ...line, id: `end-${i + 1}` }));
    let slot = 0;
    const sent = new Map<TakeEvent, number | undefined>();
    const events = this.events.map((event) => {
      if (event.kind !== "request") {
        sent.set(event, this.#sent.get(event.id));
        return event;
      }
      const { event: listed } = requests[slot] as (typeof requests)[number];
      // When the browser announced it is a matter of real time; its frame is not.
      const line = { ...listed, t: this.#seconds(listed.frame), id: `request-${++slot}` };
      sent.set(line, this.#sent.get(listed.id));
      return line;
    });
    // A stable sort: a frame's ends stay in their order, after its other events.
    const lines = [...events, ...ends].sort((a, b) => a.frame - b.frame);
    return placeOpens(lines, sent);
  }

  /**
   * Waits, in real time, until the page has every answer it is due and has read it. `onFrame` says
   * the clock stands on the next frame's time, where a timed answer lands.
   */
  async settle(onFrame = false): Promise<void> {
    // What was typed may hold a language not loaded yet: the editor paints it on the clock's time.
    this.waiting = "the editor to colour what was typed";
    await coloured(this.page, this.file);
    // Animations end once for each frame, when all else has landed.
    let end = onFrame;
    let endedSome = false;
    // A page that came in on this frame is photographed before its animation frames run.
    let arrived = false;
    for (;;) {
      this.waiting = "the page's own scripts, fonts and images";
      // A few turns of the event loop, on a channel the fake clock does not hold.
      const busy = await this.app.evaluate(async () => {
        await (window as unknown as RecorderWindow).__recorder?.turns();
        // A font or an image first used by this frame is waited for, or the frame shows a stand-in.
        // Reading the height lays the page out, which is what asks for a font.
        document.body?.offsetHeight;
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => {})));
        return (window as unknown as { __busy?: number }).__busy;
      });
      // Without it nothing says when the page is quiet, and this would wait for ever.
      if (busy === undefined) throw new Error("the recorder's script did not run in the page");
      // A page on its way to another goes before it is given anything more.
      this.waiting = "a page on its way to load";
      if (await this.arrive()) {
        // A new page's are ended on this frame too, unless an ending is what led to it: two
        // pages that go to each other that way would do so for ever within one frame.
        end = onFrame && !endedSome;
        arrived = true;
        continue;
      }
      // Quiet: all that is still on the way is held here, and the page waits for no more than that.
      const held = this.site.held();
      const app = this.app;
      const inPage = held.filter(
        (h) => h.mark?.startsWith("sent-") && h.request.frame() === app,
      ).length;
      if (busy <= inPage && this.site.pending() === held.length) {
        this.waiting = "a frame inside the page";
        if (end) await this.#endApart();
        const next = this.#due(onFrame);
        if (next) {
          next.release();
          continue;
        }
        if (!onFrame) return;
        this.waiting = "the browser to hand over its hidden parts";
        if (end) await this.parts();
        this.waiting = "the page to run what is due on this frame";
        // One for each paint a screen at 60 a second has made since the last frame.
        const painted = (frame: number) => Math.floor((frame * 60) / this.fps);
        const passes = arrived ? 0 : painted(this.frame) - painted(this.frame - 1);
        const { ended, left } = await this.page.evaluate(
          async ([end, passes]) => {
            const screen = (window as unknown as EndingsWindow).__ends;
            return { ended: await screen?.round(end, passes), left: screen?.left() };
          },
          [end, passes] as const,
        );
        end = false;
        // The page that is leaving is photographed first: it is brought in for the next frame.
        // So no page is passed over whole, however soon its ending sends it on.
        if (left !== undefined) {
          this.#hopping(left);
          await this.page.evaluate(() => (window as unknown as EndingsWindow).__ends?.round(false));
          return;
        }
        // What the page did on hearing of it is waited for like anything else.
        if (!ended) return;
        // What that began in a part no script lists starts on this frame too.
        await this.#hold();
        endedSome = true;
        continue;
      }
      this.waiting = `the page's requests and storage (${busy} busy, ${this.site.pending()} unanswered)`;
      // A blocked request may never be reported finished.
      const blocked = this.site.blocked();
      if (blocked) throw new Error(`blocked a request to ${blocked}`);
      await pause(2);
    }
  }

  async state(): Promise<Pick<FrameState, "focus" | "caret" | "scroll">> {
    const editor = await this.page.evaluate(() => {
      const rig = (window as unknown as { rig: Rig }).rig;
      const box = (document.getElementById("page") as HTMLElement).getBoundingClientRect();
      const focused = rig.focused();
      return {
        focused,
        caret: focused ? rig.caret() : null,
        scroll: rig.scrollTop(),
        page: { x: box.left, y: box.top },
      };
    });
    const app = await this.app.evaluate(pageState);
    const focus = editor.focused ? "editor" : app.focused ? "page" : null;
    const caret = editor.focused
      ? editor.caret
      : app.focused && app.caret
        ? { x: app.caret.x + editor.page.x, y: app.caret.y + editor.page.y, h: app.caret.h }
        : null;
    return {
      focus,
      caret: caret && roundBox(caret),
      scroll: { editor: round(editor.scroll), page: round(app.scroll) },
    };
  }

  /** Ends what runs in the documents the recorder cannot reach (`endings.ts`). */
  async #endApart(): Promise<void> {
    const app = this.app;
    for (const frame of this.page.frames()) {
      if (frame === app || frame === this.page.mainFrame()) continue;
      // The page may take the frame away at any time, and a document that is gone never answers.
      let timer: NodeJS.Timeout | undefined;
      const count = await Promise.race([
        frame.evaluate(() => (window as unknown as EndingsWindow).__apart?.() ?? 0).catch(() => 0),
        new Promise<number>((done) => {
          timer = setTimeout(done, 2000, 0);
        }),
      ]);
      clearTimeout(timer);
      if (count > 0) this.untimed = true;
    }
  }

  async #shoot(): Promise<void> {
    await this.settle(true);
    this.waiting = "the picture of the frame";
    const state = await this.state();
    const started = performance.now();
    // The screenshot's "disabled" would end the page's animations: on the film's clock the rig's
    // own screen alone is treated so.
    if (this.onFilmClock) {
      await this.page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
          else animation.cancel();
        }
      });
    }
    const animations = this.onFilmClock ? "allow" : "disabled";
    const image = await this.page.screenshot({ type: "jpeg", quality: 92, animations });
    this.screenshotMs += performance.now() - started;
    writeFileSync(join(this.folder, `f${String(this.frame).padStart(5, "0")}.jpg`), image);
    this.frameHashes.push(sha256(image));
    this.frames.push({
      f: this.frame,
      t: this.now / 1000,
      mouse: [round(this.mouse[0]), round(this.mouse[1])],
      down: this.down,
      cursor: this.cursor,
      ...state,
    });
    this.shotAt = Date.now();
    this.frame += 1;
    this.#boundary = Math.round((this.frame * 1000) / this.fps);
  }

  /** Moves the page's clock on by `ms`, taking every frame on the way. */
  async advance(ms: number): Promise<void> {
    const target = this.now + Math.round(ms);
    while (this.#boundary <= target) {
      const step = this.#boundary - this.now;
      // Set first, so a request a timer sends on the way is logged at the frame that shows it.
      this.now = this.#boundary;
      if (step > 0) await this.#run(step);
      await this.#shoot();
    }
    const rest = target - this.now;
    if (rest > 0) {
      this.now = target;
      // A document it asks for is brought in by what needs the page next: no frame shows it yet.
      await this.#run(rest);
    }
  }

  async #run(ms: number): Promise<void> {
    this.waiting = "the page's timers to return";
    const clock = () => this.page.clock.runFor(ms);
    await (this.navigation ? this.navigation.run(clock) : clock());
  }

  /** The time to the next frame. */
  async nextFrame(): Promise<void> {
    await this.advance(this.#boundary - this.now);
  }

  /** Runs one input, never so close to a frame that the page's next paint would miss it. */
  async act(input: () => Promise<unknown>): Promise<void> {
    // Before the frame it may take first: a hop that lands there is no part of an earlier run.
    this.scripted();
    if (this.#boundary - this.now < Math.min(17, 500 / this.fps)) await this.nextFrame();
    await this.arrive();
    this.scripted();
    await input();
    await this.arrive();
    // What the input started begins here, not on the next frame: a paint of the browser's own
    // might tell the page of it in between, or might not.
    await this.#hold();
    await this.arrive();
  }

  /** Holds at its start what has begun, what no script lists included. */
  async #hold(): Promise<void> {
    await this.parts();
    await this.page.evaluate(() => (window as unknown as EndingsWindow).__ends?.round(false));
  }
}

/** What `rig/rig.js` puts on `window`. */
export interface Rig {
  saving: Promise<void> | undefined;
  open(file: string, fontSize: number): Promise<void>;
  coloured(): Promise<boolean>;
  plain(): boolean;
  show(fontSize: number): number;
  load(): Promise<void>;
  lines(): number;
  point(line: number, column?: number): Caret;
  box(from: number, to: number): { x: number; y: number; w: number; h: number };
  area(): { x: number; y: number; w: number; h: number };
  focused(): boolean;
  caret(): Caret;
  scrollTop(): number;
  topOfLine(line: number): number;
  setScrollTop(top: number): void;
}
