/** Takes for the tests, shaped as the capture worker writes them (`workers/capture/README.md`). */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BeatFilm, BeatRef, FilmSource } from "@framevise/spec";
import { parseTake, type Take } from "../../src/cues/index.ts";
import { film, VOICE } from "./film.ts";

/** An event by its id, such as `key-3`, on the first frame that shows it. */
export type Logged = [id: string, frame: number, key?: string];

/** The three files of a take of `frames` frames at `fps`. */
export function takeFiles(frames: number, events: readonly Logged[], fps = 30) {
  return {
    "frames.json": Array.from({ length: frames }, (_, f) => ({
      f,
      t: f / fps,
      mouse: [f, 10],
      down: false,
      cursor: "text",
      focus: "editor",
      caret: { x: f, y: 20, h: 30 },
      scroll: { editor: 0, page: 0 },
    })),
    "events.json": events.map(([id, frame, key]) => ({
      id,
      t: frame / fps,
      frame,
      kind: id.slice(0, id.lastIndexOf("-")),
      ...(key === undefined ? {} : { key }),
    })),
    "meta.json": { fps, frames, scale: 2 },
  };
}

export const take = (frames: number, events: readonly Logged[], fps = 30): Take => ({
  ...parseTake(takeFiles(frames, events, fps)),
  files: [],
});

export const SCREEN: FilmSource = {
  id: "screen",
  kind: "recording",
  tape: "capture/screen/tape.json",
  take: "screen-take",
};

/** A film of these beats with a voice and the recording `screen`. */
export function screenFilm(beats: BeatRef[], fps: BeatFilm["fps"] = 30): BeatFilm {
  const { timeline: _, ...rest } = film(beats, { fps, formats: ["16x9"] });
  return { ...rest, sources: [{ id: "voice", ...VOICE }, SCREEN] };
}

/** A take written into the film folder `dir`, and its manifest row. */
export function writeTake(
  dir: string,
  files: Record<string, unknown>,
  { id = "screen-take", folder = "capture/screen/take" } = {},
): void {
  mkdirSync(join(dir, folder), { recursive: true });
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(join(dir, folder, name), JSON.stringify(value));
  }
  const row = {
    id,
    kind: "capture",
    files: Object.keys(files).map((name) => ({
      path: `${folder}/${name}`,
      sha256: "0".repeat(64),
    })),
    tool: "capture",
    capability: "capture",
    provider: "user",
    cost: { credits: 0 },
    licence: { id: "own", commercial: "yes" },
    made: { at: "2026-12-23T00:00:00Z" },
  };
  writeFileSync(join(dir, "manifest.jsonl"), `${JSON.stringify(row)}\n`, { flag: "a" });
}

/** A silent mono 16-bit WAV of `seconds`: a voice take whose length can be read. */
export function wav(seconds: number): Buffer {
  const rate = 8000;
  const data = Math.round(seconds * rate) * 2;
  const out = Buffer.alloc(44 + data);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + data, 4);
  out.write("WAVEfmt ", 8);
  for (const [at, value] of [
    [16, 16],
    [24, rate],
    [28, rate * 2],
    [40, data],
  ] as const) {
    out.writeUInt32LE(value, at);
  }
  for (const [at, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ] as const) {
    out.writeUInt16LE(value, at);
  }
  out.write("data", 36);
  return out;
}
