/** What a gate's board is given: today's files under the stage's `expects`, and the moments. */
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RoomSubmission, type Stage, SUBMISSION_FILES_MAX } from "@framevise/spec";
import { readSubmission } from "../../../src/api/room/submission.ts";

const stage = (id: string, ...expects: string[]): Stage => ({
  id,
  agent: "a",
  skill: "s",
  refs: [],
  expects,
  allowedJobs: [],
});

/** Runs `fn` with a film folder, given by its real path, and a file outside it. */
function withFolder(fn: (film: string, root: string) => void): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-submission-")));
  const film = join(root, "film");
  mkdirSync(film);
  writeFileSync(join(root, "secret.txt"), "outside");
  try {
    fn(film, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function put(film: string, path: string, data: string | Buffer = "x") {
  mkdirSync(join(film, path, ".."), { recursive: true });
  writeFileSync(join(film, path), data);
}

/** The head of a PNG: its signature and IHDR's length, name and size. */
function png(width: number, height: number): Buffer {
  const head = Buffer.alloc(24);
  head.write("\x89PNG\r\n\x1a\n", "latin1");
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12);
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}

test("lists the expected files and folders, sorted, and nothing the media route refuses", () =>
  withFolder((film, root) => {
    put(film, "concepts.md", "four");
    put(film, "boards/b/2.png");
    put(film, "boards/a.wav");
    put(film, "boards/b.mp4");
    put(film, "boards/c.bin");
    put(film, "elsewhere/kept.txt");
    symlinkSync(join(film, "elsewhere"), join(film, "boards/near"));
    symlinkSync(join(root, "secret.txt"), join(film, "boards/out.txt"));
    symlinkSync(root, join(film, "boards/outside"));
    symlinkSync(join(film, "boards"), join(film, "boards/loop"));
    linkSync(join(root, "secret.txt"), join(film, "boards/hard.txt"));

    const got = RoomSubmission.parse(
      readSubmission(film, stage("concept", "concepts.md", "boards/", "missing.md")),
    );
    assert.deepEqual(got, {
      files: [
        { path: "boards/a.wav", kind: "audio", bytes: 1 },
        { path: "boards/b.mp4", kind: "video", bytes: 1 },
        { path: "boards/b/2.png", kind: "image", bytes: 1 },
        { path: "boards/c.bin", kind: "other", bytes: 1 },
        { path: "boards/near/kept.txt", kind: "document", bytes: 1 },
        { path: "concepts.md", kind: "document", bytes: 4 },
      ],
      truncated: false,
    });
  }));

test("lists at most the cap, and says when that is not all", () =>
  withFolder((film) => {
    const name = (i: number) => `many/${String(i).padStart(4, "0")}.txt`;
    for (let i = 0; i < SUBMISSION_FILES_MAX; i++) put(film, name(i));
    const whole = readSubmission(film, stage("concept", "many/"));
    assert.deepEqual([whole.files.length, whole.truncated], [SUBMISSION_FILES_MAX, false]);
    put(film, name(SUBMISSION_FILES_MAX));
    const cut = RoomSubmission.parse(readSubmission(film, stage("concept", "many/")));
    assert.deepEqual([cut.files.length, cut.truncated], [SUBMISSION_FILES_MAX, true]);
    assert.equal(cut.files.at(-1)?.path, name(SUBMISSION_FILES_MAX - 1));
  }));

test("gives the styleframes' moments, each with the stills it has", () =>
  withFolder((film) => {
    const moments = [
      { id: "open", beat: "b1", t: 0, why: "the start" },
      { id: "turn", beat: "b1", t: 1.5, why: "the turn" },
    ];
    put(film, "styleframes/plan.json", JSON.stringify({ moments }));
    put(film, "styleframes/open/9x16.png", png(1080, 1920));
    put(film, "styleframes/open/16x9.png", "not a png");
    const got = RoomSubmission.parse(readSubmission(film, stage("styleframes", "styleframes/")));
    const still = { format: "9x16", path: "styleframes/open/9x16.png" };
    assert.deepEqual(got.moments, [
      { ...moments[0], stills: [{ ...still, width: 1080, height: 1920 }] },
      { ...moments[1], stills: [] },
    ]);
    assert.equal(readSubmission(film, stage("look", "styleframes/")).moments, undefined);
    put(film, "styleframes/plan.json", "broken");
    assert.equal(readSubmission(film, stage("styleframes", "styleframes/")).moments, undefined);
  }));

test("gives what concept.json says of each option, where the stage expects it", () =>
  withFolder((film) => {
    const concept = stage("concept", "concepts.md", "concept.json");
    const failed = [{ question: "tension", why: "both can be had" }];
    const said = { by: "critic", failed };
    const fields = "sentence tension carrier grammar music technique medium bar limits drivenBy";
    const option = Object.fromEntries(fields.split(" ").map((f) => [f, "x"]));
    const write = (...options: object[]) => put(film, "concept.json", JSON.stringify({ options }));
    const old = { ...option, id: "old", material: [] };

    write({ ...old, id: "new", critic: said }, old);
    assert.deepEqual(RoomSubmission.parse(readSubmission(film, concept)).critics, [
      { id: "new", ...said },
    ]);
    assert.equal(readSubmission(film, stage("look", "stylesheet.md")).critics, undefined);
    write(old);
    const unjudged = readSubmission(film, concept);
    assert.equal("critics" in unjudged || "criticsUnreadable" in unjudged, false);
    for (const broken of ["{ broken", '{"options": []}', undefined]) {
      if (broken === undefined) rmSync(join(film, "concept.json"));
      else put(film, "concept.json", broken);
      assert.equal(RoomSubmission.parse(readSubmission(film, concept)).criticsUnreadable, true);
    }
  }));

test("lists nothing of a film folder that has become a link", () =>
  withFolder((film, root) => {
    put(film, "concepts.md");
    renameSync(film, join(root, "moved"));
    symlinkSync(join(root, "moved"), film);
    assert.deepEqual(readSubmission(film, stage("concept", "concepts.md")).files, []);
  }));
