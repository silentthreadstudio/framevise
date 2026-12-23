/** What comes into a film by `addAsset`: what is copied, what is refused and what a row says. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ASSET_MAX_BYTES, ASSET_VIDEO_MAX_BYTES, type AssetAddRequest } from "@framevise/spec";
import { addAsset } from "../../src/manifest/add.ts";
import { readManifest } from "../../src/manifest/index.ts";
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
  add(request: Partial<AssetAddRequest>, film?: string): ReturnType<typeof addAsset>;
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
      add: (request, id = "one") =>
        addAsset(film, id, { film, capability: "sfx", ...request } as AssetAddRequest),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const refused = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (e) => e instanceof RefusalError && message.test(e.message));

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
      const [row] = readManifest(film);
      assert.equal(readManifest(film).length, 1);
      assert.deepEqual(files(film), ["manifest.jsonl", row?.files[0]?.path]);
    }));

  test("takes the id of an add that was killed before its row", () =>
    withRig(async ({ film, source, add }) => {
      const file = source("a.wav");
      const path = `sound/a-${sha(BEEP).slice(0, 8)}.wav`;
      mkdirSync(join(film, "sound"));
      writeFileSync(join(film, path), BEEP);
      mkdirSync(join(film, ".fv/asset"), { recursive: true });
      writeFileSync(join(film, ".fv/asset/0011.wav"), "half");
      const row = await add({ file, id: "a" });
      assert.equal(row.files[0]?.path, path);
      assert.deepEqual(files(film), ["manifest.jsonl", path]);
    }));

  test("refuses a used id, a link, a folder, a hard link and nothing at all", () =>
    withRig(async ({ root, film, source, add }) => {
      const file = source("a.wav");
      await add({ file, id: "a" });
      await refused(add({ file, id: "a" }), /asset id a is already/);
      symlinkSync(file, join(root, "link.wav"));
      await refused(add({ file: join(root, "link.wav"), id: "b" }), /is a link/);
      mkdirSync(join(root, "folder.wav"));
      await refused(add({ file: join(root, "folder.wav"), id: "b" }), /not a file but a folder/);
      linkSync(source("h.wav"), join(root, "h2.wav"));
      await refused(add({ file: join(root, "h2.wav"), id: "b" }), /other hard links/);
      await refused(add({ file: join(root, "gone.wav"), id: "b" }), /no file at/);
      assert.equal(files(film).length, 2);
    }));

  test("refuses a file whose ending lies, one framevise does not take and a misfit", () =>
    withRig(async ({ film, source, add }) => {
      await refused(add({ file: source("p.wav", PNG), id: "a" }), /does not read as a \.wav/);
      await refused(add({ file: source("t.txt", "hello"), id: "a" }), /takes files ending in/);
      await refused(
        add({ file: source("a.wav"), id: "a", capability: "font" }),
        /is audio by its ending/,
      );
      assert.deepEqual(files(film), []);
    }));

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
      await refused(add({ file: wave, id: "a" }), /video 4 GiB, anything else 512 MiB/);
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
        const one = await add({ synth, capability: undefined }, "one");
        const two = await addAsset(other, "two", { film: other, synth });
        const again = await addAsset(other, "one", { film: other, synth, id: `again-${synth}` });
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

  test("takes an id and no credit", () =>
    withRig(async ({ add }) => {
      await refused(add({ synth: "tick", capability: undefined, author: "me" }), /takes --id only/);
    }));
});
