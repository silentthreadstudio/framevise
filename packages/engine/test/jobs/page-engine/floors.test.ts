/**
 * The text floors on films whose pages framevise draws, through `runChecks` as a command asks it,
 * with the real browser. Each film's video is made here from its own page, since framevise makes
 * none for such a film yet. Skipped where the browser is absent, so look that it ran.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { runChecks } from "../../../src/checks/run.ts";
import { readFilm } from "../../../src/film/index.ts";
import { test } from "../../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../../media/fixtures.ts";
import { draw, onChip, onGpu, page, real, VERSION } from "./helpers.ts";

const tmp = scratch("fv-page-floors-");
after(tmp.cleanup);

/** The side of the frame, whose floor is 40 px of capital. */
const SIDE = 1080;

const line = (px: number) => page("window.draw = () => {};", { css: `#a { font-size: ${px}px }` });

/** Small letters on a canvas; the page leaves them out when asked where it `leaves` them. */
const canvas = (names: boolean, leaves: boolean) =>
  page(
    `const g = document.querySelector("canvas").getContext("2d");
a.remove();
window.draw = (t, { text }) => {
  g.clearRect(0, 0, 600, 200);
  g.fillStyle = "#fff";
  g.font = "20px Arial";
  if (text || !${leaves}) g.fillText("Canvas Words", 40, 100);
};
${names ? 'window.texts = () => [{ text: "Canvas Words", x: 40, y: 80, w: 130, h: 26 }];' : ""}`,
    { body: '<canvas width="600" height="200"></canvas>' },
  );

/** A film of one scene of two seconds, and the video of its page. */
async function filmOf(html: string): Promise<string> {
  const [drawn] = await draw(tmp.dir, { "index.html": html }, { w: SIDE, h: SIDE });
  assert.ok(drawn && "png" in drawn, JSON.stringify(drawn));
  const dir = join(tmp.dir, `film-${++films}`);
  const put = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const film = beatFilm({ open: 2 }, { "1x1": smallFormat(SIDE, SIDE) });
  put("film.json", JSON.stringify({ ...film, runners: { page: VERSION } }));
  put("timeline/words.json", "[]");
  const roots = { "1x1": "beats/open/index.html" };
  put(
    "beats/open/beat.json",
    JSON.stringify({ id: "open", triggers: {}, cues: {}, sfx: [], roots }),
  );
  put("beats/open/index.html", html);
  put("drawn.png", drawn.png);
  put("film/renders/x", "");
  await ffmpeg([
    ...["-loop", "1", "-framerate", "30", "-i", join(dir, "drawn.png"), "-t", "2"],
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
    join(dir, `film/renders/${film.id}-1x1.mp4`),
  ]);
  return dir;
}
let films = 0;

describe("the text floors on a page framevise draws", () => {
  for (const [name, html, ok, says] of [
    ["a line that is too small fails, by its words", line(20), false, /^"start": .*px cap/],
    ["a line that is large enough passes", line(60), true, /text line/],
    [
      "letters of a canvas that the page names and leaves out fail, by their words",
      canvas(true, true),
      false,
      /^"Canvas Words": .*px cap/,
    ],
    ["letters of a canvas alone are a doubt", canvas(false, false), null, /a canvas stands there/],
    [
      "naming them alone is one as well, and no pass",
      canvas(true, false),
      null,
      /a canvas stands there/,
    ],
  ] as const) {
    // Without a chip of its own a machine draws the letters of a canvas otherwise the second time.
    test(name, ok === null ? onChip : real, (t) =>
      onGpu(t, async () => {
        const folder = readFilm(await filmOf(html));
        const [report] = await runChecks(folder, ["floors"], { origin: async () => ({}) });
        const said = JSON.stringify(report?.findings);
        // The first finding is of the letters; a doubt keeps the check from passing.
        assert.deepEqual([report?.findings[0]?.ok, report?.ok], [ok, ok === true], said);
        assert.match(report?.findings[0]?.message ?? "", says, said);
      }),
    );
  }
});
