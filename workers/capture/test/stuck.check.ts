/** A take that runs out of time says what did not come back: the page's doing, or `server.mjs`'s. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { app, click, html, link, record, server, skip } from "./pages.ts";

const limitMs = 6000;
/**
 * For a take that must get as far as the click. The load before it has the same limit, and beside
 * the other files the editor alone can take longer than 6 s.
 */
const toClickMs = 20_000;

/** The message of a take that runs out of time. */
async function overrun(files: Record<string, string>) {
  const error = await record(app(files), click("#go"), { limitMs: toClickMs }).then(
    () => assert.fail("the take ran to its end"),
    (error: Error) => error.message,
  );
  assert.match(error, /^step 3 \(click\): ran past its limit of 20000 ms: /);
  return error;
}

const button = (script: string) =>
  `<button id="go">go</button><script>go.onclick = () => { ${script} };</script>`;

describe("a take that runs out of time", { skip, concurrency: 3 }, () => {
  test("blames a page that reloads for ever, by name", async () => {
    const error = await overrun({
      "index.html": html(link("two.html")),
      "two.html": html(`<p>x</p><script>onload = () => location.reload()</script>`),
    });
    assert.match(
      error,
      /the page at \/two\.html never came to rest; look in app\/.*was waiting for /,
    );
    assert.doesNotMatch(error, /server\.mjs/);
  });

  test("blames a page that asks again on every answer", async () => {
    const error = await overrun({
      "index.html": html(button(`const again = () => fetch("/x").then(again); again()`)),
      "server.mjs": server(""),
    });
    assert.match(error, /the page at \/ never came to rest; look in app\/.*was waiting for /);
    assert.doesNotMatch(error, /server\.mjs/);
  });

  test("names server.mjs when it is what does not answer", async () => {
    const error = await overrun({
      "index.html": html(button(`fetch("/x")`)),
      "server.mjs": server(`if (pathname === "/x") await new Promise(() => {});`),
    });
    assert.match(
      error,
      /still waiting for http:\/\/capture\.localhost\/x \(server\.mjs has not answered it\)$/,
    );
  });

  test("says a step still recording did not finish in its time, not that the page is at fault", async () => {
    const folder = app({ "index.html": html("x") });
    await assert.rejects(record(folder, [{ do: "hold", ms: 600_000 }], { limitMs }), {
      message:
        "step 2 (hold): did not finish in its time: it was still taking frames at 6000 ms, the " +
        "tape's limitMs; raise limitMs",
    });
  });
});
