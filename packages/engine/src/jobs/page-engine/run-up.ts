/**
 * Pictures of a page drawn one after another, those among them that are not kept: a page that
 * remembers what it drew says in `window.film.before` how long it has to run before a second.
 */
import { type OpenPage, PageStopped, secondOf } from "./browser.ts";
import { TELL } from "./in-page.ts";

/**
 * How to wait for pictures that are drawn, from the first of them on: the browser is told which one
 * is begun, so that a stop can name it and each has the whole limit for itself.
 */
export async function drawing(browser: OpenPage, fps: number) {
  await browser.send("Runtime.addBinding", { name: TELL });
  let next = 0;
  const now = (picture: number) => {
    browser.at = `at ${secondOf(picture / fps)}`;
  };
  browser.begun = (picture) => {
    // Any script of the page can tell this too, so only the picture that comes next counts.
    if (picture !== next) return false;
    next++;
    now(picture);
    return true;
  };
  return <T>(first: number, drawn: () => Promise<T>): Promise<T> => {
    next = first;
    now(first);
    return browser.within(drawn(), browser.still("window.draw"));
  };
}

/** How many pictures a page that remembers what it drew wants drawn before any that is kept. */
export async function runUp(browser: OpenPage, fps: number): Promise<number> {
  const before = await browser.ask("window.film?.before ?? 0");
  if (typeof before === "number" && before >= 0) return Math.ceil(before * fps);
  throw new PageStopped(
    "the page's window.film.before is no number of seconds: write how long the page has to run " +
      "before a scene, such as window.film = { before: 2 }",
  );
}
