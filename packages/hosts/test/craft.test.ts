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

  // The painter may change only look/: the pages and move.js are locked with the grey film.
  describe("an example can be given the film's look", () => {
    const pages = [...FILES].filter(([path]) => /^skills\/[^/]+\/examples\/.*\.html$/.test(path));
    const beside = (page: string, file: string) => FILES.get(posix.join(posix.dirname(page), file));

    test("every page loads look.css, and look.js after move.js", () => {
      assert.ok(pages.length > 0, "the pages are read");
      for (const [path, html] of pages) {
        assert.match(html, /<link rel="stylesheet" href="look\/look\.css">/, path);
        assert.match(html, /src="move\.js"><\/script>\s*<script src="look\/look\.js">/, path);
        assert.ok(beside(path, "look/look.css"), `${path}: no look.css`);
        assert.ok(beside(path, "look/look.js"), `${path}: no look.js`);
      }
    });

    test("no colour is in what the grey film locks", () => {
      // A hex or a colour function, a colour passed to fvPage, or a paint set to anything else.
      const colour =
        /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|fvPage\(\s*\{|\b(?:fill|stroke|stop-color|color)["']?\s*:(?!\s*["']none["'])/i;
      let read = 0;
      for (const [path, text] of FILES) {
        if (!/^skills\/[^/]+\/examples\/[^/]+\/(?!look\/).*\.(js|html)$/.test(path)) continue;
        read += 1;
        const code = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
        assert.doesNotMatch(code, colour, path);
      }
      assert.ok(read > pages.length, "the scripts are read");
    });

    test("every part that move.js names is painted by look.css", () => {
      for (const [path] of pages) {
        const move = beside(path, "move.js") ?? "";
        const css = beside(path, "look/look.css") ?? "";
        const named = [
          ...move.matchAll(/\bclass: "([\w-]+)"/g),
          ...move.matchAll(/\b(?:stroke\([\w.]+, |dot\()"([\w-]+)"/g),
        ];
        assert.ok(named.length > 0, `${path}: no part has a name`);
        for (const [, name] of named)
          assert.match(css, new RegExp(`\\.${name}[\\s,]`), `${path}: ${name}`);
      }
    });
  });
});
