/**
 * Runs in every document before its own scripts, after the fake clock is installed. Playwright
 * sends the function's source to the browser, so it uses nothing from outside itself.
 */
export function prepareDocument({ seed, sentHeader }: { seed: number; sentHeader: string }): void {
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
  // The browser announces requests in an order of its own, so each says when the page sent it.
  // The count is the top document's: a page that reloads goes on from where it was.
  const counter = (window.top ?? window) as unknown as { __sent?: number };
  const nextSent = () => {
    counter.__sent = (counter.__sent ?? 0) + 1;
    return String(counter.__sent);
  };

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    page.__busy += 1;
    try {
      // What `fetch` itself makes of its arguments, before the header is added.
      const request = new Request(input, init);
      request.headers.set(sentHeader, nextSent());
      const response = await realFetch(request);
      // The whole body first, so the page reads it at once however loaded the machine is.
      await response.clone().arrayBuffer();
      done();
      return response;
    } catch (error) {
      done();
      throw error;
    }
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    page.__busy += 1;
    this.addEventListener("loadend", done, { once: true });
    try {
      this.setRequestHeader(sentHeader, nextSent());
    } catch {
      // Not open, or already sent: `send` says so itself.
    }
    return send.call(this, body);
  };
}
