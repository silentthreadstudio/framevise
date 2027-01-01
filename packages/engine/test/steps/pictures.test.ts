/** The film in the team's hands: what counts as a picture of it, who has it, and what is kept. */
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RoomFilmResponse, type RoomWork } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { savedBy, useOf } from "../../src/steps/pictures.ts";
import type { Helper } from "../../src/steps/work.ts";
import { png, rig } from "./rig.ts";

const LOOK_MS = 200;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a helper is named only where one alone can have saved the picture", () => {
  const t = (second: number) => new Date(second * 1_000).toISOString();
  const helper = (id: string, agent: string, from: number, until?: number): Helper => ({
    ...{ first: `c-${id}`, call: `c-${id}`, id, agent, task: "", step: "looks", session: "s1" },
    ...{ since: t(from), until: until === undefined ? undefined : t(until) },
  });
  const art = helper("art", "fv-art-director", 0);
  const other = helper("other", "fv-art-director", 0);
  const viewer = helper("viewer", "fv-viewer", 0);
  const who = (
    file: string,
    all: Helper[],
    uses: Record<string, readonly (readonly [second: number, command: string])[]> = {},
  ) => {
    const kept = Object.entries(uses).map(
      ([id, calls]) => [id, calls.map(([at, c]) => useOf("/f", c, undefined, at * 1_000))] as const,
    );
    return savedBy(`/f/${file}`, 60_000, all, new Map(kept), new Map())?.id;
  };
  assert.equal(who("tests/a.png", [art, viewer]), "art", "the only maker at work");
  assert.equal(who("tests/a.png", [art, other]), undefined, "one of two");
  assert.equal(who("tests/a.png", [viewer]), undefined, "who watches makes nothing");
  assert.equal(who("tests/a.png", [helper("late", "fv-animator", 90)]), undefined);

  const drew = "cd tests && for t in 1 2; do framevise picture page.html a-$t.png $t; done";
  assert.equal(who("tests/a-2.png", [art, other], { art: [[50, drew]] }), "art");
  assert.equal(who("tests/b-2.png", [art, other], { art: [[50, drew]] }), "art", "its folder");
  const clip = "framevise clip tests/page.html tests/a.mp4 --from 0 --to 2";
  const both = { art: [[10, clip]], other: [[50, clip]] } as const;
  assert.equal(who("tests/a.mp4", [art, other], both), "other", "who ordered it last");
  assert.equal(who("tests/a.mp4", [art, other], { other: [[70, clip]] }), undefined, "too late");
  const ended = helper("other", "fv-animator", 0, 20);
  assert.equal(who("tests/a.mp4", [art, ended], { other: [[15, clip]] }), "other", "went on");
  const looks = "ffmpeg -i /f/tests/a.png -vf crop=4:4 /tmp/x.png";
  const reads = { art: [[50, "python3 draw.py tests/a.png"]], other: [[55, looks]] } as const;
  assert.equal(who("tests/a.png", [art, other], reads), undefined, "both name it");
});

