/**
 * Pages the browser puts up itself in place of one it cannot show. The headless browser leaves them
 * blank, so a take that went on would be a film of nothing: each stops it, by address.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { app, click, html, link, record, server, skip } from "./pages.ts";

const LOOP = `if (pathname === "/a") return new Response(null, { status: 302, headers: { location: "/b" } });
  if (pathname === "/b") return new Response(null, { status: 302, headers: { location: "/a" } });`;

const refused = (files: Record<string, string>, message: string, steps = click("#go")) =>
  assert.rejects(record(app(files), steps), { message });

const looped = (step: string) =>
  `${step}: the browser could not show /b, sent there from /a: it redirected too many times; make ` +
  "its redirects end at a page";

const framed =
  ": the browser could not show /a: it does not allow itself to be shown in a frame, and a take " +
  "shows the page in one; remove X-Frame-Options and frame-ancestors from its answer";

describe("a page the browser cannot show stops the take", { skip }, () => {
  test("a redirect loop behind a link", async () => {
    await refused(
      { "index.html": html(link("/a")), "server.mjs": server(LOOP) },
      looped("step 3 (click)"),
    );
  });

  test("a redirect loop behind a posted form", async () => {
    const form = `<form method="post" action="/a"><button id="go">log in</button></form>`;
    await refused(
      { "index.html": html(form), "server.mjs": server(LOOP) },
      looped("step 3 (click)"),
    );
  });

  test("a redirect loop on the first page", async () => {
    await refused(
      { "index.html": html(`<script>location.replace("/a")</script>`), "server.mjs": server(LOOP) },
      looped("load"),
    );
  });

  for (const [name, header] of [
    ["X-Frame-Options", `"x-frame-options": "DENY"`],
    ["frame-ancestors", `"content-security-policy": "frame-ancestors 'none'"`],
  ] as const) {
    test(`a page that ${name} keeps out of a frame`, async () => {
      const routes = `if (pathname === "/a") return html("<h1>hi</h1>", 200, { ${header} });`;
      await refused(
        { "index.html": html(link("/a")), "server.mjs": server(routes) },
        `step 3 (click)${framed}`,
      );
    });
  }

  test("any other error page, here a redirect the browser does not follow", async () => {
    const routes = `if (pathname === "/a") return new Response(null, { status: 302, headers: { location: "data:text/html,a" } });`;
    await refused(
      { "index.html": html(link("/a")), "server.mjs": server(routes) },
      "step 3 (click): the browser could not show /a: it failed with net::ERR_UNSAFE_REDIRECT; " +
        "open it in a browser and fix what app/ answers there",
    );
  });
});

describe("a page reached through a redirect", { skip }, () => {
  const HOME = `if (pathname === "/logout") return new Response(null, { status: 302, headers: { location: "/home?out" } });
  if (pathname === "/home") return html("<h1>home</h1>");
  if (pathname === "/plain") return html("<h1>plain</h1>");`;

  const logged = async (body: string) => {
    const run = await record(
      app({ "index.html": html(body), "server.mjs": server(HOME) }),
      click("#go"),
    );
    return run.events.filter((e) => e.kind === "navigate").map((e) => [e.url, e.shown]);
  };

  test("is logged as the page shown, beside the address asked for", async () => {
    assert.deepEqual(await logged(link("/logout")), [["/logout", "/home?out"]]);
  });

  test("and one reached directly has no second address", async () => {
    assert.deepEqual(await logged(link("/plain")), [["/plain", undefined]]);
  });

  test("on the first load has one line, from the address the take opened", async () => {
    const script = `<script>location.replace("/logout")</script>`;
    const files = { "index.html": html(script), "server.mjs": server(HOME) };
    const run = await record(app(files), []);
    const lines = run.events.filter((e) => e.kind === "navigate");
    assert.deepEqual(
      lines.map((e) => [e.url, e.shown, e.status, e.frame]),
      [["/", "/home?out", 200, 0]],
    );
  });
});
