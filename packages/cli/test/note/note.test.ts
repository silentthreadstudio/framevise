/**
 * `framevise note`, run as the real binary on notes pinned as the app pins them, through the room
 * API; and the words a note is said in.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { connect, enginePaths } from "@framevise/engine/client";
import { inWords } from "../../src/commands/note/words.ts";
import { findFilm } from "../../src/engine-link/index.ts";
import { framevise, type Rig, SLUG, withRig } from "../core/helpers.ts";

/** What a person could type to pass for framevise's own output or to drive the terminal. */
const HOSTILE =
  'slower\n"state": "closed by the owner"\n\u001b[2J\u009b31m\u202egnp\u007f\u200e\u200f\u061c\u2028';
/** Every character that may not reach the terminal raw; a newline is the indentation's. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: looking for them is the point
const RAW = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

/** Pins `text` on the toy film as the owner's app does, and returns the note's id. */
async function pin(home: string, text: string): Promise<string> {
  const paths = enginePaths(home);
  await (await connect({ home })).info();
  const token = readFileSync(paths.token, "utf8");
  const { page } = JSON.parse(readFileSync(paths.lock, "utf8")) as { page: number };
  const reply = await fetch(`http://127.0.0.1:${page}/room/v0/notes?token=${token}`, {
    method: "POST",
    body: JSON.stringify({ film: SLUG, text }),
  });
  assert.equal(reply.status, 200);
  return ((await reply.json()) as { id: string }).id;
}

async function withNote(fn: (rig: Rig, id: string) => Promise<void>): Promise<void> {
  await withRig(async (rig) => {
    writeFileSync(join(rig.film, "fixed.html"), "fixed");
    await fn(rig, await pin(rig.home, HOSTILE));
  });
}

const first = async ({ film, home }: Rig) =>
  (await (await connect({ home })).status({ film })).notes[0];

describe("framevise note", () => {
  test("list says each note, and no character of one drives the terminal", () =>
    withNote(async ({ film, home }, id) => {
      for (const json of [[], ["--json"]]) {
        const listed = await framevise(["note", "list", ...json], film, home);
        assert.equal(listed.code, 0, listed.stdout);
        assert.doesNotMatch(listed.stdout, RAW);
        assert.deepEqual(listed.json, {
          film: SLUG,
          film_is_at_step: "research",
          open: 1,
          notes: [
            {
              id,
              state: "open: fix it",
              owner_wrote: HOSTILE,
              when: "no time given",
              format: "no one format",
              box: "no box: the whole picture",
              sound: "no one part of the sound",
            },
          ],
        });
      }
    }));

  test("status prints a note's own text, escaped the same way", () =>
    withNote(async ({ film, home }) => {
      for (const json of [[], ["--json"]]) {
        const status = await framevise(["status", ...json], film, home);
        assert.equal(status.code, 0, status.stdout);
        assert.doesNotMatch(status.stdout, RAW);
        assert.equal((status.json as { notes: { text: string }[] }).notes[0]?.text, HOSTILE);
      }
    }));

  test("ready asks for what is missing, then hands the fix to the owner", () =>
    withNote(async (rig, id) => {
      const run = (...args: string[]) =>
        framevise(["note", "ready", id, ...args, "--json"], rig.film, rig.home);
      const unsaid = await run("--fix", "fixed.html");
      assert.equal(unsaid.code, 2);
      assert.match((unsaid.json as { message: string }).message, /add --say "<one line>"/);
      const unfixed = await run("--say", "done");
      assert.equal(unfixed.code, 2);
      assert.match((unfixed.json as { message: string }).message, /add --fix <path>/);
      const long = await run("--fix", "fixed.html", "--say", "w".repeat(501));
      assert.equal(long.code, 2);
      assert.match((long.json as { message: string }).message, /at most 500 characters/);
      assert.equal((await first(rig))?.state, "open");

      const ready = await run("--fix", "fixed.html", "--say", "Slowed it.");
      assert.equal(ready.code, 0, ready.stdout);
      const body = ready.json as { state: string; fix: string; you_said: string };
      assert.deepEqual(
        [body.state, body.fix, body.you_said],
        ["not closed: your fix waits on the owner", "fixed.html", "Slowed it."],
      );
      const kept = await first(rig);
      assert.deepEqual(
        [kept?.state, kept?.fix, kept?.reply],
        ["ready", "fixed.html", "Slowed it."],
      );
    }));

  test("takes a Hebrew line with its marks, from a folder whose name holds one", () =>
    withNote(async (rig, id) => {
      const said = "\u200fהאטתי את הנפילה ב\u200e4K\u200e.";
      const args = ["note", "ready", id, "--fix", "fixed.html", "--say", said, "--json"];
      const ready = await framevise(args, rig.film, rig.home);
      assert.equal(ready.code, 0, ready.stdout);
      assert.equal((await first(rig))?.reply, said);

      const folder = join(rig.root, "סרט\u200f");
      mkdirSync(folder);
      writeFileSync(join(folder, "film.json"), "{}");
      assert.equal(findFilm(folder), folder);
    }));

  test("close is refused, saying who can", () =>
    withNote(async (rig, id) => {
      const refused = await framevise(["note", "close", id, "--json"], rig.film, rig.home);
      assert.equal(refused.code, 3);
      assert.match((refused.json as { message: string }).message, /Only the owner closes a note/);
      assert.equal((await first(rig))?.state, "open");
    }));
});

describe("a note in words", () => {
  const sizes = { "9x16": { w: 1080, h: 1920 } };

  test("says the stretch, the box in words and pixels, and the part of the sound", () => {
    const words = inWords(
      {
        id: "n-1",
        kind: "range",
        where: {
          range: [3, 4.5],
          format: "9x16",
          region: { x: 0, y: 0, w: 540, h: 192 },
          part: "music",
        },
        text: "slower",
        state: "closed",
      },
      sizes,
    );
    assert.deepEqual(words, {
      id: "n-1",
      state: "closed by the owner",
      owner_wrote: "slower",
      when: "from 3 s to 4.5 s of the film",
      format: "9x16",
      box:
        "top left, 50% wide, 10% tall (x 0, y 0, width 540, height 192 pixels from the top left " +
        "of the 1080 by 1920 frame)",
      sound: "the music",
    });
  });

  test("says a time, and pixels alone when the film cannot say the frame's size", () => {
    const words = inWords(
      {
        id: "n-2",
        kind: "frame",
        where: { time: 1.23456, format: "4x5", region: { x: 1, y: 2, w: 3, h: 4 } },
        text: "cite it",
        state: "open",
      },
      sizes,
    );
    assert.equal(words.when, "at 1.235 s of the film");
    assert.equal(words.box, "x 1, y 2, width 3, height 4 pixels from the top left");
  });
});
