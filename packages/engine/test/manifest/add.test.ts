/** What comes into a film by `addAsset`: what is copied, what is refused and what a row says. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, test } from "node:test";
import { ASSET_MAX_BYTES, ASSET_VIDEO_MAX_BYTES, type AssetAddRequest } from "@framevise/spec";
import { type AddOptions, addAsset } from "../../src/manifest/add.ts";
import { readManifest } from "../../src/manifest/index.ts";
import { type Exec, localExec } from "../../src/media/exec.ts";
import { synthesize, wav } from "../../src/media/synth.ts";
import { RefusalError } from "../../src/process/index.ts";

const BEEP = wav(synthesize({ recipe: "knock", f0: 500 }, 1));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const PNG = "\x89PNG\r\n\x1a\n";

interface Rig {
  root: string;
  film: string;
  /** Writes a source file outside the film and returns its path. */
  source(name: string, bytes?: Uint8Array | string): string;
  add(request: Partial<AssetAddRequest>, options?: AddOptions): ReturnType<typeof addAsset>;
}

async function withRig(fn: (rig: Rig) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-add-"));
  const film = join(root, "film");
  mkdirSync(film);
  try {
    await fn({
      root,
      film,
      source: (name, bytes = BEEP) => {
        const path = join(root, name);
        writeFileSync(path, typeof bytes === "string" ? Buffer.from(bytes, "latin1") : bytes);
        return path;
      },
      add: (request, options) =>
        addAsset(
          film,
          "one",
          { film, capability: "sfx", ...request } as AssetAddRequest,
          join(root, "home"),
          options,
        ),
    });
  } finally {
    // Some tests lock files: unlock before removing.
    if (process.platform === "darwin") execFileSync("chflags", ["-R", "nouchg,nouappnd", root]);
    rmSync(root, { recursive: true, force: true });
  }
}

const refused = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (e) => {
    assert.ok(e instanceof RefusalError, String(e));
    assert.match(e.message, message);
    return true;
  });

/** Every file, link and pipe under `root`, with what it holds, its mode and its write time. */
function snapshot(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => {
      const path = join(e.parentPath, e.name);
      const stat = lstatSync(path);
      const bytes = stat.isFile() && stat.size < 2 ** 20 ? sha(readFileSync(path)) : stat.size;
      return `${path.slice(root.length)} ${bytes} ${stat.mode} ${stat.mtimeMs}`;
    })
    .sort();
}

/** `refused`, and no file of the film or beside it is new, gone or changed by the try. */
async function untouched(root: string, add: () => Promise<unknown>, message: RegExp) {
  const before = snapshot(root);
  await refused(add(), message);
  assert.deepEqual(snapshot(root), before, String(message));
}

/** A name as framevise gives its own staged copies. */
const LEFT = (n: number) => `.fv/asset/add-${String(n).padStart(16, "0")}.wav`;
const darwin = { skip: process.platform !== "darwin" };

/** The note an engine holds of a copy it staged in the film. */
function note(root: string, film: string, n: number, holds: object | string): void {
  mkdirSync(join(root, "home/staged"), { recursive: true });
  const body =
    typeof holds === "string"
      ? holds
      : JSON.stringify({ film: realpathSync.native(film), ...holds });
  writeFileSync(join(root, "home/staged", `${basename(LEFT(n))}.json`), body);
}

/** A staged copy a killed engine left, `bytes` of it made, with its note. */
function leftover(root: string, film: string, n: number, bytes = "half"): void {
  mkdirSync(join(film, ".fv/asset"), { recursive: true });
  writeFileSync(join(film, LEFT(n)), bytes);
  note(root, film, n, { size: 100 });
}

const notes = (root: string) => readdirSync(join(root, "home/staged"));

/** Every file of the film but the staging folder's, which must be empty. */
function files(film: string): string[] {
  const all = readdirSync(film, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(film.length + 1));
  assert.deepEqual(
    all.filter((p) => p.startsWith(".fv")),
    [],
  );
  return all.sort();
}

