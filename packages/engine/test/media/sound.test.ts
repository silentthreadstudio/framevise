/** What a video sounds of, where it is kept, and the one hash that tells whether it has changed. */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import type { Beat, BeatFilm } from "@framevise/spec";
import { readFilm } from "../../src/film/read.ts";
import { SILENT, soundFolder, soundOf, sounds } from "../../src/media/sound.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "./fixtures.ts";

const tmp = scratch("fv-sound-");

const TAP = {
  id: "tap",
  at: { t: 0.3 },
  asset: "click",
  gainDb: -6,
  kind: "action" as const,
  what: "tap",
};

function put(dir: string, path: string, content: unknown): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), typeof content === "string" ? content : JSON.stringify(content));
}

/** An authored film of two 1 s beats; `b2` has an effect. */
function folder(name: string, change: (f: BeatFilm) => void = () => {}, sfx: Beat["sfx"] = [TAP]) {
  const dir = join(tmp.dir, name);
  const spec = film([beatRef("b1", 1), beatRef("b2", 1)], {
    formats: ["16x9"],
    driver: { kind: "authored" },
  });
  change(spec);
  put(dir, "film.json", spec);
  put(dir, "beats/b1/beat.json", beat("b1", {}));
  put(dir, "beats/b2/beat.json", beat("b2", { sfx }));
  put(dir, "sound/click.wav", "click");
  put(dir, "sound/track.wav", "track");
  const rows = ["click", "track"].map((id) =>
    JSON.stringify({
      id,
      kind: "audio",
      files: [{ path: `sound/${id}.wav`, sha256: "0".repeat(64) }],
      tool: "ffmpeg",
      capability: "sfx",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-01-01T00:00:00Z" },
    }),
  );
  put(dir, "manifest.jsonl", `${rows.join("\n")}\n`);
  return dir;
}

const of = (dir: string, beat?: string) => soundOf(readFilm(dir), beat, "16x9");

describe("the sound of a video", () => {
  after(tmp.cleanup);

  test("is kept by the video's path, without its extension", () => {
    assert.equal(soundFolder("film/renders/a-16x9.mp4"), ".fv/sound/film/renders/a-16x9");
  });

  test("is what the film, or the one beat, has to hear", async () => {
    const dir = folder("has");
    assert.equal(sounds(readFilm(dir)), true);
    assert.equal(sounds(readFilm(dir), "b1"), false);
    assert.deepEqual(await of(dir, "b1"), { hash: SILENT, assets: [] });
    assert.deepEqual((await of(dir)).assets, [{ id: "click", path: "sound/click.wav" }]);
    const music = folder("music", (f) => {
      f.sound.music = { asset: "track" };
    });
    assert.equal(sounds(readFilm(music), "b1"), true);
  });

  test("changes its hash with each file and value it is made from, and only then", async () => {
    const dir = folder("changes", (f) => {
      f.sound.music = { asset: "track" };
    });
    const seen = new Set([(await of(dir)).hash]);
    assert.ok(seen.has((await of(dir)).hash), "the same folder");
    const changed = async (what: string) => {
      const { hash } = await of(dir);
      assert.ok(!seen.has(hash), what);
      seen.add(hash);
    };
    put(dir, "sound/click.wav", "another click");
    await changed("the effect's file");
    put(dir, "sound/track.wav", "another track");
    await changed("the music's file");
    put(dir, "beats/b2/beat.json", beat("b2", { sfx: [{ ...TAP, gainDb: -12 }] }));
    await changed("the effect's level");
    put(dir, "beats/b2/beat.json", beat("b2", { sfx: [{ ...TAP, at: { t: 0.5 } }] }));
    await changed("the effect's time");
    assert.notEqual((await of(dir, "b1")).hash, (await of(dir, "b2")).hash);
  });

  test("is refused by name for an asset with no file", async () => {
    const lost = folder("lost", undefined, [{ ...TAP, asset: "gone" }]);
    await assert.rejects(of(lost), /beat b2 effect "tap": asset "gone" has no file/);
    const gone = folder("gone");
    rmSync(join(gone, "sound/click.wav"));
    await assert.rejects(of(gone), /sound\/click\.wav is not a file in the film folder/);
  });
});
