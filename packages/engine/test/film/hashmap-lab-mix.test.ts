/**
 * Local-only: the hash map, imported, places every effect where the approved mix played it, in
 * each format. The approved rule is the lab's own (`film/build.py`, `events(fmt)`): an effect at
 * the 16:9 time of a cue the beat times per format moves to that cue's time in the format (b6's
 * typing, 0.2 s later in 9:16 and 1:1). Skips unless FV_HASHMAP_LAB points at the lab's
 * `projects/hashmap` folder; the film is imported into a temp folder, and the lab is only read.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { FormatId } from "@framevise/spec";
import { buildCues } from "../../src/cues/index.ts";
import { importHashmap, readFilm } from "../../src/film/index.ts";
import { beatStarts, type PlacedEffect, placeEffects } from "../../src/media/mix.ts";
import { test } from "../helpers/deadline.ts";

const LAB = process.env.FV_HASHMAP_LAB ?? "";
const present = LAB !== "" && existsSync(join(LAB, "film", "edl.md"));
const skip = present
  ? false
  : "set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map mix placement";

const FORMATS: FormatId[] = ["16x9", "9x16", "1x1"];
const round4 = (t: number) => Math.round(t * 1e4) / 1e4;
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** Each lab effect's film time in `format` by the approved rule, keyed `<beat> s<index>`. */
function approved(beats: readonly string[], starts: Map<string, number>, format: FormatId) {
  const out = new Map<string, number>();
  for (const beat of beats) {
    const sfx = join(LAB, "beats", beat, "sfx.json");
    if (!existsSync(sfx)) continue;
    const file = join(LAB, "beats", beat, "beat.json");
    const cues = (existsSync(file) ? (read(file).cues ?? {}) : {}) as Record<string, unknown>;
    const perFormat = new Map<number, number>();
    for (const v of Object.values(cues)) {
      if (v && typeof v === "object" && !Array.isArray(v) && "16x9" in v && format in v) {
        const times = v as Record<string, number>;
        perFormat.set(round4(times["16x9"] ?? 0), times[format] ?? 0);
      }
    }
    for (const [i, e] of (read(sfx).events as { t: number }[]).entries()) {
      out.set(`${beat} s${i}`, (starts.get(beat) ?? 0) + (perFormat.get(round4(e.t)) ?? e.t));
    }
  }
  return out;
}

describe("the hash map's effects in each format's mix (local-only)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "fv-hashmap-mix-"));
  after(() => rmSync(tmp, { recursive: true, force: true }));

  test("every effect starts where the approved mix plays it, in every format", {
    skip,
    timeout: 120_000,
  }, async () => {
    const to = join(tmp, "films", "hashmap");
    await importHashmap({ from: LAB, to });
    const folder = readFilm(to);
    assert.ok("beats" in folder.film);
    const { film, beats, words } = folder;
    const { table, issues } = buildCues({ film, beats, words });
    assert.deepEqual(issues, []);
    // No effect is aligned peak+1f, so no file is decoded: any file stands in for every asset.
    const file = join(LAB, "beats", "b6-collision", "audio", "glance-tick.wav");
    const assets = Object.fromEntries(
      Object.values(beats).flatMap((b) => b.sfx.map((x) => [x.asset, file])),
    );
    const starts = beatStarts(film);
    const ids = film.beats.map((b) => b.id);
    const placed: Partial<Record<FormatId, PlacedEffect[]>> = {};
    const off: string[] = [];
    for (const format of FORMATS) {
      const plan = {
        film,
        beats,
        table,
        assets,
        deliverable: "film" as const,
        format,
        outDir: tmp,
      };
      placed[format] = await placeEffects(plan);
      const want = approved(ids, starts, format);
      for (const e of placed[format] ?? []) {
        const at = want.get(`${e.beat} ${e.id}`);
        if (at === undefined || Math.abs(at - e.at) > 1e-3) {
          off.push(`${format} ${e.beat} ${e.id}: at ${e.at}, approved ${at}`);
        }
      }
    }
    assert.deepEqual(off, []);
    assert.equal(placed["16x9"]?.length, 223);
    const moved = (placed["9x16"] ?? []).filter((e, i) => e.at !== placed["16x9"]?.[i]?.at);
    assert.deepEqual(
      moved.map((e) => `${e.beat} ${e.id}`),
      ["b6-collision s1"],
      "b6's typing is the one effect timed per format",
    );
  });
});
