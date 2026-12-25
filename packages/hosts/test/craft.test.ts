import assert from "node:assert/strict";
import { posix } from "node:path";
import { describe, test } from "node:test";
import { readSource } from "../src/index.ts";

/** The craft skills: every page to copy is whole, every link leads somewhere, nothing is too long. */

const FILES = new Map(readSource().files.map((f) => [f.path, f.content]));
const MAX_LINES = 150;

describe("the craft skills", () => {
  test("an example carries its scripts byte for byte", () => {
    const sources = [...FILES].filter(([path]) => /^skills\/[^/]+\/scripts\//.test(path));
    let copies = 0;
    for (const [path, text] of FILES) {
      if (!/^skills\/[^/]+\/examples\//.test(path)) continue;
      const of = sources.filter(([s]) => posix.basename(s) === posix.basename(path));
      if (of.length === 0) continue;
      copies += 1;
      assert.ok(
        of.some(([, source]) => source === text),
        `${path} is not its script`,
      );
    }
    assert.ok(copies > 0, "the examples are read");
  });

  test("every link between files leads to one", () => {
    for (const [path, text] of FILES) {
      if (!path.endsWith(".md")) continue;
      for (const [, target = ""] of text.matchAll(/\]\(([^)#\s]+)\)/g)) {
        if (/^https?:/.test(target)) continue;
        const full = posix.join(posix.dirname(path), target);
        assert.ok(FILES.has(full), `${path}: links to ${target}`);
      }
    }
  });

  test("every agent and skill named in a text ships", () => {
    const ships = new Set(["fv-loop"]);
    for (const path of FILES.keys()) {
      const name = /^(?:agents|skills)\/(fv-[a-z-]+)/.exec(path)?.[1];
      if (name) ships.add(name);
    }
    for (const [path, text] of FILES) {
      for (const [name] of text.matchAll(/\bfv-[a-z]+(?:-[a-z]+)*\b/g)) {
        assert.ok(ships.has(name), `${path}: ${name} does not ship`);
      }
    }
  });

  test("a skill's first page stays short", () => {
    for (const [path, text] of FILES) {
      if (!path.endsWith("/SKILL.md")) continue;
      const lines = text.trimEnd().split("\n").length;
      assert.ok(lines <= MAX_LINES, `${path}: ${lines} lines`);
    }
  });
});
