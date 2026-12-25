/**
 * Polish rounds as a session leaves them: the files in `critique/rounds/`, and the renders that
 * drew a weak scene in another way. For films whose submit asks for them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type FormatId,
  POLISH_PARTS,
  type PolishPart,
  type PolishPlace,
  type PolishRound,
} from "@framevise/spec";
import { polishes, polishMisses } from "../../src/film/polish.ts";
import type { Journal } from "../../src/journal/index.ts";

const PLACES: Record<string, PolishPlace> = {
  script: "animatic",
  beat: "beat",
  critique: "film",
  film: "film",
};

export const roundPath = (place: PolishPlace, n: number) => `critique/rounds/${place}/${n}.json`;

/** The three weak moments of round `n`, all in `scene`. */
const weak = (n: number, scene: string): PolishRound["weakest"] =>
  ["enter", "turn", "rest"].map((name, i) => ({
    id: `${name}-${n}`,
    scenes: [scene],
    from: i,
    to: i + 1,
    part: "shapes",
    why: "it could be any shape",
  }));

/** A whole round `n` of `place`, every part at `score`; past round 0 each moment is redone. */
export function round(
  place: PolishPlace,
  n: number,
  {
    score = 8,
    scene = "b1",
    ...more
  }: Partial<PolishRound> & { score?: number; scene?: string } = {},
): PolishRound {
  return {
    round: n,
    by: "viewer",
    beside: null,
    scores: POLISH_PARTS[place].map((part: PolishPart) => ({
      part,
      score,
      at: 1.5,
      why: "seen at that second",
    })),
    weakest: weak(n, scene),
    redone:
      n === 0
        ? []
        : weak(n - 1, scene).map(({ id }) => ({
            id,
            change: "the dot opens the door",
            kept: "new",
            why: "one thing causes the next",
          })),
    stop: null,
    cause: null,
    ...more,
  };
}

export function writeRound(dir: string, place: PolishPlace, value: PolishRound): void {
  const file = join(dir, roundPath(place, value.round));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

let rows = 0;

/** A done render that drew `scene` as `picture`. */
export function drew(
  journal: Journal,
  slug: string,
  scene: string,
  picture: string,
  formats: readonly FormatId[] = ["9x16", "16x9"],
): void {
  for (const format of formats) {
    journal.appendJob(slug, {
      id: `polish-${++rows}`,
      // Not the renderer's kind: what compares a scene with its last render does not see it.
      kind: "polish",
      status: "done",
      drew: { frames: 1, ms: 1, of: { beat: scene, format, picture: `${picture} ${format}` } },
    });
  }
}

/** Whatever rounds a submit of `step` still asks for, written, with a weak scene drawn anew. */
export function polish(
  journal: Journal,
  film: { slug: string; dir: string },
  step: string,
  scene?: string,
): void {
  if (!polishes(step)) return;
  const place = PLACES[step] as PolishPlace;
  const there = (n: number) => existsSync(join(film.dir, roundPath(place, n)));
  const [first] = JSON.parse(readFileSync(join(film.dir, "film.json"), "utf8")).beats ?? [];
  const named = scene ?? first?.id ?? "b1";
  if (!there(0)) writeRound(film.dir, place, round(place, 0, { score: 5, scene: named }));
  if (step === "critique" || polishMisses(journal, film, step).length === 0) return;
  let n = 1;
  while (there(n)) n++;
  writeRound(film.dir, place, round(place, n, { stop: "at the measure", scene: named }));
  for (const version of ["old", "new"])
    drew(journal, film.slug, named, `${version} ${n} ${++rows}`);
}
