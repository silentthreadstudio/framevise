/**
 * Added to `Accept` to tell the worker a request is synchronous, so cannot wait for the film's clock.
 * `Accept`, because a header of our own would make a request to another origin ask leave first.
 */
export const SYNC_ACCEPT = "x-capture/sync";

/**
 * Runs in every document before its own scripts, after the fake clock is installed. Playwright
 * sends the function's source to the browser, so it uses nothing from outside itself.
 */
export function prepareDocument([seed, syncAccept]: [number, string]): void {
  // Monaco reads one performance entry per key, and the faked clock keeps none.
  const performance = window.performance;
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

  // Responses the page has asked for and not yet received in full: no frame is taken meanwhile.
  const page = window as unknown as { __busy: number };
  page.__busy = 0;
  const done = () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      page.__busy -= 1;
    };
    channel.port2.postMessage(0);
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    page.__busy += 1;
    try {
      const response = await realFetch(input, init);
      // The whole body first, so the page reads it at once however loaded the machine is.
      await response.clone().arrayBuffer();
      done();
      return response;
    } catch (error) {
      done();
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
    if (synchronous.has(this)) setRequestHeader.call(this, "accept", syncAccept);
    page.__busy += 1;
    this.addEventListener("loadend", done, { once: true });
    return send.call(this, body);
  };
}