describe("adding a file", () => {
  test("copies it and writes one row with its credits, the source untouched", () =>
    withRig(async ({ film, source, add }) => {
      const file = source("-Café beep (1).WAV");
      const before = statSync(file);
      const row = await add({
        file,
        id: "beep",
        author: "Ann Lee",
        licence: "CC BY 4.0",
        licence_url: "https://example.org/licence",
        source: "https://example.org/beep",
        provider: "elevenlabs",
      });
      const path = `sound/beep-${sha(BEEP).slice(0, 8)}.wav`;
      assert.deepEqual(row.files, [{ path, sha256: sha(BEEP) }]);
      assert.deepEqual(
        [row.kind, row.capability, row.provider, row.licence, row.source],
        [
          "audio",
          "sfx",
          "elevenlabs",
          { id: "CC BY 4.0", url: "https://example.org/licence", commercial: "unknown" },
          {
            url: "https://example.org/beep",
            author: "Ann Lee",
            read: row.made.at.slice(0, 10),
            note: "added from -Café beep (1).WAV",
          },
        ],
      );
      assert.deepEqual(readManifest(film), [row]);
      assert.deepEqual(files(film), ["manifest.jsonl", path]);
      assert.deepEqual(readFileSync(join(film, path)), Buffer.from(BEEP));
      assert.deepEqual(readFileSync(file), Buffer.from(BEEP));
      assert.equal(statSync(file).mtimeMs, before.mtimeMs);
      assert.equal(statSync(file).mode, before.mode);
    }));

  test("records an unstated licence as unknown and the provider as the user", () =>
    withRig(async ({ source, add }) => {
      const row = await add({ file: source("a.wav"), id: "a" });
      assert.deepEqual(row.licence, { id: "unknown", commercial: "unknown" });
      assert.equal(row.provider, "user");
    }));

  test("puts each kind in its folder, a font among them", () =>
    withRig(async ({ source, add }) => {
      const font = await add({
        file: source("f.otf", "OTTO----"),
        id: "face",
        capability: "font",
      });
      const image = await add({ file: source("i.png", PNG), id: "art", capability: "image" });
      const screen = await add({ file: source("s.png", PNG), id: "screen", capability: "capture" });
      assert.deepEqual(
        [font, image, screen].map((r) => [r.kind, r.files[0]?.path.split("/")[0]]),
        [
          ["font", "fonts"],
          ["image", "assets"],
          ["capture", "assets"],
        ],
      );
    }));

  test("takes one file under two ids, and one of the film's own files", () =>
    withRig(async ({ film, source, add }) => {
      const file = source("a.wav");
      const first = await add({ file, id: "a" });
      await add({ file, id: "b" });
      const again = await add({ file: join(film, first.files[0]?.path ?? ""), id: "c" });
      assert.equal(again.files[0]?.sha256, sha(BEEP));
      assert.equal(readManifest(film).length, 3);
      assert.equal(files(film).length, 4);
    }));

  test("lets only one of two adds of an id write", () =>
    withRig(async ({ film, source, add }) => {
      const other = wav(synthesize({ recipe: "knock", f0: 700 }, 1));
      const results = await Promise.allSettled([
        add({ file: source("a.wav"), id: "same" }),
        add({ file: source("b.wav", other), id: "same" }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      // Refused by the add itself, before its file is moved in, not only by the writer.
      const lost = results.find((r) => r.status === "rejected");
      assert.match(String(lost?.reason.message), /give this one another --id/);
      const [row] = readManifest(film);
      assert.equal(readManifest(film).length, 1);
      assert.deepEqual(files(film), ["manifest.jsonl", row?.files[0]?.path]);
    }));

  test("takes the id of an add that was killed before its row", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = source("a.wav");
      const path = `sound/a-${sha(BEEP).slice(0, 8)}.wav`;
      mkdirSync(join(film, "sound"));
      writeFileSync(join(film, path), BEEP);
      mkdirSync(join(film, ".fv/asset"), { recursive: true });
      leftover(root, film, 11);
      const row = await add({ file, id: "a" });
      assert.equal(row.files[0]?.path, path);
      assert.deepEqual(files(film), ["manifest.jsonl", path]);
    }));

  test("refuses, changing nothing of the source or the film", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = source("a.wav");
      await add({ file, id: "a" });
      // Files framevise did not make, where it works: none may go.
      mkdirSync(join(film, ".fv/asset/sub"), { recursive: true });
      writeFileSync(join(film, ".fv/asset/mine.wav"), BEEP);
      writeFileSync(join(film, ".fv/asset/sub/mine.wav"), BEEP);
      symlinkSync(file, join(root, "link.wav"));
      mkdirSync(join(root, "folder.wav"));
      execFileSync("mkfifo", [join(root, "pipe.wav")]);
      source("p.wav", PNG);
      source("t.txt", "hello");
      const cases: [string, Partial<AssetAddRequest>, RegExp][] = [
        ["a used id", { file, id: "a" }, /asset id a is already/],
        ["a link", { file: join(root, "link.wav") }, /is a link/],
        ["a folder", { file: join(root, "folder.wav") }, /not a file but a folder/],
        ["a pipe", { file: join(root, "pipe.wav") }, /not a file but a named pipe/],
        ["nothing", { file: join(root, "gone.wav") }, /no file at/],
        ["a false ending", { file: join(root, "p.wav") }, /does not read as a \.wav/],
        ["an ending not taken", { file: join(root, "t.txt") }, /takes files ending in/],
        ["a misfit", { file, capability: "font" }, /is audio by its ending/],
        ["a name not absolute", { file: "a.wav" }, /not an absolute path/],
        ["a staged file", { file: join(film, ".fv/asset/mine.wav") }, /staging folder/],
        ["one below it", { file: join(film, ".fv/asset/sub/mine.wav") }, /staging folder/],
        ["an effect's id", { synth: "tick", capability: undefined, id: "a" }, /already/],
        ["an effect's credit", { synth: "tick", capability: undefined, author: "me" }, /--id only/],
      ];
      for (const [, request, message] of cases) {
        await untouched(root, () => add({ id: "b", ...request }), message);
      }
    }));

  test("leaves what it did not make when it adds", () =>
    withRig(async ({ film, source, add }) => {
      mkdirSync(join(film, ".fv/asset"), { recursive: true });
      writeFileSync(join(film, ".fv/asset/mine.wav"), "mine");
      await add({ file: source("a.wav"), id: "a" });
      assert.equal(readFileSync(join(film, ".fv/asset/mine.wav"), "utf8"), "mine");
    }));

  test("keeps a person's file that has one of its own names", () =>
    withRig(async ({ root, film, source, add }) => {
      mkdirSync(join(film, ".fv/asset"), { recursive: true });
      const theirs = join(film, ".fv/asset/add-0123456789abcdef.wav");
      writeFileSync(theirs, "theirs");
      await add({ file: source("a.wav"), id: "a" });
      await add({ synth: "tick", capability: undefined });
      assert.equal(readFileSync(theirs, "utf8"), "theirs");
      assert.deepEqual(notes(root), []);
    }));

  test("drops a note whose file is not the one it made, and keeps that file", () =>
    withRig(async ({ root, film, source, add }) => {
      // Longer than the copy could be, and another file than the copy it made.
      leftover(root, film, 1, "x".repeat(101));
      leftover(root, film, 2);
      const { dev, ino } = statSync(join(film, LEFT(2)));
      note(root, film, 2, { size: 4, dev, ino: ino + 1 });
      // Gone already, as after a kill before the copy or after the row.
      note(root, film, 3, { size: 4 });
      await add({ file: source("a.wav"), id: "a" });
      assert.ok(existsSync(join(film, LEFT(1))) && existsSync(join(film, LEFT(2))));
      assert.deepEqual(notes(root), []);
    }));

  test("reads, lists and removes nothing behind a staged folder that is a link", () =>
    withRig(async ({ root, film, source, add }) => {
      const theirs = join(root, "docs");
      mkdirSync(theirs);
      mkdirSync(join(root, "home"));
      symlinkSync(theirs, join(root, "home/staged"));
      leftover(root, film, 1);
      writeFileSync(join(theirs, `${basename(LEFT(2))}.json.tmp`), "mine");
      writeFileSync(join(theirs, "draft.tmp"), "mine");
      const before = snapshot(theirs);
      await add({ file: source("a.wav"), id: "a" });
      await add({ synth: "tick", capability: undefined });
      assert.deepEqual(snapshot(theirs), before);
      // Its note is there to read, and was not.
      assert.ok(existsSync(join(film, LEFT(1))));
    }));

  test("adds past a staged folder that is a link leading nowhere", () =>
    withRig(async ({ root, source, add }) => {
      mkdirSync(join(root, "home"));
      symlinkSync(join(root, "nowhere"), join(root, "home/staged"));
      await add({ file: source("a.wav"), id: "a" });
      assert.ok(!existsSync(join(root, "nowhere")));
    }));

  test("removes of the half-written files only the notes framevise began", () =>
    withRig(async ({ root, source, add }) => {
      const staged = join(root, "home/staged");
      mkdirSync(staged, { recursive: true });
      const ours = `${basename(LEFT(1))}.json.tmp`;
      const theirs = [
        "draft.tmp",
        "draft.json.tmp",
        "add-mine.wav.json.tmp",
        `${basename(LEFT(2))}.tmp`,
        `my-${ours}`,
      ];
      for (const name of [ours, ...theirs]) writeFileSync(join(staged, name), "{");
      const link = `${basename(LEFT(3))}.json.tmp`;
      symlinkSync(source("target.txt", "mine"), join(staged, link));
      await add({ file: source("a.wav"), id: "a" });
      assert.deepEqual(notes(root).sort(), [...theirs, link].sort());
    }));

  test("reads a note only when it is an ordinary, small file", () =>
    withRig(async ({ root, film, source, add }) => {
      // Each would name its leftover for removal, were it read.
      for (const n of [1, 2, 3]) leftover(root, film, n);
      const at = (n: number) => join(root, "home/staged", `${basename(LEFT(n))}.json`);
      const elsewhere = join(root, "note.json");
      writeFileSync(elsewhere, readFileSync(at(1)));
      rmSync(at(1));
      symlinkSync(elsewhere, at(1));
      writeFileSync(at(2), `${" ".repeat(1 << 20)}${readFileSync(at(2), "utf8")}`);
      rmSync(at(3));
      mkdirSync(at(3));
      await add({ file: source("a.wav"), id: "a" });
      for (const n of [1, 2, 3]) assert.ok(existsSync(join(film, LEFT(n))), String(n));
    }));

  /**
   * Runs `fn` on a leftover whose note is replaced by a named pipe, with the note it held. A read
   * that waited on the pipe would hold this process for good, so another one lets it go just before the
   * runner's limit, and `freed` says so.
   */
  async function withPipedNote(
    root: string,
    film: string,
    fn: (pipe: string, held: string, freed: () => boolean) => Promise<void>,
  ): Promise<void> {
    leftover(root, film, 1);
    const pipe = join(root, "home/staged", `${basename(LEFT(1))}.json`);
    const held = readFileSync(pipe, "utf8");
    rmSync(pipe);
    execFileSync("mkfifo", [pipe]);
    const mark = join(root, "freed");
    const free = `setTimeout(() => {
      require("fs").writeFileSync(process.env.MARK, "");
      require("fs").openSync(process.env.PIPE, "w");
    }, 50_000)`;
    const rescue = spawn(process.execPath, ["-e", free], {
      env: { ...process.env, PIPE: pipe, MARK: mark },
      stdio: "ignore",
    });
    try {
      await fn(pipe, held, () => existsSync(mark));
    } finally {
      rescue.kill("SIGKILL");
    }
  }

  test("does not wait on a named pipe no one writes to", darwin, () =>
    withRig(({ root, film, source, add }) =>
      withPipedNote(root, film, async (_pipe, _held, freed) => {
        await add({ file: source("a.wav"), id: "a" });
        assert.equal(freed(), false, "the add waited on the pipe");
        assert.ok(existsSync(join(film, LEFT(1))));
      }),
    ),
  );

  test("does not act on a note that a named pipe holds", darwin, () =>
    withRig(({ root, film, source, add }) =>
      withPipedNote(root, film, async (pipe, held) => {
        // The note waits in the pipe, with no writer left, so whoever read it would get it whole.
        const reader = openSync(pipe, constants.O_RDONLY | constants.O_NONBLOCK);
        try {
          writeFileSync(pipe, held);
          await add({ file: source("a.wav"), id: "a" });
          assert.ok(existsSync(join(film, LEFT(1))));
        } finally {
          closeSync(reader);
        }
      }),
    ),
  );

  test("leaves a leftover whose note is lost, damaged or another film's", () =>
    withRig(async ({ root, film, source, add }) => {
      for (const n of [1, 2, 3]) leftover(root, film, n);
      rmSync(join(root, "home/staged", `${basename(LEFT(1))}.json`));
      note(root, film, 2, "{ not json");
      note(root, film, 3, { film: root, size: 100 });
      await add({ file: source("a.wav"), id: "a" });
      for (const n of [1, 2, 3]) assert.ok(existsSync(join(film, LEFT(n))), String(n));
    }));

  test("notes a staged copy before it is made, and the file it made after", () =>
    withRig(async ({ root, source, add }) => {
      const held = () =>
        notes(root).map((n) => JSON.parse(readFileSync(join(root, "home/staged", n), "utf8")));
      const seen: { size: number; ino?: number }[] = [];
      await add(
        { file: source("a.wav"), id: "a" },
        { looked: () => seen.push(...held()), copied: () => void seen.push(...held()) },
      );
      assert.deepEqual(
        seen.map((n) => [n.size, typeof n.ino]),
        [
          [BEEP.length, "undefined"],
          [BEEP.length, "number"],
        ],
      );
      assert.deepEqual(notes(root), []);
    }));

  test("refuses to write over another file at the name it would take", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = source("a.wav");
      mkdirSync(join(film, "sound"));
      writeFileSync(join(film, `sound/a-${sha(BEEP).slice(0, 8)}.wav`), "my own file");
      await untouched(root, () => add({ file, id: "a" }), /is already there/);
    }));

  test("refuses in words a film where a file stands where a folder goes", () =>
    withRig(async ({ source, add, root, film }) => {
      const file = source("a.wav");
      for (const path of ["sound", ".fv", ".fv/asset"]) {
        rmSync(join(film, ".fv"), { recursive: true, force: true });
        rmSync(join(film, "sound"), { recursive: true, force: true });
        if (path.includes("/")) mkdirSync(join(film, ".fv"));
        writeFileSync(join(film, path), "mine");
        const named = path === "sound" ? "sound" : ".fv/asset";
        const message = new RegExp(`a file is where the folder ${named} goes: move`);
        await untouched(root, () => add({ file, id: "a" }), message);
        await untouched(root, () => add({ synth: "tick", capability: undefined }), message);
      }
    }));

  test("refuses a file of another size at its name without reading it", () =>
    withRig(async ({ film, source, add }) => {
      const file = source("a.wav");
      mkdirSync(join(film, "sound"));
      const there = join(film, `sound/a-${sha(BEEP).slice(0, 8)}.wav`);
      writeFileSync(there, "my own file", { mode: 0o000 });
      await refused(add({ file, id: "a" }), /is already there/);
      chmodSync(there, 0o644);
    }));

  test("leaves the file it is given where it already has its name", () =>
    withRig(async ({ film, source, add }) => {
      const first = await add({ file: source("a.wav"), id: "a" });
      const own = join(film, first.files[0]?.path ?? "");
      rmSync(join(film, "manifest.jsonl"));
      const before = statSync(own);
      await add({ file: own, id: "a" });
      assert.equal(statSync(own).ino, before.ino);
      assert.equal(statSync(own).mtimeMs, before.mtimeMs);
    }));

  test("takes a hard-linked file and copies it to a file with one name", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = join(root, "h2.wav");
      linkSync(source("h.wav"), file);
      const row = await add({ file, id: "h" });
      assert.equal(statSync(join(film, row.files[0]?.path ?? "")).nlink, 1);
      assert.equal(statSync(file).nlink, 2);
    }));

  test("clears the locked copies a killed engine left", darwin, () =>
    withRig(async ({ root, film, source, add }) => {
      for (const [i, flag] of ["uchg", "uappnd"].entries()) {
        leftover(root, film, i);
        execFileSync("chflags", [flag, join(film, LEFT(i))]);
      }
      const row = await add({ file: source("a.wav"), id: "a" });
      assert.deepEqual(files(film), ["manifest.jsonl", row.files[0]?.path]);
    }),
  );

  test("adds past a leftover that will not go, never unlocking a file of two names", darwin, () =>
    withRig(async ({ root, film, source, add }) => {
      mkdirSync(join(film, ".fv/asset"), { recursive: true });
      const theirs = source("theirs.wav");
      linkSync(theirs, join(film, LEFT(1)));
      note(root, film, 1, { size: BEEP.length });
      execFileSync("chflags", ["uchg", theirs]);
      await add({ file: source("a.wav"), id: "a" });
      await add({ synth: "tick", capability: undefined });
      assert.ok(existsSync(join(film, LEFT(1))));
      assert.match(execFileSync("ls", ["-lO", theirs]).toString(), /uchg/);
    }),
  );

  test("takes an append-only file and goes on adding", darwin, () =>
    withRig(async ({ source, add }) => {
      const file = source("a.wav");
      execFileSync("chflags", ["uappnd", file]);
      await add({ file, id: "a" });
      await add({ file: source("b.wav"), id: "b" });
      assert.match(execFileSync("ls", ["-lO", file]).toString(), /uappnd/);
    }),
  );

  test("refuses a source that changes while it is copied", () =>
    withRig(async ({ film, source, add }) => {
      const file = source("a.wav");
      const later = new Date(Date.now() + 5000);
      await refused(
        add({ file, id: "a" }, { copied: () => utimesSync(file, later, later) }),
        /changed while it was copied/,
      );
      assert.deepEqual(files(film), []);
    }));

  test("ends a copy that does not finish, as of a file swapped for a pipe", darwin, () =>
    withRig(async ({ film, source, add }) => {
      const file = source("a.wav");
      const looked = () => {
        rmSync(file);
        execFileSync("mkfifo", [file]);
      };
      await refused(add({ file, id: "a" }, { looked, copyMs: 500 }), /named pipe/);
      assert.deepEqual(files(film), []);
    }),
  );

  test("keeps another running add's staged file", () =>
    withRig(async ({ film, source, add }) => {
      let release = () => {};
      let held = () => {};
      const holding = new Promise<void>((resolve) => {
        held = resolve;
      });
      const first = add(
        { file: source("a.wav"), id: "a" },
        {
          copied: () => {
            held();
            return new Promise<void>((resolve) => {
              release = resolve;
            });
          },
        },
      );
      await holding;
      await add({ file: source("b.wav"), id: "b" });
      release();
      await first;
      assert.equal(readManifest(film).length, 2);
    }));

  test("takes the file out again when its row cannot be written", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = source("a.wav");
      await add({ file, id: "a" });
      chmodSync(join(film, "manifest.jsonl"), 0o444);
      const before = snapshot(root);
      await assert.rejects(add({ file, id: "b" }), /EACCES/);
      assert.deepEqual(snapshot(root), before);
    }));

  test("copies by a clone on macOS, and not at all what it can refuse first", darwin, () =>
    withRig(async ({ source, add }) => {
      const asked: string[][] = [];
      const exec: Exec = (argv, options) => {
        asked.push([...argv]);
        return localExec(argv, options);
      };
      const file = source("a.wav");
      await add({ file, id: "a" }, { exec });
      assert.deepEqual(
        asked.map((a) => a.slice(0, 3)),
        [["/bin/cp", "-c", file]],
      );
      const big = source("big.wav", "RIFF----WAVE");
      truncateSync(big, ASSET_MAX_BYTES + 1);
      await refused(add({ file: big, id: "b" }, { exec }), /larger than/);
      await refused(add({ file, id: "a" }, { exec }), /already/);
      assert.equal(asked.length, 1);
    }),
  );

  test("states both size limits and lets a video be the larger", () =>
    withRig(async ({ film, source, add }) => {
      // Sparse: each takes a block of disk, whatever its size.
      const sparse = (name: string, head: string, bytes: number) => {
        const path = source(name, head);
        truncateSync(path, bytes);
        return path;
      };
      const over = ASSET_MAX_BYTES + 1;
      const wave = sparse("big.wav", "RIFF----WAVE", over);
      await refused(
        add({ file: wave, id: "a" }),
        /an audio may be \(video 4 GiB, anything else 512 MiB/,
      );
      const long = sparse("long.mp4", "----ftyp", ASSET_VIDEO_MAX_BYTES + 1);
      await refused(add({ file: long, id: "a", capability: "video" }), /larger than 4 GiB/);
      assert.deepEqual(files(film), []);
      const clip = sparse("clip.mp4", "----ftyp", over);
      const row = await add({ file: clip, id: "clip", capability: "video" });
      assert.equal(lstatSync(join(film, row.files[0]?.path ?? "")).size, over);
    }));

  test(
    "copies a locked, read-only file into one that can be moved and removed",
    {
      skip: process.platform !== "darwin",
    },
    () =>
      withRig(async ({ film, source, add }) => {
        const file = source("a.wav");
        execFileSync("chmod", ["444", file]);
        execFileSync("chflags", ["uchg", file]);
        try {
          const row = await add({ file, id: "a" });
          rmSync(join(film, row.files[0]?.path ?? ""));
        } finally {
          execFileSync("chflags", ["nouchg", file]);
        }
      }),
  );
});

