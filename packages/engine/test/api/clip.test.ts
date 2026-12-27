/**
 * The makers' commands on a new film, as a whole engine answers them: what they make, what the lock
 * refuses and what is left of one that was stopped. Drawing is skipped where the browser is absent.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach } from "node:test";
import type { MakeStarted } from "@framevise/spec";
import { probe } from "../../src/media/index.ts";
import { test } from "../helpers/deadline.ts";
import { onGpu, page, real } from "../jobs/page-engine/helpers.ts";
import { refusal, rig } from "../steps/rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig();
  await r.begin();
});
afterEach(() => r.close());

/** What the job a command started came to. */
async function ended({ job }: MakeStarted) {
  for (;;) {
    const now = await r.client.makeWait({ film: r.dir, job });
    if (now.status !== "pending") return now;
  }
}
const at = () => ({ film: r.dir, folder: r.dir });
const picture = (out: string, seconds: number[], from = "tests/a/index.html") =>
  r.client.makePicture({ ...at(), page: from, out, seconds });

/** A page that says its second, with a script that lies beside its folder. */
const PAGE = page("window.draw = (t) => { a.textContent = shown(t); };", {
  body: '<script src="../../shared/shown.js"></script>',
});
const write = () => {
  r.put("tests/a/index.html", PAGE);
  r.put("shared/shown.js", "window.shown = (t) => t.toFixed(2);");
};

test("a page gives a picture, and a strip of several seconds", real, (t) =>
  onGpu(t, async () => {
    write();
    const one = await ended(await picture("tests/a/one.png", [2.5]));
    assert.ok(one.status === "done", JSON.stringify(one));
    assert.deepEqual(one.made, { path: "tests/a/one.png", w: 1080, h: 1920 });
    assert.deepEqual(one.lines, ["tests/a/one.png: second 2.5, 1080 x 1920 pixels."]);
    const strip = await ended(await picture("tests/a/strip.png", [3, 0, 1, 2]));
    assert.ok(strip.status === "done", JSON.stringify(strip));
    assert.match(strip.lines[0] ?? "", /strip of the seconds 3, 0, 1, 2/);
    const { video } = await probe(join(r.dir, "tests/a/strip.png"));
    assert.ok((video?.w ?? 0) > 1500 && (video?.w ?? 0) <= 1560, `${video?.w}`);
    assert.deepEqual(readdirSync(join(r.dir, "tests/a")).sort(), [
      "index.html",
      "one.png",
      "strip.png",
    ]);
  }),
);

test("a page that fails names its second, and leaves no file", real, (t) =>
  onGpu(t, async () => {
    r.put("tests/a/index.html", page("window.draw = (t) => { if (t > 1.2) nothing.here(); };"));
    const made = await ended(await picture("tests/a/one.png", [1, 2]));
    assert.ok(made.status === "failed");
    assert.match(made.message, /^tests\/a\/index\.html: .* at second 2 .*nothing is not defined/);
    assert.ok(!existsSync(join(r.dir, "tests/a/one.png")));
  }),
);

test("files outside the video or of others are refused in a sentence", async () => {
  write();
  assert.match(await refusal(picture("../x.png", [0])), /not in the folder of the video/);
  assert.match(await refusal(picture("shown/x.png", [0])), /what the user was shown/);
  assert.match(
    await refusal(picture("tests/x.jpg", [0])),
    /has to end in \.png: write tests\/x\.png/,
  );
  assert.match(
    await refusal(picture("x.png", [0], "tests/b.html")),
    /There is no page tests\/b\.html/,
  );
});
