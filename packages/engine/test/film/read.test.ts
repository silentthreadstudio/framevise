/**
 * The film file reader (T3 verify N6): a path stays inside its film folder and is read as written.
 * Each case gets a fresh temp folder; nothing outside it is read or written.
 */
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { RECORD_MAX_BYTES } from "../../src/client/registry.ts";
import { readFilm, readFilmFile } from "../../src/film/index.ts";
import { RefusalError } from "../../src/process/index.ts";
import { makePipe, neverWaits } from "../api/room/pipe.ts";
import { beat, beatRef, film, VOICE } from "../cues/film.ts";

let root: string;
let dir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fv-film-"));
  dir = join(root, "film");
  mkdirSync(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const read = (path: string) => readFilmFile(dir, path).toString("utf8");
const refusal = (error: string, message: RegExp) => (e: unknown) =>
  e instanceof RefusalError && e.body.error === error && message.test(e.message);

describe("readFilmFile", () => {
  test("reads a file inside the film folder", () => {
    put(join(dir, "beats", "b1", "beat.json"), "{}");
    assert.equal(read("beats/b1/beat.json"), "{}");
  });

  test("refuses a path holding a NUL byte", () => {
    put(join(dir, "film.json"), "{}");
    assert.throws(() => read("film.json\0.txt"), refusal("validation", /NUL byte/));
  });

  test("refuses a symlink that resolves outside the film folder", () => {
    put(join(root, "secret.json"), "secret");
    symlinkSync(join(root, "secret.json"), join(dir, "film.json"));
    assert.throws(() => read("film.json"), refusal("validation", /outside the film folder/));
  });

  test("follows a symlink that stays inside the film folder", () => {
    put(join(dir, "timeline", "words.json"), "[]");
    symlinkSync("timeline/words.json", join(dir, "words.json"));
    assert.equal(read("words.json"), "[]");
  });

  test("reads ~ as a folder name, never the home folder", () => {
    put(join(dir, "~", "notes.md"), "inside");
    assert.equal(read("~/notes.md"), "inside");
  });

  test("keeps a leading space as part of the name", () => {
    put(join(dir, "film.json"), "plain");
    put(join(dir, " film.json"), "spaced");
    assert.equal(read(" film.json"), "spaced");
  });

  test("reads percent-encoding literally, never decoding %2e%2e into ..", () => {
    put(join(root, "film.json"), "outside");
    assert.throws(() => read("%2e%2e/film.json"), refusal("not_found", /%2e%2e/));
    put(join(dir, "%2e%2e", "film.json"), "literal");
    assert.equal(read("%2e%2e/film.json"), "literal");
  });

  test("refuses a folder as a file", () => {
    mkdirSync(join(dir, "beats"));
    assert.throws(() => read("beats"), refusal("validation", /beats is not a file/));
  });

  test("answers a dangling symlink as not found", () => {
    symlinkSync(join(dir, "nowhere"), join(dir, "dangling.json"));
    assert.throws(() => read("dangling.json"), refusal("not_found", /dangling\.json/));
  });

  test("refuses a .. segment and an absolute path before touching the disk", () => {
    put(join(root, "film.json"), "outside");
    assert.throws(() => read("../film.json"), refusal("validation", /'\.\.' segment/));
    assert.throws(() => read(join(root, "film.json")), refusal("validation", /not absolute/));
  });
});

describe("readFilm", () => {
  const write = (path: string, value: unknown) => put(join(dir, path), JSON.stringify(value));
  const words = [{ id: "w0", text: "queue", start: 0, end: 0.4 }];

  test("returns the validated film, its beats and its words", () => {
    write("film.json", film([beatRef("b1-open", 2, { slice: [0, 1], at: 0 })]));
    write("beats/b1-open/beat.json", {
      ...beat("b1-open", { triggers: { queue: { mark: "voice:w0.start", offset: 0.02 } } }),
      roots: { "16x9": "a.html", "9x16": "b.html", "1x1": "c.html" },
    });
    write("timeline/words.json", words);
    const f = readFilm(dir);
    assert.deepEqual(f.film.runners, { hyperframes: "0.10.52" });
    assert.deepEqual(Object.keys(f.beats), ["b1-open"]);
    assert.equal(f.words[0]?.text, "queue");
  });

  test("refuses a film whose beat names a mark the driver does not emit, listing it", () => {
    write("film.json", film([beatRef("b1-open", 2)], { formats: ["16x9"] }));
    write(
      "beats/b1-open/beat.json",
      beat("b1-open", { triggers: { x: { mark: "voice:w9.end" } } }),
    );
    write("timeline/words.json", words);
    assert.throws(
      () => readFilm(dir),
      (e: unknown) =>
        e instanceof RefusalError &&
        e.body.error === "validation" &&
        /voice:w9\.end/.test(e.body.misses?.[0]?.message ?? ""),
    );
  });

  test("reports a declared beat with no beat.json as missing", () => {
    write("film.json", film([beatRef("b1-open", 2)], { formats: ["16x9"] }));
    write("timeline/words.json", words);
    assert.throws(
      () => readFilm(dir),
      (e: unknown) =>
        e instanceof RefusalError && /missing-beat/.test(e.body.misses?.[0]?.message ?? ""),
    );
  });
});

describe("readFilm on a film that lists its sources", () => {
  const write = (path: string, value: unknown) => put(join(dir, path), JSON.stringify(value));

  test("reads the listed voice's words from its own path", () => {
    const { timeline: _, ...rest } = film([beatRef("b1-open", 2, { slice: [0, 1], at: 0 })], {
      formats: ["16x9"],
    });
    write("film.json", { ...rest, sources: [{ id: "voice", ...VOICE, words: "takes/w.json" }] });
    write(
      "beats/b1-open/beat.json",
      beat("b1-open", { triggers: { q: { mark: "voice:w0.end" } } }),
    );
    write("takes/w.json", [{ id: "w0", text: "queue", start: 0, end: 0.4 }]);
    assert.equal(readFilm(dir).words[0]?.text, "queue");
  });
});

describe("readFilm on a film.json that is a named pipe", () => {
  test("refuses it by name without waiting for a writer", async () => {
    makePipe(join(dir, "film.json"));
    await neverWaits(join(dir, "film.json"), () =>
      assert.throws(
        () => readFilm(dir),
        refusal("validation", /film\.json is not a file but a named pipe/),
      ),
    );
  });
});

describe("readFilmFile on what is not an ordinary file", () => {
  const refuses = (why: RegExp) =>
    assert.throws(() => read("film.json"), refusal("validation", why));

  test("refuses a link to a named pipe inside the film without waiting", async () => {
    const pipe = join(dir, "pipe");
    makePipe(pipe);
    symlinkSync("pipe", join(dir, "film.json"));
    await neverWaits(pipe, () => refuses(/film\.json is not a file but a named pipe/));
  });

  test("refuses a socket by name", async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(join(dir, "film.json"), done));
    try {
      refuses(/film\.json is not a file but a socket/);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  test("refuses a folder, and a link to one", () => {
    mkdirSync(join(dir, "folder"));
    symlinkSync("folder", join(dir, "film.json"));
    refuses(/film\.json is not a file but a folder/);
  });

  test("refuses a link to a device", () => {
    symlinkSync("/dev/zero", join(dir, "film.json"));
    refuses(/film\.json resolves outside the film folder/);
  });

  test("refuses a hard-linked file, saying to replace it with a copy", () => {
    put(join(root, "shared.json"), "{}");
    linkSync(join(root, "shared.json"), join(dir, "film.json"));
    refuses(/film\.json has other hard links; replace it with a copy/);
  });

  for (const path of ["film.json", "styleframes/plan.json", "concept.json"]) {
    test(`takes ${path} at the size limit and refuses it a byte over`, () => {
      put(join(dir, path), " ".repeat(RECORD_MAX_BYTES));
      assert.equal(readFilmFile(dir, path).length, RECORD_MAX_BYTES);
      put(join(dir, path), " ".repeat(RECORD_MAX_BYTES + 1));
      assert.throws(() => read(path), refusal("validation", /is larger than 1 MiB/));
    });
  }

  test("holds no other file to that limit", () => {
    put(join(dir, "take.wav"), " ".repeat(RECORD_MAX_BYTES + 1));
    assert.equal(readFilmFile(dir, "take.wav").length, RECORD_MAX_BYTES + 1);
  });
});
