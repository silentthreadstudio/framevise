import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readSource } from "../src/index.ts";

/** The technique library's shape: every entry indexed, complete and short (T49). */

const ROOT = "skills/fv-techniques/";
const SKILL = "SKILL.md";
/** A reference that is not an entry: tool traps the entries link to. */
const TRAPS = "references/svg-traps.md";
const MAX_LINES = 30;
const MAX_WORDS = 300;
const MAX_RULES = 6;

const SECTIONS = [
  "Job:",
  "The viewer:",
  "Use when:",
  "Not when:",
  "Write first:",
  "Rules",
  "Build it:",
  "Sound:",
  "Serves:",
  "Fails when:",
  "Check:",
];

type Library = Record<string, string>;

/** The text under a `## heading`, up to the next one. */
const part = (text: string, heading: string) =>
  (text.split(`\n## ${heading}\n`)[1] ?? "").split("\n## ")[0] ?? "";

/** The missing sections and broken limits of one entry, its title line included. */
function entryProblems(name: string, text: string): string[] {
  const body = text.trim();
  const found: string[] = [];
  for (const section of SECTIONS) {
    const present =
      section === "Rules"
        ? /^Rules\n- \S/m.test(body)
        : new RegExp(`^${section} \\S`, "m").test(body);
    if (!present) found.push(`${name}: section "${section}" is missing`);
  }
  const lines = body.split("\n").length;
  const words = body.split(/\s+/).length;
  const rules = (body.split(/^Rules$/m)[1] ?? "").split("\n\n")[0]?.match(/^- /gm)?.length ?? 0;
  if (lines > MAX_LINES) found.push(`${name}: ${lines} lines`);
  if (words > MAX_WORDS) found.push(`${name}: ${words} words`);
  if (rules > MAX_RULES) found.push(`${name}: ${rules} rules`);
  return found;
}

/** Everything wrong with a library, given as its files by path inside the skill folder. */
function problems(library: Library): string[] {
  const skill = library[SKILL] ?? "";
  const found: string[] = [];

  const basics = part(skill, "The three basics").split(/^### /m).slice(1);
  if (basics.length !== 3) found.push(`${SKILL}: ${basics.length} basics`);
  for (const basic of basics) {
    found.push(...entryProblems(basic.split("\n")[0] ?? "", `### ${basic}`));
  }

  const indexed = new Map<string, string>();
  let job = "";
  for (const line of part(skill, "Index").split("\n")) {
    if (line.startsWith("### ")) job = line.slice(4).toLowerCase();
    else if (line.startsWith("- ")) {
      const m = /^- .+ → \[[^\]]+\]\((references\/[\w-]+\.md)\)\. Not: .+$/.exec(line);
      if (!m?.[1]) found.push(`${SKILL}: index line "${line}" is not "need → entry. Not: …"`);
      else indexed.set(m[1], job);
    }
  }

  const entries = Object.keys(library).filter((p) => p !== SKILL && p !== TRAPS);
  for (const path of entries) {
    const text = library[path] ?? "";
    found.push(...entryProblems(path, text));
    if (!text.startsWith("# ")) found.push(`${path}: title is missing`);
    const group = indexed.get(path);
    if (group === undefined) found.push(`${path}: not in the index`);
    else if (!text.includes(`\nJob: ${group}\n`)) found.push(`${path}: not under its job`);
  }
  for (const path of indexed.keys()) {
    if (!(path in library)) found.push(`${SKILL}: the index names a missing file, ${path}`);
  }

  for (const [path, text] of Object.entries(library)) {
    for (const [, target = ""] of text.matchAll(/\]\(([^)]+\.md)\)/g)) {
      const full = path === SKILL ? target : `references/${target}`;
      if (!(full in library)) found.push(`${path}: links to a missing file, ${target}`);
    }
  }
  if (!entries.some((p) => library[p]?.includes("](svg-traps.md)"))) {
    found.push(`${TRAPS}: no entry links to it`);
  }
  return found;
}

const LIBRARY: Library = Object.fromEntries(
  readSource()
    .files.filter((f) => f.path.startsWith(ROOT))
    .map((f) => [f.path.slice(ROOT.length), f.content]),
);

const ENTRY = "references/match-cut.md";

/** The shipped library with one file replaced, or removed when `text` is undefined. */
function changed(path: string, edit: (text: string) => string | undefined): string[] {
  const next = edit(LIBRARY[path] ?? "");
  const library = { ...LIBRARY };
  if (next === undefined) delete library[path];
  else library[path] = next;
  return problems(library);
}

describe("the technique library", () => {
  test("every entry is indexed, complete and within its limits", () => {
    assert.ok(ENTRY in LIBRARY, "the library is read");
    assert.deepEqual(problems(LIBRARY), []);
  });

  test("an entry left out of the index fails", () => {
    const found = changed(SKILL, (t) => t.replace(/^- .*match-cut\.md.*\n/m, ""));
    assert.deepEqual(found, [`${ENTRY}: not in the index`]);
  });

  test("an index line naming a missing file fails", () => {
    const found = changed(ENTRY, () => undefined);
    assert.ok(found.includes(`${SKILL}: the index names a missing file, ${ENTRY}`), `${found}`);
  });

  test("a missing section fails, in an entry and in a basic", () => {
    assert.deepEqual(
      changed(ENTRY, (t) => t.replace(/^Sound:.*\n/m, "")),
      [`${ENTRY}: section "Sound:" is missing`],
    );
    assert.deepEqual(
      changed(SKILL, (t) => t.replace(/^Check:.*\n/m, "")),
      ['Timing by role: section "Check:" is missing'],
    );
  });

  test("an entry passes at 30 lines and 300 words, and fails one past either", () => {
    const lines = (LIBRARY[ENTRY] ?? "").trim().split("\n").length;
    const words = (LIBRARY[ENTRY] ?? "").trim().split(/\s+/).length;
    const padLines = (n: number) => (t: string) => `${t.trim()}${"\nx".repeat(n - lines)}\n`;
    const padWords = (n: number) => (t: string) => `${t.trim()}${" x".repeat(n - words)}\n`;
    assert.deepEqual(changed(ENTRY, padLines(30)), []);
    assert.deepEqual(changed(ENTRY, padLines(31)), [`${ENTRY}: 31 lines`]);
    assert.deepEqual(changed(ENTRY, padWords(300)), []);
    assert.deepEqual(changed(ENTRY, padWords(301)), [`${ENTRY}: 301 words`]);
  });

  test("a link to a missing traps file fails", () => {
    const found = changed(TRAPS, () => undefined);
    assert.ok(
      found.some((f) => f.endsWith("links to a missing file, svg-traps.md")),
      `${found}`,
    );
  });

  test("says WebGL fluids are unavailable: no film can opt into the GPU", () => {
    const traps = LIBRARY[TRAPS] ?? "";
    assert.match(traps, /WebGL fluids are not available/);
    assert.doesNotMatch(traps, /opts? into the GPU/);
  });

  test("says which way the dimming number counts", () => {
    assert.match(LIBRARY["references/point-at-one-thing.md"] ?? "", /percent opacity/);
  });

  test("writes every untested number as a starting value", () => {
    const basics = part(LIBRARY[SKILL] ?? "", "The three basics");
    const entries = Object.entries(LIBRARY).filter(([path]) => path !== SKILL && path !== TRAPS);
    const bare = [[SKILL, basics], ...entries].flatMap(([path, text = ""]) =>
      text
        .split("\n")
        .filter((line) => /\d/.test(line) && !/start near/i.test(line))
        .map((line) => `${path}: ${line}`),
    );
    assert.deepEqual(bare, []);
  });
});
