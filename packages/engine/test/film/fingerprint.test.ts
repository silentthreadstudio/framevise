/** The fingerprint of a film folder: by content, over every file but the ones named out. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileDigest, filmState, TEXT_MAX_BYTES } from "../../src/film/fingerprint.ts";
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
  put(dir, "film.json", JSON.stringify({ beats: [{ id: "b1", dir: "beats/b1" }] }));
  put(dir, "beats/b1/16x9.html", "one");
  put(dir, "sound/stems/voice.wav", "voice");
  return dir;
}

const print = async (dir: string) => (await filmState(dir)).fingerprint;

describe("the film's fingerprint", () => {
  test("is by content: a touch, a re-save and a copy change nothing", async () => {
    const dir = folder("same");
    const before = await print(dir);
    utimesSync(join(dir, "film.json"), new Date(), new Date(Date.now() + 5000));
    put(dir, "beats/b1/16x9.html", "one");
    assert.equal(await print(dir), before);
    const copy = join(tmp.dir, "copied");
    cpSync(dir, copy, { recursive: true });
    assert.equal(await print(copy), before);
  });

  test("changes with any byte, name, new file or removed file, sound included", async () => {
    const dir = folder("edits");
    const seen = new Set([await print(dir)]);
    for (const [path, content] of [
      ["beats/b1/16x9.html", "two"],
      ["sound/stems/voice.wav", "another take"],
      ["treatment.md", "a comma"],
      ["critique/concept.json", "a note"],
      ["beats/b1/renders-of/x.png", "x"],
      [".hyperframes/studio-motion.json", "{}"],
    ] as const) {
      put(dir, path, content);
      seen.add(await print(dir));
    }
    rmSync(join(dir, "treatment.md"));
    assert.notEqual(await print(dir), [...seen].at(-1));
    assert.equal(seen.size, 7);
  });

  test("leaves out the report, the engine's records, renders, frames and the CLI's state", async () => {
    const dir = folder("made");
    const before = await print(dir);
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
      assert.equal(await print(dir), before, path);
    }
  });

  test("reads a folder that differs only in letter case as the same folder", async () => {
    for (const path of [
      "Critique/checks.json",
      "Film/Renders/a-16x9.mp4",
      "beats/b1/RENDERS/b1-16x9.mp4",
      "Film/Animatic/a-16x9.mp4",
      ".FV/frames/b1/1.png",
      "Decisions/concept.json",
    ]) {
      const dir = folder(`case-${path.replaceAll("/", "-")}`);
      const before = await print(dir);
      put(dir, path, "made");
      assert.equal(await print(dir), before, path);
    }
  });

  test("never counts a temporary file the engine left behind", async () => {
    const dir = folder("leftover");
    const before = await print(dir);
    put(dir, ".cues.json.0e9a.tmp", "half a table");
    assert.equal(await print(dir), before);
  });

  test("never counts version control, swap files or review notes", async () => {
    const dir = folder("quiet");
    const before = await print(dir);
    for (const path of [
      ".git/index",
      "art/.git",
      ".film.json.swp",
      "beats/b1/.16x9.html.swo",
      "film.json~",
      "#film.json#",
      "critique/review.md",
      "critique/round/notes.txt",
    ]) {
      put(dir, path, "x");
      assert.equal(await print(dir), before, path);
    }
    // A picture there counts. A note never does, or writing the judgement would age its report.
    put(dir, "critique/still.png", "x");
    assert.notEqual(await print(dir), before);
    put(dir, "beats/b1/16x9.html", "<iframe src=../../critique/review.md>");
    const named = await print(dir);
    put(dir, "critique/review.md", "another");
    assert.equal(await print(dir), named);
  });

  test("never counts a polish round, and still counts what lies beside one", async () => {
    const dir = folder("rounds");
    put(dir, "beats/b1/move.js", "one");
    put(dir, "beats/b1/look/look.css", "one");
    const before = await print(dir);
    for (const place of ["animatic", "beat", "film"]) {
      put(dir, `critique/rounds/${place}/0.json`, "{}");
      put(dir, `critique/rounds/${place}/12.json`, "{}");
    }
    assert.equal(await print(dir), before);
    let last = before;
    for (const path of [
      "critique/rounds/film/notes.json",
      "critique/rounds/other/0.json",
      "critique/rounds/film/sheets/0.json",
      "critique/rounds/0.json",
      "critique/film/0.json",
      "beats/b1/16x9.html",
      "beats/b1/move.js",
      "beats/b1/look/look.css",
    ]) {
      put(dir, path, "changed");
      const now = await print(dir);
      assert.notEqual(now, last, path);
      last = now;
    }
  });

  test("never counts vim's test file, kate's swap file or a .bak file no file names", async () => {
    const dir = folder("editors");
    const before = await print(dir);
    for (const path of ["4913", "beats/b1/4913", ".film.json.kate-swp", "beats/b1/16x9.html.bak"]) {
      put(dir, path, "x");
      assert.equal(await print(dir), before, path);
    }
    put(dir, "beats/b1/16x9.html", '<img src="logo.bak">');
    const named = await print(dir);
    put(dir, "beats/b1/logo.bak", "a picture");
    assert.notEqual(await print(dir), named);
  });

  test("counts a picture drawn under a backup name, and a folder so named", async () => {
    for (const [path, src] of [
      ["bg.png~", "bg.png~"],
      ["bg~", "../../bg~"],
      ["#bg.png#", "%23bg.png%23"],
      ["art~/bg.png", "../../art~/bg.png"],
      ["#art#/bg.png", "../../%23art%23/bg.png"],
    ] as const) {
      const dir = folder(`backup-${path.replaceAll("/", "-")}`);
      put(dir, "beats/b1/16x9.html", `<img src="${src}">`);
      put(dir, path, "red");
      const before = await print(dir);
      put(dir, path, "blue");
      assert.notEqual(await print(dir), before, path);
    }
  });

  test("counts a backup file once a file of the film names it, through another backup too", async () => {
    const dir = folder("backup-named");
    put(dir, "art/logo.png~", "red");
    put(dir, "lib.js~", 'load("art/logo.png~")');
    const unnamed = await print(dir);
    put(dir, "art/logo.png~", "blue");
    assert.equal(await print(dir), unnamed, "nothing names it");
    put(dir, "beats/b1/16x9.html", '<script src="../../lib.js~"></script>');
    const named = await print(dir);
    put(dir, "art/logo.png~", "green");
    assert.notEqual(await print(dir), named);
  });

  test("counts a folder named renders that framevise does not write to", async () => {
    const dir = folder("own-renders");
    for (const path of ["art/renders/hero.png", "beats/b2/renders/a.png", "renders/b.png"]) {
      const before = await print(dir);
      put(dir, path, "first");
      const first = await print(dir);
      assert.notEqual(first, before, path);
      put(dir, path, "another");
      assert.notEqual(await print(dir), first, path);
    }
  });

  test("never counts Finder's own files", async () => {
    const dir = folder("finder");
    const before = await print(dir);
    for (const path of [".DS_Store", "beats/b1/._16x9.html", "art/.DS_Store", "film/renders/._a"]) {
      put(dir, path, "finder");
      assert.equal(await print(dir), before, path);
      assert.equal((await filmState(dir)).seen.has(path), false, path);
    }
  });

  test("counts a file it may not read by what a write to it would change", {
    skip: process.getuid?.() === 0,
  }, async () => {
    const dir = folder("closed");
    const before = await print(dir);
    put(dir, "secret.txt", "one");
    put(dir, "locked/a.txt", "a");
    chmodSync(join(dir, "secret.txt"), 0);
    chmodSync(join(dir, "locked"), 0);
    const closed = await print(dir);
    assert.notEqual(closed, before);
    assert.equal(await print(dir), closed);
    chmodSync(join(dir, "secret.txt"), 0o600);
    put(dir, "secret.txt", "two");
    chmodSync(join(dir, "secret.txt"), 0);
    assert.notEqual(await print(dir), closed);
    chmodSync(join(dir, "secret.txt"), 0o600);
    chmodSync(join(dir, "locked"), 0o700);
  });

  test("reads a link by where it points and by the bytes it leads to", async () => {
    const dir = folder("linked");
    const outside = join(tmp.dir, "outside");
    put(outside, "logo.png", "one");
    put(outside, "more/a.png", "a");
    symlinkSync(join(outside, "logo.png"), join(dir, "logo.png"));
    symlinkSync(join(outside, "more"), join(dir, "assets"));
    const first = await print(dir);
    put(outside, "logo.png", "two");
    const second = await print(dir);
    assert.notEqual(second, first);
    put(outside, "more/a.png", "b");
    assert.notEqual(await print(dir), second);
    // A link to a folder that holds it ends.
    symlinkSync(dir, join(dir, "again"));
    assert.ok(await print(dir));
  });

  test("holds a .git a page speaks of to the limit of files", async () => {
    const dir = folder("repository");
    put(dir, "beats/b1/16x9.html", '<img src="../../.git/a">');
    for (const name of ["a", "b", "c", "d", "e", "f", "g", "h"]) put(dir, `.git/${name}`, name);
    await assert.rejects(filmState(dir, { maxFiles: 9 }), /more than 9 files and folders/);
  });

  test("reads no film past its limits of bytes or files", async () => {
    const dir = folder("large");
    put(dir, "footage.mov", "x".repeat(2000));
    await assert.rejects(filmState(dir, { maxBytes: 1000 }), /more than 1000 bytes.*check reads/);
    await assert.rejects(filmState(dir, { maxFiles: 3 }), /more than 3 files and folders/);
    assert.ok(await filmState(dir, { maxBytes: 1 << 20, maxFiles: 100 }));
  });

  test("never waits on a pipe where film.json or a drawn file should be", async () => {
    const dir = folder("pipes");
    put(dir, "styleframes/a.png", "x");
    rmSync(join(dir, "film.json"));
    for (const path of ["film.json", "art.html"]) execFileSync("mkfifo", [join(dir, path)]);
    assert.ok(await print(dir));
  });

  test("takes a drawn file too long to search as naming any backup", async () => {
    const dir = folder("long-text");
    put(dir, "art/logo.png~", "red");
    put(dir, "data.json", " ".repeat(TEXT_MAX_BYTES + 1));
    const before = await print(dir);
    put(dir, "art/logo.png~", "blue");
    assert.notEqual(await print(dir), before);
  });

  test("keeps a digest only for a file that held still, and reuses it only unchanged", async () => {
    const dir = folder("kept");
    const file = join(dir, "footage.mov");
    put(dir, "footage.mov", "a".repeat(32 << 20));
    const digests = new Map<string, string>();
    const first = await fileDigest(file, { digests });
    assert.equal(digests.size, 1);
    const { atime, mtime } = statSync(file);
    // Another change time: a pause that is too long does no harm, and a slow machine only adds to it.
    await sleep(20);
    put(dir, "footage.mov", "b".repeat(32 << 20));
    utimesSync(file, atime, mtime);
    assert.notEqual(await fileDigest(file, { digests }), first, "same size and date, new bytes");
    // Written while it is read: what was read is not kept under either of its identities.
    digests.clear();
    const reading = fileDigest(file, { digests });
    appendFileSync(file, "c");
    await reading;
    assert.equal(digests.size, 0);
  });
});

/** The pinned CLI, when bunx can reach it. */
const CLI = "hyperframes@0.10.52";
const run = (args: string[]) =>
  execFileSync("bunx", [CLI, ...args], {
    stdio: "pipe",
    env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" },
    timeout: 150_000,
  });
