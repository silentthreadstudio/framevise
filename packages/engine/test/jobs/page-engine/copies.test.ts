/** What draws the page copies of a film, told by what the film pins, and how a stopped page is said. */
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { Film } from "@framevise/spec";
import { pageCopiesOf } from "../../../src/jobs/page-copies.ts";
import { filmBorder } from "../../../src/jobs/page-copy.ts";
import type { Exec } from "../../../src/media/exec.ts";
import { test } from "../../helpers/deadline.ts";
import { beatFilm, scratch, smallFormat } from "../../media/fixtures.ts";
import { CHROME, onGpu, page, project, real, SIZE, VERSION } from "./helpers.ts";

const tmp = scratch("fv-page-copies-");
after(tmp.cleanup);

const film = (runners: Film["runners"]): Film => ({
  ...beatFilm({ open: 2 }, { "16x9": smallFormat(SIZE.w, SIZE.h) }),
  runners,
});

/** The copies of the one page `html`, whose scene is `scene`, in a folder that `make` completes. */
function copiesOf(
  html: string,
  runners: Film["runners"],
  scene = {},
  make: (dir: string) => void = () => {},
) {
  const dir = project(tmp.dir, { "index.html": html });
  make(dir);
  const border = filmBorder(dir);
  const at = (frame: number) => ({
    ...{ film: border, project: dir, composition: "index.html", frame },
    scene: { name: "open", ...scene },
  });
  return pageCopiesOf(film(runners), "16x9", at);
}

describe("the pages of a film are drawn by what it pins", () => {
  /** A page that holds what both kinds hold, so that its content tells nothing. */
  const BOTH = page("window.draw = () => {}; window.__timelines = {};", {
    body: '<div data-composition-id="main" data-width="320" data-height="240"></div>',
  });

  for (const [name, runners, program] of [
    ["HyperFrames", { hyperframes: "0.10.52" }, ["bunx", "hyperframes@0.10.52", "snapshot"]],
    ["framevise's own browser", { page: VERSION }, [CHROME, "--headless"]],
  ] as const) {
    test(`by ${name}, whatever the page holds`, real, async () => {
      const started: (readonly string[])[] = [];
      const exec: Exec = async (argv) => {
        started.push(argv);
        return { code: 1, signal: null, stderr: "not here" };
      };
      const [copy] = await copiesOf(BOTH, runners)("none", [0], exec);
      assert.ok(copy && "why" in copy, "nothing was there to draw it");
      assert.ok(started.length > 0);
      for (const argv of started) assert.deepEqual(argv.slice(0, program.length), program);
    });
  }
});

describe("a page framevise could not draw", () => {
  const LATE = page("window.draw = (t) => { if (t > 1.2) nothing.here(); };");
  const SAYS =
    "the page's script failed at second 1.5 (index.html, line 8): ReferenceError: nothing is " +
    "not defined. Mend the script";

  test("is said whole, with the scene whose second it is", real, (t) =>
    onGpu(t, async () => {
      const copies = await copiesOf(LATE, { page: VERSION })("none", [0, 45]);
      const why = `its page could not be drawn again (scene open: ${SAYS})`;
      assert.deepEqual(copies, [{ why }, { why }]);
    }),
  );

  test("names no scene where the second is the film's", real, (t) =>
    onGpu(t, async () => {
      const [copy] = await copiesOf(LATE, { page: VERSION }, { ofFilm: true })("none", [45]);
      assert.deepEqual(copy, { why: `its page could not be drawn again (${SAYS})` });
    }),
  );

  test("says of a file it asks for that it was left out as a link", real, (t) =>
    onGpu(t, async () => {
      writeFileSync(join(tmp.dir, "outside.txt"), "not the film's");
      const html = page("window.draw = async () => { await fetch('linked.txt'); };");
      const link = (dir: string) =>
        symlinkSync(join(tmp.dir, "outside.txt"), join(dir, "linked.txt"));
      const [copy] = await copiesOf(html, { page: VERSION }, {}, link)("none", [0]);
      assert.match(
        copy && "why" in copy ? copy.why : "",
        /the page asks for linked\.txt at second 0, which is not in the film: .*; linked\.txt is a link that leads outside the film, so it is left out/,
      );
    }),
  );

  test("since its version is a later one says what to do", async () => {
    const [copy] = await copiesOf(LATE, { page: "9.0.0" })("none", [0]);
    assert.match(
      copy && "why" in copy ? copy.why : "",
      /does not know pages of version 9\.0\.0: update framevise\)$/,
    );
  });
});
