/** What is seen of a film: how calm its corners are, and the words another program finds in it. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filmFacts } from "../../src/mark/film.ts";
import { lookThrough } from "../../src/mark/look.ts";
import { placeOf } from "../../src/mark/places.ts";
import { localExec } from "../../src/media/exec.ts";
import { test } from "../helpers/deadline.ts";

test("the calm corner is found, and words count only where they can be read", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fv-look-")));
  try {
    const file = join(dir, "film.mp4");
    // Noise everywhere but at the right, and there it is bright below.
    const picture =
      "color=black:s=640x360:r=10:d=4,noise=alls=80:allf=t,drawbox=x=320:y=0:w=320:h=360:c=black:t=fill," +
      "drawbox=x=320:y=180:w=320:h=180:c=white:t=fill";
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", picture, "-crf", "12", file]);
    const film = await filmFacts(file, localExec);
    assert.deepEqual([film.w, film.h, film.frames, film.seconds], [640, 360, 40, 4]);
    const look = (program: string) =>
      lookThrough(film, mkdtempSync(join(dir, "s-")), localExec, () => {}, program);

    const none = await look(join(dir, "none"));
    assert.equal(none.read, false);
    const { "top-left": noisy, "top-right": dark, "bottom-right": bright } = none.corners.name;
    assert.ok(
      noisy.busy > 5 && dark.busy < 1 && bright.busy < 1,
      JSON.stringify(none.corners.name),
    );
    assert.ok(dark.light < 0.1 && bright.light > 0.9);

    // One that finds a word at the top right in each picture.
    const finds = join(dir, "finds");
    const script = '#!/bin/sh\nfor p in "$1"/*.jpg; do echo "[[0.8,0,1,0.2]]"; done\n';
    writeFileSync(finds, script, { mode: 0o755 });
    const seen = await look(finds);
    assert.deepEqual([seen.read, seen.things.length], [true, 8]);
    assert.equal(placeOf("auto", "name", seen, film)?.corner, "bottom-right");

    const breaks = join(dir, "breaks");
    writeFileSync(breaks, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    assert.equal((await look(breaks)).read, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
