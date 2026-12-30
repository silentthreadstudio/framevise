import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import type { Job } from "@framevise/spec";
import { openMaking } from "../../src/steps/making.ts";
import { test } from "../helpers/spawning.ts";
import { refusal, rig } from "./rig.ts";

describe("the whole film while it is made", () => {
  const job = (progress: number, status: Job["status"] = "running"): Job => ({
    ...{ id: "j-1", kind: "page-film", status, progress },
  });

  test("tells its seconds, and the time left only once the speed is steady", () => {
    const making = openMaking();
    assert.equal(making.of("lio"), undefined);
    making.begins("lio", "j-1", 42);
    assert.deepEqual(making.of("lio"), { seconds: 0, of: 42 });
    // Every second 1 in 700 of the work, of which drawing is 0.7: 490 s for all the pictures.
    for (let s = 1; s <= 30; s++) making.saw("lio", job(s / 700), s * 1_000);
    assert.deepEqual(making.of("lio"), { seconds: 2, of: 42 });
    for (let s = 31; s <= 245; s++) making.saw("lio", job(s / 700), s * 1_000);
    assert.deepEqual(making.of("lio"), { seconds: 21, of: 42, left: 455 });
    // Three times as slow from here on: for a while nobody knows.
    for (let s = 1; s <= 60; s++) making.saw("lio", job((245 + s / 3) / 700), (245 + s) * 1_000);
    assert.equal(making.of("lio")?.left, undefined);
    making.saw("lio", job(1, "done"));
    assert.equal(making.of("lio"), undefined);
  });
});

test("the film judged round by round, and its files once it has its yes", async () => {
  const shown: string[] = [];
  const r = await rig("lio", {
    reveal: async (file) => {
      shown.push(file);
    },
  });
  try {
    await r.begin();
    for (const step of ["intent", "explore", "plan", "looks", "moment"] as const) {
      await r.through(step);
    }
    await r.show("cut");
    await r.decide("cut", { verdict: "changes", note: "Less to read." });
    assert.match(await refusal(r.show("cut")), /does not answer[\s\S]*Less to read\./);
    const came = await r.came();
    const asked = [{ time: 0.5, what: "Less to read", done: false }];
    assert.match(await refusal(r.show("cut", { asked, came })), /"why" is missing/);
    const why = [{ ...asked[0], why: "It is the joke." }];
    await r.show("cut", { asked: why, came, credit: "A song" });
    const film = async () => (await r.app("films/lio")).body as { finished?: unknown };
    assert.equal((await film()).finished, undefined);
    assert.equal((await r.app("films/lio/reveal", { what: "film" })).status, 404);

    await r.decide("cut", { verdict: "approve" });
    type Files = { film: { path: string }; phone: { path: string; bytes: number } | string };
    let finished: Files | undefined;
    for (let i = 0; i < 200 && typeof finished?.phone !== "object"; i++) {
      finished = (await film()).finished as Files;
      if (typeof finished?.phone !== "object") await new Promise((done) => setTimeout(done, 50));
    }
    assert.equal(finished?.film.path, "finished/Lío.mp4");
    assert.ok(typeof finished.phone === "object");
    const { path } = finished.phone;
    const entries = "stream=codec_name,profile,pix_fmt,width,height";
    const probed = execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v", "-show_entries", entries, "-of", "json"].concat(
        join(r.dir, path),
      ),
    );
    const [video] = (JSON.parse(probed.toString()) as { streams: Record<string, unknown>[] })
      .streams;
    assert.deepEqual(
      [video?.codec_name, video?.profile, video?.pix_fmt],
      ["h264", "Main", "yuv420p"],
    );
    // The index stands before the pictures.
    const bytes = readFileSync(join(r.dir, path)).toString("latin1");
    assert.ok(bytes.indexOf("moov") < bytes.indexOf("mdat"));

    assert.equal((await r.app("films/lio/reveal", { what: "phone" })).status, 200);
    assert.deepEqual(shown, [join(r.dir, path)]);
    // A change opens it again, and the files are of the film no more.
    await r.decide("cut", { verdict: "changes", note: "One more thing." });
    assert.equal((await film()).finished, undefined);
  } finally {
    await r.close();
  }
});
