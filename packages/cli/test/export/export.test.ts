/** `framevise export`: which file, where it goes, and what it says when it cannot. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { enginePaths, writeRegistry } from "@framevise/engine/client";
import { PROTOCOL, type RoomFinished } from "@framevise/spec";
import { framevise, type Run, SLUG, toy, withRig } from "../core/helpers.ts";
import { test } from "../spawning.ts";

type Export = (args: string[]) => Promise<Run>;

/** A finished film on an engine that answers `finished` with each of these in turn. */
const withFilm = (
  turns: RoomFinished[],
  fn: (run: Export, film: string, asked: Record<string, unknown>[]) => Promise<void>,
) =>
  withRig(async ({ root, film: folder }) => {
    const film = realpathSync(folder);
    const home = join(root, "h");
    mkdirSync(home);
    writeRegistry([{ dir: film, definition: toy() }], home);
    mkdirSync(join(film, "finished"));
    writeFileSync(join(film, "finished/Toy.mp4"), "the film as it is");
    writeFileSync(join(film, "finished/Toy, to publish.mp4"), "smaller");
    const pid = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    const asked: Record<string, unknown>[] = [];
    const engine = createServer(async (request, reply) => {
      const body = await text(request);
      if (request.url === "/v0/finished") asked.push(JSON.parse(body));
      const finished = () => (turns.length > 1 ? turns.shift() : turns[0]);
      // At work, so that it is not replaced by an engine of the right code.
      const jobs = [{ id: "j1", kind: "clip", status: "running" }];
      const answers: Record<string, () => unknown> = {
        "/v0/info": () => ({ protocol: PROTOCOL, version: "0.0.0", pid: pid.pid }),
        "/v0/status": () => ({ film: SLUG, mode: "film", stage: null, gates: [], jobs, notes: [] }),
        "/v0/finished": finished,
      };
      reply.end(JSON.stringify(answers[request.url ?? ""]?.() ?? {}));
    });
    await new Promise<void>((ready) => {
      engine.listen(enginePaths(home).socket, () => ready());
    });
    writeFileSync(enginePaths(home).lock, JSON.stringify({ pid: pid.pid }));
    try {
      await fn((args) => framevise(["export", ...args], film, home), film, asked);
    } finally {
      pid.kill("SIGKILL");
      engine.close();
    }
  });

const original = { path: "finished/Toy.mp4", bytes: 17, seconds: 60 };
const publish = { path: "finished/Toy, to publish.mp4", bytes: 7 };
const files = (more: Partial<RoomFinished> = {}): RoomFinished => ({
  folder: `~/films/${SLUG}/finished`,
  ...{ original, publish, send: { state: "making" as const, done: 0.4 } },
  ...more,
});

test("the file to publish goes to the folder once it is made, beside what is there", () =>
  withFilm([files({ publish: { state: "making", done: 0.52 } }), files()], async (run, film) => {
    const to = join(film, "out");
    mkdirSync(to);
    const one = await run(["--to", "out"]);
    assert.equal(one.code, 0, one.stdout);
    assert.match(one.stderr, /50 % done/);
    assert.match(one.stdout, /Exported: .*out\/Toy\.mp4 \(1 MB\)/);
    assert.equal(readFileSync(join(to, "Toy.mp4"), "utf8"), "smaller");
    const two = (await run(["--as", "original", "--to", "out", "--json"])).json;
    assert.deepEqual(two, { as: "original", file: join(to, "Toy, original.mp4"), bytes: 17 });
    assert.deepEqual(readdirSync(to).sort(), ["Toy, original.mp4", "Toy.mp4"]);
  }));

test("without a folder it says where the file lies, and that it is the original", () =>
  withFilm([files({ publish: { ...publish, bytes: 17 } })], async (run, film) => {
    const { code, stdout } = await run([]);
    assert.equal(code, 0, stdout);
    assert.ok(stdout.includes(`It is here: ${join(film, publish.path)}`), stdout);
    assert.match(stdout, /not be made much smaller, so it is the original/);
  }));

test("what cannot be done has one plain sentence", () =>
  withFilm([files({ send: { state: "failed" } })], async (run, film) => {
    const none = await run(["--to", "nowhere"]);
    assert.equal(none.code, 2);
    assert.match(none.stdout + none.stderr, /there is no folder/);
    assert.equal((await run(["--as", "small"])).code, 2);
    const failed = await run(["--as", "send"]);
    assert.match(failed.stdout, /could not be made\. Export the film as it is: --as original/);
    mkdirSync(join(film, "shut"));
    chmodSync(join(film, "shut"), 0o500);
    const shut = await run(["--to", "shut"]);
    assert.match(shut.stdout, /Nothing can be written in .*shut\. Name another folder/);
  }));

test("a watermark and the outro are asked for once, and told", () => {
  const why = "No words come to this corner, and it is the calmest.";
  const adds = { watermark: "moving", corner: "auto", outro: true } as const;
  const place = { corner: "bottom-right", why } as const;
  return withFilm(
    [
      files({ publish: { state: "making" }, adds }),
      files({ adds: { ...adds, place } }),
      files({ adds: { ...adds, place, kept: true } }),
      files({ publish: { state: "failed", why: "It was stopped." }, adds }),
    ],
    async (run, film, asked) => {
      const one = await run(["--watermark", "moving", "--outro"]);
      assert.equal(one.code, 0, one.stdout);
      const wanted = { watermark: "moving", outro: true };
      assert.deepEqual(asked, [
        { film, adds: wanted, make: "publish" },
        { film, adds },
      ]);
      assert.ok(one.stdout.includes(`Watermark: moving, bottom right. ${why}`), one.stdout);
      assert.match(one.stdout, /ends with the outro of framevise/);
      // Nothing was said this time: it tells where that comes from and how to be without it.
      const kept = await run(["--as", "publish"]);
      assert.deepEqual(asked.at(-1), { film, adds: {}, make: "publish" });
      assert.match(kept.stdout, /chosen before\. Without it: --watermark none --no-outro/);
      const failed = await run([]);
      assert.match(
        failed.stdout,
        /was not made\. It was stopped\. Without watermark and outro: --w/,
      );
      for (const wrong of [
        ["--watermark", "big"],
        ["--outro", "--no-outro"],
        ["--as", "original", "--outro"],
      ]) {
        assert.equal((await run(wrong)).code, 2, wrong.join(" "));
      }
    },
  );
});