test("the room shows the film in the hands of who made it, and as it was after a restart", async () => {
  const r = await rig("lio", { lookMs: LOOK_MS });
  let again: Awaited<ReturnType<typeof serve>> | undefined;
  try {
    await r.begin();
    for (const step of ["intent", "explore", "plan"] as const) await r.through(step);
    await r.host.opened("fv-tests");
    const main = { session: "s1", who: "main" as const, cwd: r.folder };
    const workAt = async (port: number, token: string) => {
      const url = `http://127.0.0.1:${port}/room/v0/films/lio?token=${token}`;
      return RoomFilmResponse.parse(await (await fetch(url)).json()).work as RoomWork;
    };
    const work = () => workAt(r.engine.pagePort, r.token);
    /** The work once it is `so`: files are looked at, and measured by a process of their own. */
    const once = async (so: (now: RoomWork) => unknown, read = work) => {
      for (const until = Date.now() + 50_000; Date.now() < until; await pause(50)) {
        const now = await read();
        if (so(now)) return now;
      }
      return read();
    };
    /**
     * Long enough for a file to count, if it did. What does not count sets nothing off that could be
     * waited for, and a slow machine can only make this pass.
     */
    const settled = async () => {
      await pause(4 * LOOK_MS);
      return work();
    };
    const call = (id: string, agent: string, more: string) => {
      const prompt = `Video: lio\nOpen: fv-drawn\n${more}`;
      const input = { subagent_type: agent, description: more.slice(0, 20), prompt };
      return r.client.host({ ...main, kind: "may", tool: "Agent", input, call: id });
    };
    const runs = (id: string, helper: string) =>
      r.client.host({ ...main, kind: "called", call: id, started: helper, ended: false });
    const ends = (helper: string) =>
      r.client.host({ ...main, who: "helper", kind: "ended", helper });

    // The sketches of the plan before it are no pictures of this step.
    assert.equal((await settled()).pictures, undefined);
    await call("t1", "fv-art-director", "Paint tests/moon.png");
    await runs("t1", "h1");
    const film = JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8"));
    const [format] = Object.values(film.formats) as { w: number; h: number }[];
    const [w, h] = [(format?.w ?? 0) / 4, (format?.h ?? 0) / 4];
    const picture = (shade: number) => png(shade, w, h);
    r.put("tests/moon.png", picture(10).subarray(0, 60));
    r.put("tests/moon-all.png", picture(10));
    r.put("tests/assets/sky.png", picture(10));
    r.put("tests/letters.png", png(10, 600, 300));
    r.put("tests/render.log", "…");
    assert.equal(
      (await settled()).pictures,
      undefined,
      "half a file, a sheet, a part, another shape",
    );

    // In the film's shape, but drawn from a page that sets several side by side.
    const command = `cd ${r.dir} && framevise picture tests/moon-sheet.html tests/rocks.png 1`;
    const drew = { ...main, who: "helper" as const, helper: "h1", tool: "Bash" };
    assert.deepEqual(await r.client.host({ ...drew, kind: "may", input: { command } }), {});
    r.put("tests/rocks.png", picture(10));
    r.put("tests/moon.png", picture(10));
    const [first, ...none] = (await once((now) => now.pictures)).pictures ?? [];
    assert.deepEqual(none, []);
    assert.deepEqual(
      [first?.path, first?.kind, first?.w, first?.h, first?.by, first?.replaces, first?.handed],
      ["tests/moon.png", "image", w, h, "t1", undefined, undefined],
    );
    r.put("tests/moon.png", picture(20));
    const [second] = (await once((now) => now.pictures?.[0]?.replaces)).pictures ?? [];
    assert.deepEqual(second?.replaces, { path: "tests/moon.png", at: first?.at });

    // The viewer gets it, once the maker is back; and the maker again with what was found.
    await ends("h1");
    await call("t0", "fv-animator", "Make tests/sea.mp4, and wait while tests/moon.png is saved.");
    assert.equal((await work()).pictures?.[0]?.handed, undefined, "he is only told to mind it");
    await call("t2", "fv-viewer", `Watch ${join(r.dir, "tests/moon.png")}`);
    await runs("t2", "h2");
    const watched = await work();
    const { from, to } = watched.pictures?.[0]?.handed ?? {};
    assert.deepEqual([from, to], ["t1", "t2"]);
    assert.equal(watched.pictures?.[0]?.at, second?.at, "it is the same picture");
    await ends("h2");
    const mend = (found: string) => {
      const message = `Video: lio\nOpen: nothing new\n${found}\nMend tests/moon.png.`;
      const input = { to: "h1", summary: "The hand", message };
      return r.client.host({ ...main, kind: "may", tool: "SendMessage", input, call: "t3" });
    };
    assert.match((await mend(`Found: ${"x".repeat(91)}`)).deny ?? "", /91 letters.*at most 90/);
    assert.equal((await work()).found, undefined);
    assert.deepEqual(await mend("Found: I did not see who opened the window."), {});
    const mended = await work();
    assert.deepEqual(
      [mended.found?.by, mended.found?.words],
      ["t2", "I did not see who opened the window."],
    );
    assert.equal(mended.pictures?.[0]?.handed?.to, "t1");
    assert.deepEqual(
      mended.helpers.map(({ id, state }) => [id, state]),
      [
        ["t1", "working"],
        ["t2", "back"],
        ["t0", "working"],
      ],
      "called again, it is still the same one",
    );

    // Saved while no engine runs: known when, and nothing before it is lost.
    await r.engine.stop();
    r.put("tests/sun.png", picture(30));
    again = await serve({ home: r.home, log: () => {}, lookMs: LOOK_MS });
    const token = readFileSync(enginePaths(r.home).token, "utf8");
    const before = await workAt(again.pagePort, token);
    assert.deepEqual(before.pictures, mended.pictures);
    assert.deepEqual(before.found, mended.found);
    const { pagePort } = again;
    await once(
      (now) => now.pictures?.length === 2,
      () => workAt(pagePort, token),
    );
    // Long enough for one more to be there, if it came: a slow machine can only make this pass.
    await pause(4 * LOOK_MS);
    const after = await workAt(pagePort, token);
    assert.deepEqual(
      after.pictures?.map(({ path }) => path),
      ["tests/sun.png", "tests/moon.png"],
    );
    rmSync(join(r.dir, "tests/sun.png"));
    assert.deepEqual((await workAt(again.pagePort, token)).pictures, mended.pictures);
    await pause(4 * LOOK_MS);
    r.put("tests/sun.png", picture(40).subarray(0, 60));
    assert.deepEqual(
      (await workAt(again.pagePort, token)).pictures,
      mended.pictures,
      "half a new one",
    );
  } finally {
    await again?.stop();
    await r.close();
  }
});
