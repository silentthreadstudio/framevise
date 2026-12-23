/**
 * The editor above the page. Monaco loads a language's colouring when text first needs it, in real
 * time, and paints it on the film's clock. So no code is shown until the editor says the languages
 * in it are in.
 */
import type { Page } from "playwright-core";
import type { Rig } from "./take.ts";

/** Real time for a language's file to come from this machine's own disk. */
const LIMIT_MS = 30_000;

/** Waits until the editor can colour all of its text. Returns at once when the text is unchanged. */
export async function coloured(page: Page, file: string, limitMs = LIMIT_MS): Promise<void> {
  const until = Date.now() + limitMs;
  const late = () =>
    new Error(
      `the editor had not coloured ${file} after ${Math.round(limitMs / 1000)} s; reinstall its ` +
        "files with `bun install --cwd workers/capture --frozen-lockfile`",
    );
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
  await page.evaluate(
    ([file, size]) => (window as unknown as { rig: Rig }).rig.open(file, size),
    [file, fontSize] as const,
  );
  await coloured(page, file, limitMs);
  return page.evaluate((size) => (window as unknown as { rig: Rig }).rig.show(size), fontSize);
}