describe("adding one of the engine's effects", () => {
  test("gives a film the same file each time and another film another", () =>
    withRig(async ({ root, film, add }) => {
      const other = join(root, "other");
      mkdirSync(other);
      for (const synth of ["tick", "knock", "swish"] as const) {
        const one = await add({ synth, capability: undefined });
        const two = await addAsset(other, "two", { film: other, synth }, join(root, "home"));
        const again = await addAsset(
          other,
          "one",
          { film: other, synth, id: `again-${synth}` },
          join(root, "home"),
        );
        assert.equal(one.id, `synth-${synth}`);
        assert.equal(again.files[0]?.sha256, one.files[0]?.sha256, synth);
        assert.notEqual(two.files[0]?.sha256, one.files[0]?.sha256, synth);
        const bytes = readFileSync(join(film, one.files[0]?.path ?? ""));
        assert.equal(sha(bytes), one.files[0]?.sha256);
        assert.deepEqual(
          [one.capability, one.provider, one.licence.id, typeof one.seed],
          ["sfx", "framevise", "unknown", "number"],
        );
      }
    }));

  test("gives each film a knock of its own pitch, far enough apart to hear", () =>
    withRig(async ({ root }) => {
      const pitches: number[] = [];
      for (const name of ["one", "two", "three", "four", "five", "six"]) {
        const dir = join(root, name);
        mkdirSync(dir);
        const row = await addAsset(dir, name, { film: dir, synth: "knock" }, join(root, "home"));
        pitches.push((row.params as { f0: number }).f0);
      }
      assert.ok(
        pitches.every((f0) => f0 >= 240 && f0 <= 420),
        String(pitches),
      );
      assert.ok(Math.max(...pitches) / Math.min(...pitches) > 1.25, String(pitches));
    }));
});
