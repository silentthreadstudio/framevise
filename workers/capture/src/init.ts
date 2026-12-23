/**
 * The start of what is added to a request's `Accept` to tell the worker about it, and taken off
 * before `server.mjs` sees it: `sync` for a synchronous request, which cannot wait for the film's
 * clock; `sent-<n>` for the nth request of the page and the frames that share its origin, in the
 * order sent; `apart-<n>` in a sandboxed frame, which counts its own. `Accept`, because a header of
 * our own would make a request to another origin ask leave first.
 */
export const MARK = "x-capture/";

/** The page's clock as the driver puts it in every document, and the last run of it. */
export interface ClockWindow {
  __pwClock?: {
    controller: {
      runFor(ms: number): Promise<unknown>;
      /** What the page's `Date` reads, and its `performance.now()`. */
      now(): number;
      performanceNow(): number;
    };
  };
  __running?: Promise<unknown>;
}

/**
 * What the recorder reads and waits with in a document, taken before the page's scripts run: a page
 * may replace `performance.now` or `MessageChannel` with its own, and the take's time and its waits
 * must not come from those.
 */
export interface Recorder {
  /** The page's `performance.now()`, on the film's clock. */
  now(): number;
  /** Lets the tasks the page has queued run: three message tasks, one after another. */
  turns(): Promise<void>;
}

export interface RecorderWindow {
  __recorder?: Recorder;
}

/**
 * Runs in every document before its own scripts, after the fake clock is installed. Playwright
 * sends the function's source to the browser, so it uses nothing from outside itself.
 */
