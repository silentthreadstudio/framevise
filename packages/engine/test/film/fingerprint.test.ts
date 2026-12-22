/** The fingerprint of a film folder: by content, over every file but the ones named out. */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { filmState } from "../../src/film/fingerprint.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-print-");
after(tmp.cleanup);

function put(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function folder(name: string): string {
  const dir = join(tmp.dir, name);
  put(dir, "film.json", "{}");
  put(dir, "beats/b1/16x9.html", "one");
  put(dir, "sound/stems/voice.wav", "voice");
  return dir;
}

const print = (dir: string) => filmState(dir).fingerprint;

describe("the film's fingerprint", () => {
  test("is by content: a touch, a re-save and a copy change nothing", () => {
    const dir = folder("same");
    const before = print(dir);
    utimesSync(join(dir, "film.json"), new Date(), new Date(Date.now() + 5000));
    put(dir, "beats/b1/16x9.html", "one");
    assert.equal(print(dir), before);
    const copy = join(tmp.dir, "copied");
    cpSync(dir, copy, { recursive: true });
    assert.equal(print(copy), before);
  });

  test("changes with any byte, name, new file or removed file, sound included", () => {
    const dir = folder("edits");
    const seen = new Set([print(dir)]);
    for (const [path, content] of [
      ["beats/b1/16x9.html", "two"],
      ["sound/stems/voice.wav", "another take"],
      ["treatment.md", "a comma"],
      ["critique/concept.md", "a note"],
      ["beats/b1/renders-of/x.png", "x"],
      [".hyperframes/studio-motion.json", "{}"],
    ] as const) {
      put(dir, path, content);
      seen.add(print(dir));
    }
    rmSync(join(dir, "treatment.md"));
    assert.notEqual(print(dir), [...seen].at(-1));
    assert.equal(seen.size, 7);
  });

  test("leaves out the report, the engine's records, renders, frames and the CLI's state", () => {
    const dir = folder("made");
    const before = print(dir);
    for (const path of [
      "critique/checks.json",
      "manifest.jsonl",
      "decisions/concept.json",
      "notes/n1.json",
      "film/renders/a-16x9.mp4",
      "beats/b1/renders/b1-16x9.mp4",
      ".fv/frames/b1/16x9.noindex/1.png",
      ".hyperframes/cache/x",
    ]) {
      put(dir, path, "made");
      assert.equal(print(dir), before, path);
    }
  });

  test("reads a link by where it points and by the bytes it leads to", () => {
    const dir = folder("linked");
    const outside = join(tmp.dir, "outside");
    put(outside, "logo.png", "one");
    put(outside, "more/a.png", "a");
    symlinkSync(join(outside, "logo.png"), join(dir, "logo.png"));
    symlinkSync(join(outside, "more"), join(dir, "assets"));
    const first = print(dir);
    put(outside, "logo.png", "two");
    const second = print(dir);
    assert.notEqual(second, first);
    put(outside, "more/a.png", "b");
    assert.notEqual(print(dir), second);
    // A link to a folder that holds it ends.
    symlinkSync(dir, join(dir, "again"));
    assert.ok(print(dir));
  });

  test("says which file changed last, by the later of its modified and changed times", () => {
    const dir = folder("age");
    const old = new Date(Date.now() - 7 * 86_400_000);
    const before = filmState(dir).newest;
    put(dir, "beats/b1/logo.png", "replaced by an older file");
    // Its modified time is a week old; only its changed time says it arrived now.
    utimesSync(join(dir, "beats/b1/logo.png"), old, old);
    const newest = filmState(dir).newest;
    assert.ok((newest?.at ?? 0) >= (before?.at ?? 0));
    assert.equal(newest?.path, "beats/b1/logo.png");
    put(dir, "cues.json", "[]");
    put(dir, "sound/stems/voice.wav", "made again");
    assert.equal(filmState(dir).newest?.path, "beats/b1/logo.png", "what is made sets no age");
  });
});
