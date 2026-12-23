/** `framevise asset add`, run as the real binary from a folder that is not the film. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";

const WAVE = "RIFF\0\0\0\0WAVEfmt ";

interface Added {
  film: string;
  asset: { id: string; files: { path: string }[]; source: { author?: string; url?: string } };
}

describe("framevise asset add", () => {
  test("adds a file named from the current folder, a leading dash and spaces in it", () =>
    withRig(async ({ root, home, film }) => {
      writeFileSync(join(root, "-mi canción.wav"), WAVE);
      const args = ["asset", "add", "--id", "song", "--capability", "music", "--film", film];
      const credits = ["--author", "Ann Lee", "--source", "https://example.org/s"];
      const run = await framevise(
        [...args, ...credits, "--json", "--", "-mi canción.wav"],
        root,
        home,
      );
      assert.equal(run.code, 0, run.stdout);
      const { asset } = run.json as Added;
      assert.deepEqual([asset.source.author, asset.source.url], ["Ann Lee", credits[3]]);
      assert.equal(readFileSync(join(film, asset.files[0]?.path ?? ""), "utf8"), WAVE);

      const again = await framevise([...args, "--json", "--", "-mi canción.wav"], root, home);
      assert.equal(again.code, 4, again.stdout);
      assert.match((again.json as { message: string }).message, /asset id song is already/);
    }));

  test("adds one of the engine's effects", () =>
    withRig(async ({ home, film }) => {
      const run = await framevise(["asset", "add", "--synth", "knock", "--json"], film, home);
      assert.equal(run.code, 0, run.stdout);
      const { asset } = run.json as Added;
      assert.equal(asset.id, "synth-knock");
      assert.ok(existsSync(join(film, asset.files[0]?.path ?? "")));
    }));

  test("exits 2 on a bad call, starting no engine", () =>
    withRig(async ({ home, film }) => {
      const file = ["asset", "add", "a.wav", "--id", "a", "--capability", "sfx"];
      for (const args of [
        ["asset"],
        ["asset", "add"],
        ["asset", "add", "a.wav"],
        ["asset", "add", "a.wav", "--synth", "tick"],
        ["asset", "add", "--synth", "bell"],
        ["asset", "add", "--synth", "tick", "--author", "me"],
        ["asset", "add", "a.wav", "--id", "A B", "--capability", "sfx"],
        ["asset", "add", "a.wav", "--id", "a", "--capability", "sound"],
        [...file, "--author", ""],
        [...file, "b.wav"],
      ]) {
        const run = await framevise([...args, "--json"], film, home);
        assert.equal(run.code, 2, `${args.join(" ")}: ${run.stdout}`);
      }
      assert.ok(!existsSync(join(home, "engine.lock")));
    }));
});
