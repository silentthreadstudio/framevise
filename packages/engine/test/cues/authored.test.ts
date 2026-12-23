/**
 * An authored film from its cues to its deliverable, through the engine's own jobs: rendered by a
 * stand-in, mixed by the audio worker and assembled, then mixed again with its frames gone.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type FormatId } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createWork } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { localExec, run } from "../../src/media/exec.ts";
import { loudness } from "../../src/media/measure.ts";
import { soundFolder } from "../../src/media/sound.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch, tone } from "../media/fixtures.ts";

const tmp = scratch("fv-authored-");
const FORMATS = { "16x9": [96, 64], "9x16": [64, 96] } as const;

/** Frames of the composition's picture, moving so that the encoded stream has something in it. */
const RENDERER = `
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

function put(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}

/** Two authored beats of 1 and 2 s, with music and an effect on each. */
async function authored(dir: string): Promise<void> {
  const rows: string[] = [];
  const asset = async (id: string, make: (path: string) => Promise<unknown>) => {
    const path = `sound/${id}.wav`;
    mkdirSync(join(dir, "sound"), { recursive: true });
    await make(join(dir, path));
    const sha256 = await fileDigest(join(dir, path));
    rows.push(
      JSON.stringify({
        id,
        kind: "audio",
        files: [{ path, sha256 }],
        tool: "ffmpeg",
        capability: "sfx",
        provider: "user",
        cost: { credits: 0 },
        licence: { id: "own", commercial: "yes" },
        made: { at: "2026-01-01T00:00:00Z" },
      }),
    );
  };
  await asset("track", (path) => tone(path, 6, 220));
  await asset("click", (path) =>
    ffmpeg(["-f", "lavfi", "-i", "aevalsrc=0.6*sin(2*PI*900*t)*exp(-t*30):s=48000:d=0.3", path]),
  );
  const format = ([w, h]: readonly [number, number]) => {
    const all = { x: 0, y: 0, w, h };
    const safe = { title: all, action: all, captions: all };
    return { w, h, safe, floors: { textPx: 24, labelCapPx: 24 } };
  };
  put(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "authored",
    title: "authored",
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: { "16x9": format(FORMATS["16x9"]), "9x16": format(FORMATS["9x16"]) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [
      { id: "b1", dur: 1, dir: "beats/b1" },
      { id: "b2", dur: 2, dir: "beats/b2" },
    ],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      music: { asset: "track" },
    },
  });
  for (const beat of ["b1", "b2"]) {
    const sfx = { id: "tap", at: { t: 0.4 }, asset: "click", gainDb: -12, kind: "action" };
    put(join(dir, `beats/${beat}/beat.json`), {
      id: beat,
      triggers: { hit: { t: 0.4 } },
      cues: {},
      sfx: [{ ...sfx, what: "a tap" }],
      roots: { "16x9": `beats/${beat}/16x9.html`, "9x16": `beats/${beat}/9x16.html` },
    });
    for (const [name, [w, h]] of Object.entries(FORMATS)) {
      put(join(dir, `beats/${beat}/${name}.html`), "<html></html>");
      await ffmpeg([
        ...["-f", "lavfi", "-i", `testsrc2=s=${w}x${h}`, "-frames:v", "1"],
        join(dir, `beats/${beat}/${name}.html.png`),
      ]);
    }
  }
  writeFileSync(join(dir, "manifest.jsonl"), `${rows.join("\n")}\n`);
}

/** The bytes of one stream of a file, as a digest of its packets. */
async function stream(file: string, which: "v" | "a"): Promise<string> {
  const { lines } = await run(localExec, [
    ...["ffmpeg", "-v", "error", "-i", file, "-map", `0:${which}:0`, "-c", "copy"],
    ...["-f", "framemd5", "-"],
  ]);
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

describe("an authored film", () => {
  after(tmp.cleanup);

  test("is mixed to its target in the file, in each beat and format, and again without frames", {
    timeout: 600_000,
  }, async () => {
    const dir = join(tmp.dir, "authored");
    await authored(dir);
    const { film: spec, beats, words } = readFilm(dir);
    assert.ok("beats" in spec);
    const cues = buildCues({ film: spec, beats, words });
    assert.deepEqual(cues.issues, []);
    put(join(dir, "cues.json"), cues.table);

    put(join(tmp.dir, "renderer.mjs"), RENDERER);
    const journal = openJournal(join(tmp.dir, "journal.db"));
    const home = join(tmp.dir, "home");
    writeRegistry([{ dir, definition: stageGraph() }], home);
    const films = openFilms({
      journal,
      registry: join(home, "films.json"),
      onProjectionError: () => {},
      log: () => {},
    });
    const film = films.byDir(dir);
    for (const stage of stageGraph().stages) {
      if (stage.id === "beat") break;
      journal.appendStage("authored", stage);
      if (!stage.gate) continue;
      const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
      const gate = { gate_id: `authored.${stage.gate}`, stage: stage.id };
      journal.appendGate("authored", { ...gate, status: "decided", decision });
    }
    const work = createWork({
      journal,
      log: () => {},
      hyperframes: { cli: () => [process.execPath, join(tmp.dir, "renderer.mjs")] },
      headroom: { read: async () => ({ load: 0, freePct: 100 }) },
      totalMemGb: 16,
      freeDiskGb: () => 100,
    });
    try {
      const ok = <T extends { status: string }>(response: T) => {
        assert.equal(response.status, "done", JSON.stringify(response));
        return response;
      };
      const request = { film: dir };
      ok(await work.render(film, { ...request, target: "all" }));
      ok(await work.mix(film, request));
      ok(await work.assemble(film, request));
      const paths = (["16x9", "9x16"] as const).map(
        (format: FormatId) => [format, `film/renders/authored-${format}.mp4`] as const,
      );
      for (const [format, path] of paths) {
        const { lufs, dbtp } = await loudness(join(dir, path), localExec);
        assert.ok(Math.abs(lufs - -16) <= 0.5, `${format}: ${lufs} LUFS`);
        assert.ok(dbtp <= -1, `${format}: ${dbtp} dBTP`);
      }

      const beat = ok(await work.mix(film, { ...request, beat: "b2" }));
      assert.equal(beat.status, "done");
      if (beat.status !== "done") return;
      assert.deepEqual(
        beat.outputs.map((o) => [o.beat, o.format, o.path]),
        paths.map(([format]) => ["b2", format, soundFolder(`beats/b2/renders/b2-${format}.mp4`)]),
      );

      const [, path] = paths[0] as (typeof paths)[number];
      const file = join(dir, path);
      const before = [await stream(file, "v"), await stream(file, "a")];
      rmSync(join(dir, ".fv/frames"), { recursive: true });
      const json = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
      json.sound.mix.targetLufs.film = -20;
      put(join(dir, "film.json"), json);
      ok(await work.mix(film, request));
      ok(await work.assemble(film, request));
      assert.equal(await stream(file, "v"), before[0], "the picture stream is copied");
      assert.notEqual(await stream(file, "a"), before[1], "the sound is new");
      const { lufs } = await loudness(file, localExec);
      assert.ok(Math.abs(lufs - -20) <= 0.5, `${lufs} LUFS`);

      // With the frames gone, a beat changed since the video was made leaves no picture to copy.
      put(join(dir, "beats/b2/16x9.html"), "<html>another picture</html>");
      await assert.rejects(work.assemble(film, request), (e: unknown) => {
        const said = JSON.stringify((e as { body?: unknown }).body);
        assert.match(said, /run framevise render b2/);
        return true;
      });
    } finally {
      await work.close();
    }
  });
});
