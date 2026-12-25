/**
 * A new film of two scenes on disk, registered with an engine's films and a journal, for tests that
 * walk it past the animatic. Its videos are small files with a journaled record, as `assemble`
 * leaves.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type Verdict } from "@framevise/spec";
import { buildCueFile } from "../../src/api/cues.ts";
import { openFilms } from "../../src/api/films.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { pictureOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { picksItsLook } from "../../src/process/inputs.ts";
import { keepFrames } from "../helpers/frames.ts";
import { polish } from "../helpers/rounds.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-lock-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

export type Json = Record<string, unknown>;
export const SIZES = { "9x16": [64, 96], "16x9": [96, 64], "4x5": [64, 80] } as const;
type Format = keyof typeof SIZES;

function video(w: number, h: number): string {
  const file = join(tmp, `${w}x${h}.mp4`);
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=gray:s=${w}x${h}:r=25`],
    ...["-frames:v", "5", "-pix_fmt", "yuv420p", file],
  ]);
  return file;
}

export const format = ([w, h]: readonly [number, number]) => {
  const box = { x: 0, y: 0, w, h };
  return { w, h, safe: { title: box, action: box, captions: box }, floors: floors(24) };
};
export const floors = (px: number) => ({ textPx: px, labelCapPx: px });

let films = 0;

/** A film of scenes b1 and b2, at the step after `concept`, whose grey film is not yet sent. */
export async function rig(
  definition: Json = stageGraph() as unknown as Json,
  /** Changes the film before anything of it is submitted. */
  prepare: (dir: string) => void = () => {},
) {
  const root = join(tmp, `rig-${++films}`);
  const dir = join(root, "demo");
  const home = join(root, "home");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const read = (path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));
  const change = (path: string, edit: (value: Json) => void) => {
    const value = read(path) as Json;
    edit(value);
    write(path, JSON.stringify(value));
  };
  write(
    "film.json",
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: "demo",
      title: "demo",
      fps: 25,
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: { "9x16": format(SIZES["9x16"]), "16x9": format(SIZES["16x9"]) },
      world: { seed: 0, tokens: { ink: "#101010" }, text: { hook: { en: "Hello" } } },
      beats: ["b1", "b2"].map((id) => ({ id, dur: 0.4, dir: `beats/${id}` })),
      sound: {
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
  const roots = (beat: string) => ({
    "9x16": `beats/${beat}/9x16.html`,
    "16x9": `beats/${beat}/16x9.html`,
  });
  for (const beat of ["b1", "b2"]) {
    const cues = beat === "b1" ? { land: { t: 0.2 } } : {};
    const json = { id: beat, triggers: {}, cues, sfx: [], roots: roots(beat) };
    write(`beats/${beat}/beat.json`, JSON.stringify(json));
    for (const page of Object.values(roots(beat))) write(page, "<html></html>");
    write(`beats/${beat}/move.js`, "// where each holder is\n");
    write(`beats/${beat}/look/grey.css`, "body { color: grey }");
  }
  write("idea.md", "a film");
  write("script.md", "One line.\n");
  prepare(dir);
  writeRegistry([{ dir, definition }], home);
  const journal = openJournal(join(root, "journal.db"));
  const openedFilms = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: (e) => assert.fail(String(e)),
    log: (m) => assert.fail(m),
  });
  const film = openedFilms.byDir(dir);
  const { stages } = film.definition;
  let seq = 0;
  /** The owner's answer on a gate, journaled without a submission's hashes. */
  const answered = (step: string, verdict: Verdict = "approve", pick?: string) => {
    const gate = stages.find((s) => s.id === step)?.gate;
    if (!gate) return;
    const at = `2026-12-23T10:00:${String(++seq % 60).padStart(2, "0")}Z`;
    const decision = { verdict, at, ...(pick ? { pick } : {}) };
    const row = { gate_id: `demo.${gate}`, stage: step };
    journal.appendGate("demo", { ...row, status: "decided", decision });
    journal.appendDecision("demo", row.gate_id, decision);
  };
  /** Each step before `step` not yet done, submitted and approved. */
  const through = (step: string) => {
    const ids = stages.map((s) => s.id);
    for (const stage of stages.slice(0, ids.indexOf(step))) {
      if (journal.submissions("demo").some((s) => s.stage.id === stage.id)) continue;
      journal.appendStage("demo", stage);
      answered(stage.id);
    }
  };

  let jobs = 0;
  /** The videos of `place`, or of each beat, in every format the film has, made as it is now. */
  const made = async (place: "film/animatic" | "film/renders" | "beats") => {
    buildCueFile(dir);
    const spec = readFilm(dir).film;
    const formats = Object.keys(spec.formats) as Format[];
    for (const beat of place === "beats" ? ["b1", "b2"] : [undefined]) {
      for (const f of formats) {
        const path = beat ? `beats/${beat}/renders/${beat}-${f}.mp4` : `${place}/demo-${f}.mp4`;
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        copyFileSync(video(SIZES[f][0], SIZES[f][1]), join(dir, path));
        const picture = await pictureOf(journal, film, spec, f, beat, new Map());
        const sha256 = await fileDigest(join(dir, path));
        const files = [{ path, sha256, from: { picture, sound: "silent" } }];
        journal.appendJob("demo", {
          id: `j${++jobs}`,
          kind: "assemble",
          status: "done",
          made: files,
        });
      }
    }
  };
  /** A done render of each scene in every format, of the files as they are now. */
  const rendered = async () => {
    for (const beat of ["b1", "b2"]) await keepFrames(journal, film, beat);
  };
  /** What a submit of `step` as the film is says against it; empty when it was taken. */
  const asked = async (step: string): Promise<string> => {
    const answer = await film.process.submit(step);
    return answer.ok ? "" : answer.misses.map((m) => m.message).join("\n");
  };
  /** The same, polished in rounds first where the step asks for them. */
  const submit = (step: string): Promise<string> => {
    // A film made in an earlier order is asked for no polish round.
    if (picksItsLook(stages)) polish(journal, film, step);
    return asked(step);
  };
  const decide = async (step: string, verdict: Verdict = "approve") => {
    const gate = stages.find((s) => s.id === step)?.gate as string;
    film.process.openGate(step);
    await film.process.decide(`demo.${gate}`, verdict);
  };
  /** The grey film sent and approved: the lock. */
  const greyFilm = async () => {
    through("script");
    await made("film/animatic");
    assert.equal(await submit("script"), "");
    await decide("script");
  };
  const kept = (step: string) =>
    journal.submissions("demo").findLast((s) => s.stage.id === step)?.stage;
  return {
    dir,
    journal,
    film,
    films: openedFilms,
    write,
    change,
    through,
    answered,
    made,
    rendered,
    asked,
    submit,
    decide,
    greyFilm,
    kept,
  };
}

export type Rig = Awaited<ReturnType<typeof rig>>;

/** As much of the two files as the changes below touch. */
export interface FilmJson {
  title: string;
  formats: Record<string, ReturnType<typeof format>>;
  world: { seed: number; tokens: Record<string, string>; text: { hook: { en: string } } };
  beats: [{ id: string; dur: number }, { id: string; dur: number }];
  sound: { mix: { maxDbtp: number } };
  sources?: unknown[];
}
export interface BeatJson {
  cues: Record<string, { t: number }>;
  sfx: unknown[];
  roots: Record<string, string>;
}
export const film = (r: Rig, edit: (value: FilmJson) => void) =>
  r.change("film.json", (value) => edit(value as unknown as FilmJson));
export const beat = (r: Rig, id: string, edit: (value: BeatJson) => void) =>
  r.change(`beats/${id}/beat.json`, (value) => edit(value as unknown as BeatJson));
