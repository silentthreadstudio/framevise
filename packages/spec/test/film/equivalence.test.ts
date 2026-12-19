import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Film, type FilmInput, validateFilm } from "../../src/index.ts";
import { fixtureNames, loadFixture } from "../load-fixture.ts";

/**
 * Picking the branch before parsing must not change which films pass: on JSON input,
 * `validateFilm` refuses film.json exactly when `Film` does. Seeded, so a failure replays.
 */

type Key = string | number;
type Container = Record<Key, unknown>;
const isContainer = (x: unknown): x is Container => typeof x === "object" && x !== null;

/** A fixed linear congruential generator: the same cases on every run. */
function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  return { next, pick };
}

const JUNK: readonly (() => unknown)[] = [
  () => null,
  () => 0,
  () => -1,
  () => 29,
  () => 24,
  () => 1.5,
  () => "",
  () => "x",
  () => "16x9",
  () => true,
  () => [],
  () => [1],
  () => ({}),
  () => ({ kind: "voice" }),
  () => ({ kind: "authored" }),
  () => ({ w: 1 }),
  () => JSON.parse('{"__proto__": 1}'),
  () => "beats/b1/",
];

function paths(x: unknown, at: Key[] = [], out: Key[][] = []): Key[][] {
  out.push(at);
  if (Array.isArray(x)) {
    for (const [i, v] of x.entries()) paths(v, [...at, i], out);
  } else if (isContainer(x)) for (const k of Object.keys(x)) paths(x[k], [...at, k], out);
  return out;
}

const get = (x: unknown, path: Key[]): unknown =>
  path.reduce<unknown>((v, k) => (isContainer(v) ? v[k] : undefined), x);

/** One random edit: delete, retype, add a key, add an own __proto__, copy a subtree, empty an array. */
function mutate(root: unknown, rng: ReturnType<typeof random>): unknown {
  const all = paths(root);
  const path = rng.pick(all);
  const key = path.at(-1);
  const parent = get(root, path.slice(0, -1));
  if (key === undefined || !isContainer(parent)) return rng.next() < 0.5 ? rng.pick(JUNK)() : root;
  const op = Math.floor(rng.next() * 7);
  if (op === 0) {
    if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];
  } else if (op === 1) parent[key] = rng.pick(JUNK)();
  else if (op === 2 && !Array.isArray(parent)) {
    parent[rng.pick(["extra", "beats", "composition", "fps", "id"])] = rng.pick(JUNK)();
  } else if (op === 3 && !Array.isArray(parent)) {
    Object.defineProperty(parent, "__proto__", {
      value: rng.pick(JUNK)(),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  } else if (op === 4) parent[key] = structuredClone(get(root, rng.pick(all)) ?? null);
  else if (op === 5 && Array.isArray(parent)) parent.length = 0;
  else parent[key] = rng.pick([24, 25, 30, 60, 29, "24", null]);
  return root;
}

const filmRefused = (input: FilmInput) =>
  validateFilm(input).some((i) => i.rule === "shape" && i.file === "film.json");

/** Every fixture, plus the beats of one kind grafted onto the other. */
function sources(): FilmInput[] {
  const beat = loadFixture("valid/beat-film").film as Container;
  const windowed = loadFixture("valid/windowed-film").film as Container;
  const { beats, ...beatRest } = beat;
  return [
    ...fixtureNames().map(loadFixture),
    { film: { ...windowed, beats } },
    { film: { ...beatRest, composition: windowed.composition } },
  ];
}

describe("validateFilm refuses film.json exactly when Film does", () => {
  test("on every fixture and graft", () => {
    for (const input of sources()) {
      assert.equal(filmRefused(input), !Film.safeParse(input.film).success);
    }
  });

  test("on 2000 seeded mutations", () => {
    const rng = random(12345);
    const inputs = sources();
    const mismatches: string[] = [];
    let accepted = 0;
    for (let i = 0; i < 2000; i++) {
      const input = rng.pick(inputs);
      let film = structuredClone(input.film);
      for (let edits = 1 + Math.floor(rng.next() * 4); edits > 0; edits--) film = mutate(film, rng);
      const ok = Film.safeParse(film).success;
      if (ok) accepted++;
      if (filmRefused({ ...input, film }) === ok) mismatches.push(JSON.stringify(film));
    }
    assert.deepEqual(mismatches.slice(0, 3), []);
    // Both verdicts must occur, or the run proves nothing.
    assert.ok(accepted > 0 && accepted < 2000, `Film accepted ${accepted} of 2000`);
  });
});
