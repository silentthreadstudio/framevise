/**
 * The start of what is added to a request's `Accept` to tell the worker about it, and taken off
 * before `server.mjs` sees it: `sync` for a synchronous request, which cannot wait for the film's
 * clock; `sent-<n>` for the nth request of the page and the frames that share its origin, in the
 * order sent; `apart-<n>` in a sandboxed frame, which counts its own. `Accept`, because a header of
 * our own would make a request to another origin ask leave first.
 */
export const MARK = "x-capture/";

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
  const done = () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      page.__busy -= 1;
    };
    channel.port2.postMessage(0);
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
