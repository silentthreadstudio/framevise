/**
 * Pictures of a page drawn one after another, those among them that are not kept: a page that
 * remembers what it drew says in `window.film.before` how long it has to run before a second.
 */
import { type OpenPage, PageStopped, secondOf } from "./browser.ts";
import { TELL } from "./in-page.ts";

/**
 * How to wait for the pictures `[first, end)` that are drawn: the browser is told which one
 * is begun, so that a stop can name it and each has the whole limit for itself.
 */
export async function drawing(browser: OpenPage, fps: number) {
  await browser.send("Runtime.addBinding", { name: TELL });
  let next = 0;
  let last = 0;
  const now = (picture: number) => {
    browser.at = `at ${secondOf(picture / fps)}`;
  };
  browser.begun = (picture) => {
    // Any script of the page can tell this too, so only the picture that comes next counts,
    // and only of those asked for.
    if (picture !== next || picture >= last) return false;
    next++;
    now(picture);
    return true;
  };
  return <T>(first: number, end: number, drawn: () => Promise<T>): Promise<T> => {
    next = first;
    last = end;
    now(first);
    return browser.within(drawn(), browser.still("window.draw"));
  };
}

/**
 * How many pictures a page that remembers what it drew wants drawn before any that is kept; `where`
 * asks the page for it.
 */
export async function runUp(
  browser: OpenPage,
  fps: number,
  where = "window.film?.before ?? 0",
): Promise<number> {
  const asked = browser.ask(where);
  const before = await browser.within(asked, browser.still("window.film"));
  if (typeof before === "number" && before >= 0) return Math.ceil(before * fps);
  throw new PageStopped(
    "the page's window.film.before is no number of seconds: write how long the page has to run " +
      "before a scene, such as window.film = { before: 2 }",
  );
}
