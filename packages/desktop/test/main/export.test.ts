/** The export of a finished film by the main process, on a room and a save window of the test. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RoomFinished } from "@framevise/spec";
import { createExporter, type ExportOptions, exportHandler } from "../../src/main/export.ts";
import type { ExportState } from "../../src/preload/bridge.ts";

const FILM = "x".repeat(300_000);
const original = { path: "finished/Lio.mp4", bytes: FILM.length, seconds: 60 };
const publish = { path: "finished/Lio, to publish.mp4", bytes: FILM.length };
let dir = "";
let out = "";
let told: ExportState[] = [];
/** What the room says of the files, one answer after the other. */
let turns: (Partial<RoomFinished> | undefined)[] = [];
let media: () => Response | Promise<Response> = () => new Response(FILM);
let asked: string[] = [];
let shown: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fv-export-"));
  out = join(dir, "out");
  mkdirSync(out);
  [told, turns, asked, shown] = [[], [{}], [], []];
  media = () => new Response(FILM);
});
afterEach(() => {
  chmodSync(out, 0o700);
  rmSync(dir, { recursive: true, force: true });
});

const exporter = (more: Partial<ExportOptions> = {}) =>
  createExporter({
    room: () => ({ origin: "http://127.0.0.1:1", token: "t" }),
    choose: async (suggested) => {
      asked.push(suggested);
      return suggested;
    },
    kept: join(dir, "export.json"),
    first: out,
    tell: (state) => told.push(state),
    reveal: (file) => shown.push(file),
    lookMs: 1,
    fetch: (async (url: string) => {
      if (url.includes("/media/")) return media();
      const now = turns.length > 1 ? turns.shift() : turns[0];
      const files = { folder: "~/films/lio/finished", original, publish, send: publish };
      return Response.json({ finished: now && { ...files, ...now } });
    }) as unknown as typeof fetch,
    ...more,
  });

test("it waits until the file is made, writes it where he said, and shows it", async () => {
  turns = [{}, { publish: { state: "making", done: 0.4 } }, {}];
  const one = exporter();
  const file = join(out, "Lio.mp4");
  const done = await one.asked({ film: "lio", act: "start", as: "publish" });
  expect(done).toEqual({ film: "lio", as: "publish", state: "done", file });
  expect(readFileSync(file, "utf8")).toBe(FILM);
  expect(told.map(({ state }) => state)).toEqual(["waiting", "copying", "done"]);
  await one.asked({ film: "lio", act: "show" });
  expect(shown).toEqual([file]);
  // The next one goes beside it, and the folder is remembered by another start of the app.
  await exporter({ first: dir }).asked({ film: "lio", act: "start", as: "send" });
  expect(asked[1]).toBe(join(out, "Lio, to send.mp4"));
  // What he took away is not shown.
  rmSync(file);
  expect((await one.asked({ film: "lio", act: "show" }))?.why).toMatch(/not where you put it/);
  expect(await one.asked({ film: "lio", act: "again" })).toBeNull();
});

test("a window closed without a place exports nothing", async () => {
  const one = exporter({ choose: async () => undefined });
  const state = await one.asked({ film: "lio", act: "start", as: "original" });
  expect(state?.state).toBe("cancelled");
  expect(readdirSync(out)).toEqual([]);
});

test("a stopped one leaves no half file", async () => {
  const body = new ReadableStream({
    pull: async (to) => {
      to.enqueue(new TextEncoder().encode("half"));
      await new Promise((go) => setTimeout(go, 5));
    },
  });
  media = () => new Response(body);
  const one = exporter();
  const running = one.asked({ film: "lio", act: "start", as: "original" });
  while (told.at(-1)?.state !== "copying") await new Promise((go) => setTimeout(go, 1));
  expect(existsSync(join(out, "Lio.mp4"))).toBe(true);
  await one.asked({ film: "lio", act: "stop" });
  expect((await running)?.state).toBe("cancelled");
  expect(readdirSync(out)).toEqual([]);
});

test("what goes wrong has one plain sentence, and leaves nothing behind", async () => {
  const why = async (more: Partial<ExportOptions> = {}) => {
    const state = await exporter(more).asked({ film: "lio", act: "start", as: "publish" });
    expect(state?.state).toBe("failed");
    expect(readdirSync(out)).toEqual([]);
    return state?.why;
  };
  expect(await why({ free: async () => 1000 })).toBe(
    "The disk is full. This file needs 1\u00a0MB, and 1\u00a0MB are free.",
  );
  media = () => new Response("", { status: 404 });
  expect(await why()).toMatch(/^The file is not there any more/);
  media = () => new Response("only the half of it");
  expect(await why()).toMatch(/^The file is not there any more/);
  expect(await why({ room: () => null })).toMatch(/^framevise stopped/);
  media = () => new Response(FILM);
  chmodSync(out, 0o500);
  expect(await why()).toBe("framevise may not write in out. Choose another folder.");
  expect(await why({ choose: async () => join(dir, "gone/Lio.mp4") })).toMatch(
    /^gone is not there/,
  );
  turns = [{ folder: out }];
  expect(await why()).toBe("This is the film's own folder. Choose another one.");
  turns = [undefined];
  expect(await why()).toMatch(/being changed again/);
  turns = [{ publish: { state: "failed" } }];
  expect(await why()).toMatch(/could not be made/);
});

test("only the window's own frame is answered, and only what it may ask", async () => {
  const frame = {} as never;
  const heard: unknown[] = [];
  const handle = exportHandler({ mainFrame: frame }, async (ask) => {
    heard.push(ask);
    return null;
  });
  await handle({ senderFrame: {} as never }, { film: "lio", act: "start", as: "send" });
  await handle({ senderFrame: frame }, { film: "lio", act: "delete" });
  await handle({ senderFrame: frame }, undefined);
  await handle({ senderFrame: frame }, { film: "lio", act: "start", as: "/etc", to: "/etc" });
  expect(heard).toEqual([{ film: "lio", act: "start" }]);
});