const reachable = (() => {
  try {
    run(["--version"]);
    return true;
  } catch {
    return false;
  }
})();

// The fingerprint follows no link to a folder that holds the film, which holds only while this does.
test("the renderer draws nothing through a link to the folder that holds the film", {
  timeout: 180_000,
  skip: reachable ? false : `bunx cannot reach ${CLI} (offline?)`,
}, () => {
  const dir = join(tmp.dir, "up", "film");
  put(dir, "kit-is-outside", "x");
  const kit = join(tmp.dir, "up", "kit");
  mkdirSync(kit);
  const red = ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=32x36:r=30:d=0.2"];
  execFileSync("ffmpeg", [...red, "-frames:v", "1", join(kit, "logo.png")]);
  execFileSync("ffmpeg", [...red, "-pix_fmt", "yuv420p", "-g", "1", join(kit, "clip.mp4")]);
  cpSync(join(kit, "logo.png"), join(dir, "local.png"));
  symlinkSync("..", join(dir, "shared"));
  const box = (x: number) => `style="position:absolute;left:${x}px;top:0;width:32px;height:36px"`;
  put(
    dir,
    "index.html",
    `<!doctype html><html><body style="margin:0"><div id="root" data-composition-id="main" data-start="0" data-duration="0.1" data-width="96" data-height="36" style="position:absolute;inset:0;background:#000"><img src="local.png" ${box(0)}><img src="shared/kit/logo.png" ${box(32)}><video src="shared/kit/clip.mp4" data-start="0" data-duration="0.1" data-track-index="0" muted playsinline ${box(64)}></video></div></body></html>`,
  );
  const out = join(tmp.dir, "up", "frames");
  run([
    ...["render", dir, "--format", "png-sequence", "--fps", "30", "--workers", "1"],
    ...["--no-browser-gpu", "--output", out],
  ]);
  const frame = join(out, readdirSync(out).filter((f) => f.endsWith(".png"))[0] as string);
  /** The red of the middle of each third. */
  const reds = [0, 32, 64].map(
    (x) =>
      execFileSync("ffmpeg", [
        ...["-v", "error", "-i", frame, "-vf", `crop=8:8:${x + 12}:14,scale=1:1:flags=area`],
        ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      ])[0] as number,
  );
  assert.ok((reds[0] as number) > 200, `the picture inside the film is drawn: ${reds}`);
  assert.ok((reds[1] as number) < 60 && (reds[2] as number) < 60, `through the link: ${reds}`);
});
