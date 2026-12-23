/**
 * The editor above the page. Monaco loads a language's colouring when text first needs it, in real
 * time, and paints it on the film's clock. So no code is shown until the editor says the languages
 * in it are in.
 */
import type { Page } from "playwright-core";
import type { Rig } from "./take.ts";

/** Real time for a language's file to come from this machine's own disk. */
const LIMIT_MS = 30_000;
const REINSTALL = "`bun install --cwd workers/capture --frozen-lockfile`";

/** The editor's own files a page did not get, the first of which explains what fails after it. */
const missing = new WeakMap<Page, string[]>();

function watch(page: Page): string[] {
  let files = missing.get(page);
  if (files) return files;
  const lost: string[] = [];
  const note = (url: string) => {
    const at = url.indexOf("/_rig/monaco/");
    if (at >= 0) lost.push(url.slice(at + "/_rig/".length));
  };
  page.on("requestfailed", (request) => note(request.url()));
  page.on("response", (response) => {
    if (response.status() >= 400) note(response.url());
  });
  files = lost;
  missing.set(page, files);
  return files;
}

/** Waits until the editor can colour what it shows. Returns at once when the text is unchanged. */
export async function coloured(page: Page, file: string, limitMs = LIMIT_MS): Promise<void> {
  const lost = watch(page);
  const unread = () =>
    new Error(
      `the editor could not load ${lost[0]}, which colours ${file}; reinstall its files with ` +
        REINSTALL,
    );
  const late = () =>
    lost.length > 0
      ? unread()
      : new Error(
          `the editor had not coloured ${file} after ${Math.round(limitMs / 1000)} s; run the ` +
            "take again when the machine is less busy",
        );
  const until = Date.now() + limitMs;
  let timer: NodeJS.Timeout | undefined;
  const cut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(late()), limitMs);
  });
  try {
    for (;;) {
      const asked = page.evaluate(() => (window as unknown as { rig: Rig }).rig.coloured());
      // It goes on failing after the limit, once the page closes; only the first error is told.
      asked.catch(() => {});
      if (await Promise.race([asked, cut])) return;
      if (Date.now() >= until) throw late();
      await new Promise((done) => setTimeout(done, 2));
    }
  } catch (error) {
    // Monaco's loader rejects with an event that says nothing: the file it lost does.
    throw lost.length > 0 ? unread() : error;
  } finally {
    clearTimeout(timer);
  }
}

/** Shows `file` in the editor, coloured, and returns the height of a capital letter. */
export async function openEditor(
  page: Page,
  file: string,
  fontSize: number,
  limitMs?: number,
): Promise<number> {
  watch(page);
  await page.evaluate(([file, size]) => (window as unknown as { rig: Rig }).rig.open(file, size), [
    file,
    fontSize,
  ] as const);
  await coloured(page, file, limitMs);
  if (await page.evaluate(() => (window as unknown as { rig: Rig }).rig.plain())) {
    process.stderr.write(`${file}: too large for the editor to colour, so it is recorded plain\n`);
  }
  return page.evaluate((size) => (window as unknown as { rig: Rig }).rig.show(size), fontSize);
}
