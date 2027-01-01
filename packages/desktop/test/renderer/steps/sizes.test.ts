/** The six steps are written in the named sizes, two weights and named corners, all of them tokens. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const RENDERER = resolve(import.meta.dirname, "../../../src/renderer");
const STEPS = join(RENDERER, "features/steps");
const PARTS = join(RENDERER, "shared/ui/parts.css");

const SIZE = String.raw`var\(--type-(?:label|fit|body|heading|title|display|lead|count|say|page-long|page|hero-mid|hero|over-question-long|over-question)\)`;
const WEIGHT = String.raw`var\(--weight-(?:plain|strong)\)`;
const CORNER = String.raw`var\(--(?:radius-(?:small|card|float|mark|thumb|key|picture|bar)|round)\)`;

/** What each property may say. */
const MAY: [RegExp, RegExp][] = [
  // On Explore's table a size is held against how far it is zoomed.
  [
    /^(?:font-size|--lead)$/,
    new RegExp(`^(?:inherit|var\\(--lead\\)|${SIZE}|calc\\(${SIZE} \\* var\\(--back\\)\\))$`),
  ],
  [/^font$/, new RegExp(`^(?:inherit|(?:${WEIGHT} )?${SIZE} / [\\w.]+ var\\(--(?:mono|font)\\))$`)],
  [/^font-weight$/, new RegExp(`^(?:inherit|${WEIGHT})$`)],
  [
    /^(?:border-(?:[a-z]+-){0,2}radius|--round)$/,
    new RegExp(`^(?:inherit|50%|(?:(?:0|${CORNER}) ?)+)$`),
  ],
];

/** Every other size, but where the words are part of a film's picture, which a comment says. */
function others(css: string): string[] {
  const own = css.replace(/\/\* In a film's picture:[^*]*\*\/\s*font-size:[^;]+;/g, "");
  return [...own.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([\w-]+):\s*([^;{}]+);/g)]
    .filter(([, name = "", value = ""]) =>
      MAY.some(([property, may]) => property.test(name) && !may.test(value.trim())),
    )
    .map(([all]) => all);
}

test("no step has a size, a weight or a corner of its own", () => {
  const sheets = readdirSync(STEPS, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".css"))
    .map((name) => join(STEPS, name));
  expect(sheets.length).toBeGreaterThan(8);
  for (const path of [...sheets, PARTS]) {
    expect([path, others(readFileSync(path, "utf8"))]).toEqual([path, []]);
  }
});

test("nor does a part write one beside its sheet", () => {
  for (const name of readdirSync(STEPS, { recursive: true, encoding: "utf8" })) {
    if (!name.endsWith(".tsx")) continue;
    const source = readFileSync(join(STEPS, name), "utf8");
    expect([name, source.match(/\b(?:fontSize|fontWeight|borderRadius)\b/g) ?? []]).toEqual([
      name,
      [],
    ]);
  }
});

test("another size is found, and a film's own letters are let be", () => {
  expect(others("a { font-size: 15px; }")).toHaveLength(1);
  expect(others("a { font: 600 13px / 1 var(--mono); }")).toHaveLength(1);
  expect(others("a { font-weight: 500; border-radius: 7px; }")).toHaveLength(2);
  expect(others("a { border-radius: 0 0 var(--radius-card); }")).toEqual([]);
  expect(others("a {\n  /* In a film's picture: large. */\n  font-size: 90px;\n}")).toEqual([]);
});
