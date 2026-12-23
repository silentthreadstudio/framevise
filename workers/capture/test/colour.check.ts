/** The code has its final colours when it is shown, however late a language's file arrives. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright-core";
import { coloured, openEditor } from "../src/editor.ts";
import { type Gate, openGate } from "../src/gate.ts";
import { MARK, prepareDocument } from "../src/init.ts";
import { ORIGIN, serve } from "../src/site.ts";
import { skip } from "./pages.ts";

const scratch = mkdtempSync(join(tmpdir(), "capture-colour-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Each file holds what its name says, and what is inside it where the language holds another. */
const FILES: Record<string, string> = {
  "a.html": `<style>\n  p { color: red }\n</style>\n<script>\n  const a = "x"; // n\n</script>\n`,
  "a.md": '# Title\n\n```js\nconst a = "x";\n```\n\n```python\ndef f(): return 42\n```\n',
  "a.ts": 'const a: string = "x"; // n\n',
  "a.json": '{"a": 1, "b": "two"}\n',
};

/** The files Monaco loads a language from, each one made to arrive late. */
const LATE =
  /\/_rig\/monaco\/vs\/(html|css|javascript|typescript|python|markdown|jsonMode)-[^/]*\.js$/;

describe("the editor's colours", { skip }, () => {
  let browser: Browser;
  before(async () => {
    browser = await chromium.launch();
  });
  const gates: Gate[] = [];
  after(async () => {
    await browser.close();
    for (const gate of gates) gate.close();
  });

  /** The editor over `file` on a clock that stands still, as in a take. */
  async function open(file: string, text: string, late: number) {
    const app = mkdtempSync(join(scratch, "app-"));
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, file), text);
    const gate = await openGate();
    gates.push(gate);
    const context = await browser.newContext();
    await serve(context, app, file, gate, {
      onCall: () => undefined,
      onEnd: () => {},
      onSave: () => {},
    });
    await context.route(LATE, async (route) => {
      await new Promise((done) => setTimeout(done, late));
      await route.fallback();
    });
    const page = await context.newPage();
    await page.clock.pauseAt(0);
    await context.addInitScript(prepareDocument, [1, MARK] as [number, string]);
    await page.goto(`${ORIGIN}/_rig/screen.html`);
    await openEditor(page, file, 29);
    // The first paint is on the page's clock, as the load of a take gives it.
    await page.clock.runFor(100);
    return page;
  }

  /** The colour of every piece of text on show. */
  const colours = (page: Page) =>
    page.locator(".view-line").evaluateAll((lines) =>
      lines
        .map((line) => ({
          top: Number.parseFloat((line as HTMLElement).style.top),
          spans: [...line.querySelectorAll("span span")].map(
            (span) => `${span.textContent}=${getComputedStyle(span).color}`,
          ),
        }))
        .sort((a, b) => a.top - b.top),
    );

  for (const [file, text] of Object.entries(FILES)) {
    test(`${file} opens in its final colours`, async () => {
      const late = await open(file, text, 500);
      const shown = await colours(late);
      // The same file with nothing late, after the editor has had every turn it asks for.
      const early = await open(file, text, 0);
      await new Promise((done) => setTimeout(done, 1000));
      await early.clock.runFor(1000);
      const final = await colours(early);
      assert.ok(new Set(JSON.stringify(final).match(/rgb\([^)]*\)/g)).size > 2, "no colours");
      assert.deepEqual(shown, final);
    });
  }

  test("a language typed into the file is coloured before the clock moves on", async () => {
    const page = await open("a.md", "text\n", 500);
    await page.locator(".view-line").first().click();
    await page.keyboard.press("End");
    for (const line of ["", "```python", "def f(): return 42"]) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(line);
    }
    await coloured(page, "a.md");
    await page.clock.runFor(100);
    const shown = await colours(page);
    const keyword = shown.flatMap((line) => line.spans).find((span) => span.startsWith("def="));
    assert.equal(keyword, "def=rgb(199, 146, 234)");
  });

  test("a language that never arrives fails by name", async () => {
    const app = mkdtempSync(join(scratch, "app-"));
    writeFileSync(join(app, "a.ts"), "const a = 1;\n");
    const gate = await openGate();
    gates.push(gate);
    const context = await browser.newContext();
    await serve(context, app, "a.ts", gate, {
      onCall: () => undefined,
      onEnd: () => {},
      onSave: () => {},
    });
    await context.route(LATE, () => new Promise(() => {}));
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/_rig/screen.html`);
    await assert.rejects(
      openEditor(page, "a.ts", 29, 1000),
      /^Error: the editor had not coloured a\.ts after 1 s; reinstall /,
    );
    await context.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  });
});