export function prepareDocument([seed, marker]: [number, string]): void {
  // Monaco reads one performance entry per key, and the faked clock keeps none.
  const performance = window.performance;
  // A document applies the clock calls made before it at its first reading of the clock, which
  // `timeOrigin` is not: read before that, it is -1. The calls made later are applied in turn.
  performance.now();
  const entries = performance.getEntriesByName?.bind(performance);
  performance.getEntriesByName = (name, type) => {
    const found = entries?.(name, type);
    return found?.length ? found : [{ duration: 0 } as PerformanceEntry];
  };
  for (const name of ["mark", "measure", "clearMarks", "clearMeasures"] as const) {
    (performance as unknown as Record<string, unknown>)[name] ??= () => {};
  }

  const clock = window as unknown as ClockWindow;
  const controller = clock.__pwClock?.controller;
  const Channel = window.MessageChannel;
  const turn = (then: () => void) => {
    const channel = new Channel();
    channel.port1.onmessage = then;
    channel.port2.postMessage(0);
  };
  const recorder: Recorder = {
    // Not through `performance.now`, which is behind between two frames (`frames.ts`).
    now: controller?.performanceNow.bind(controller) ?? performance.now.bind(performance),
    async turns() {
      for (let i = 0; i < 3; i++) await new Promise<void>(turn);
    },
  };
  // Not listed, and a write is dropped without a word: a page cannot put its own in its place,
  // and one in strict mode does not throw for trying.
  const own = Object.freeze(recorder);
  Object.defineProperty(window, "__recorder", { get: () => own, set: () => {} });

  // The driver moves this clock by a call that it gives up, or never makes, when the page asks for
  // another document on the way. The run is kept here, so that the recorder can see it through.
  if (controller) {
    const run = controller.runFor.bind(controller);
    controller.runFor = (ms) => {
      clock.__running = run(ms);
      return clock.__running;
    };
  }

  // A script's new window is not recorded, so none is opened: the page is told what a blocked popup
  // tells it, and the rig's screen is told the address for the log.
  if (window.parent !== window) {
    const { open } = window;
    // Whether a frame of the page has this name. Only its frame elements are asked: `in
    // window.frames` also finds `print`, `status` and every other property of the window.
    const framed = (within: Window, name: string): boolean => {
      try {
        const frames = within.document.querySelectorAll<HTMLIFrameElement>("iframe, frame");
        return Array.from(frames).some((element) => {
          const inner = element.contentWindow;
          if (!inner) return false;
          let own = element.getAttribute("name");
          try {
            own = inner.name;
          } catch {
            // Another origin: the element's attribute is what there is to go by.
          }
          return own === name || framed(inner, name);
        });
      } catch {
        return false;
      }
    };
    window.open = (url, target, features) => {
      const name = String(target ?? "");
      // The film's page is the frame under the rig's screen.
      let film: Window = window;
      while (film.parent !== window.top) film = film.parent;
      const here =
        ["_self", "_parent", "_top"].includes(name) ||
        (name !== "" && (name === window.name || framed(film, name) || framed(window, name)));
      if (here) return open.call(window, url, target, features);
      try {
        const { href, protocol } = new URL(String(url ?? ""), document.baseURI);
        const screen = window.top as unknown as { __opened?: [string, number][]; __sent?: number };
        if (url && /^https?:$/.test(protocol)) {
          screen.__opened ??= [];
          // Counted with the page's requests, so the log can tell which came first.
          screen.__sent = (screen.__sent ?? 0) + 1;
          screen.__opened.push([href, screen.__sent]);
        }
      } catch {
        // An address the browser cannot read opens nothing either.
      }
      return null;
    };
  }

  // The same numbers on every take.
  let state = seed | 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Responses the page has asked for and not yet received in full: no frame is taken meanwhile. It
  // counts the requests that carry a mark, so the worker can tell which of its own the page awaits.
  const page = window as unknown as { __busy: number };
  page.__busy = 0;
  const done = () =>
    turn(() => {
      page.__busy -= 1;
    });

  // IndexedDB answers in real time, and a page often goes on, to another document even, once it
  // has. The recorder waits, after each input and before each frame, until no database is being
  // opened and no transaction of the page's own is unfinished.
  const stored = window as unknown as { __storing?: number };
  const until = (target: EventTarget, events: string[]) => {
    stored.__storing = (stored.__storing ?? 0) + 1;
    let waiting = true;
    const over = () => {
      if (!waiting) return;
      waiting = false;
      // In a task of its own, after the page's handlers for the same event have run.
      turn(() => {
        stored.__storing = (stored.__storing as number) - 1;
      });
    };
    for (const event of events) target.addEventListener(event, over);
  };
  const { open: openDatabase, deleteDatabase } = IDBFactory.prototype;
  IDBFactory.prototype.open = function (this: IDBFactory, ...args) {
    const request = openDatabase.apply(this, args);
    until(request, ["success", "error", "blocked"]);
    return request;
  };
  IDBFactory.prototype.deleteDatabase = function (this: IDBFactory, ...args) {
    const request = deleteDatabase.apply(this, args);
    until(request, ["success", "error", "blocked"]);
    return request;
  };
  const { transaction } = IDBDatabase.prototype;
  IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args) {
    const made = transaction.apply(this, args);
    until(made, ["complete", "abort"]);
    return made;
  };

  // One count for every document that can reach the top one, so a frame's requests are in it too.
  let counter = window as unknown as { __sent?: number };
  let apart = false;
  try {
    void (window.top as Window).document;
    counter = window.top as unknown as typeof counter;
  } catch {
    apart = true;
  }
  const next = () => {
    counter.__sent = (counter.__sent ?? 0) + 1;
    return `${marker}${apart ? "apart" : "sent"}-${counter.__sent}`;
  };

  // The browser's own, kept from whatever the page puts in their place.
  const realFetch = window.fetch.bind(window);
  const Ask = window.Request;
  const headersOf = Object.getOwnPropertyDescriptor(Ask.prototype, "headers")?.get as (
    this: Request,
  ) => Headers;
  const { append, get } = Headers.prototype;
  const numbered = (...args: Parameters<typeof fetch>) => {
    try {
      const request = new Ask(...args);
      const mark = next();
      const headers = headersOf.call(request);
      const accept = get.call(headers, "accept") ?? "";
      // Past 128 characters another origin would be asked leave first.
      if (!apart || accept.length + mark.length + 2 <= 128) append.call(headers, "accept", mark);
      const marked = get.call(headers, "accept")?.endsWith(mark) === true;
      return { send: () => realFetch(request), counted: marked ? 1 : 0 };
    } catch {
      // A call the browser refuses is left to it, to say why in its own words.
      return { send: () => realFetch(...args), counted: 0 };
    }
  };
  window.fetch = async (input, init) => {
    const { send, counted } = numbered(input, init);
    page.__busy += counted;
    const read = () => {
      if (counted) done();
    };
    try {
      const response = await send();
      // The whole body first, so the page reads it at once however loaded the machine is.
      await response.clone().arrayBuffer();
      read();
      return response;
    } catch (error) {
      read();
      throw error;
    }
  };

  // A synchronous request holds the page's thread, so it is told apart and never held back.
  const synchronous = new WeakSet<XMLHttpRequest>();
  const { open, send, setRequestHeader } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    open.apply(this, args as Parameters<typeof open>);
    if (args.length > 2 && !args[2]) synchronous.add(this);
    else synchronous.delete(this);
  } as typeof open;
  XMLHttpRequest.prototype.send = function (body) {
    const sync = synchronous.has(this);
    let counted = false;
    // In a sandboxed frame what `Accept` already holds is not known, so none is added to.
    if (sync || !apart) {
      try {
        setRequestHeader.call(this, "accept", sync ? `${marker}sync` : next());
        counted = true;
      } catch {
        // Not open, or already sent: `send` says so below.
      }
    }
    if (counted) {
      page.__busy += 1;
      this.addEventListener("loadend", done, { once: true });
    }
    return send.call(this, body);
  };
}
