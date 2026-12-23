/**
 * A smooth scroll runs on the browser's own clock, which nothing can set: a frame would catch it
 * wherever it had got to. The browser is started without it (`capture.ts`), so every scroll jumps,
 * and this says when a page asked for a smooth one.
 *
 * The function runs in every document before its own scripts. Playwright sends its source to the
 * browser, so it uses nothing from outside itself.
 */
export function prepareScrolls(notice: string): void {
  let told = false;
  const tell = () => {
    if (!told) console.debug(notice);
    told = true;
  };
  for (const owner of [Element.prototype, window] as unknown as Record<string, unknown>[]) {
    for (const name of ["scroll", "scrollTo", "scrollBy", "scrollIntoView"]) {
      const scroll = owner[name] as (...args: unknown[]) => unknown;
      owner[name] = function (this: unknown, ...args: unknown[]) {
        if ((args[0] as ScrollToOptions | undefined)?.behavior === "smooth") tell();
        return scroll.apply(this, args);
      };
    }
  }
  // One the style makes smooth, as after a link to a part of the page, is seen as it happens.
  addEventListener(
    "scroll",
    ({ target }) => {
      const box = target === document ? document.documentElement : (target as Element);
      if (getComputedStyle(box).scrollBehavior === "smooth") tell();
    },
    true,
  );
}
