import assert from "node:assert/strict";
import { posix } from "node:path";
import { describe, test } from "node:test";
import { readSource } from "../src/index.ts";

/** The craft skills: every page to copy is whole, every link leads somewhere, nothing is too long. */

const FILES = new Map(readSource().files.map((f) => [f.path, f.content]));
const MAX_LINES = 150;
const uncommented = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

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
    // A storyboard's page is not one of them: it is held shapes, and no look comes after it.
    const pages = [...FILES].filter(([path]) =>
      /^skills\/[^/]+\/examples\/(?!.*\/sketches\/).*\.html$/.test(path),
    );
    // A whole film holds what its scenes share once, in shared/, and its share.sh copies it.
    const beside = (page: string, file: string) =>
      FILES.get(posix.join(posix.dirname(page), file)) ??
      FILES.get(posix.join(posix.dirname(page), "../../shared", file));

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
        if (!/^skills\/[^/]+\/examples\/(?!.*\/(?:look|sketches)\/).*\.(js|html)$/.test(path))
          continue;
        read += 1;
        const code = uncommented(text);
        assert.doesNotMatch(code, colour, path);
      }
      assert.ok(read > pages.length, "the scripts are read");
    });

    const parts = (text = "") => {
      const code = uncommented(text);
      return [
        ...code.matchAll(/\bclass: "([\w-]+)"/g),
        ...code.matchAll(/\b(?:stroke\([\w.]+, |dot\()"([\w-]+)"/g),
      ].map(([, name]) => name);
    };
    const paints = (css: string | undefined, names: (string | undefined)[], where: string) => {
      assert.ok(names.length > 0, `${where}: no part has a name`);
      for (const name of names)
        assert.match(css ?? "", new RegExp(`\\.${name}[\\s,]`), `${where}: ${name}`);
    };

    test("every part that move.js names is painted by look.css", () => {
      for (const [path] of pages) {
        const drawn = [...parts(beside(path, "move.js")), ...parts(beside(path, "sky.js"))];
        paints(beside(path, "look/look.css"), drawn, path);
      }
    });

    test("a whole film's plain paint and other looks paint what its scenes share", () => {
      const films = [...FILES.keys()].filter((path) => /\/examples\/[^/]+\/film\.json$/.test(path));
      assert.ok(films.length > 0, "a film is read");
      for (const film of films) {
        const dir = posix.dirname(film);
        const looks = [...FILES].filter(
          ([path]) =>
            path.startsWith(`${dir}/`) && /\/(?:plain|looks\/[^/]+)\/look\/look\.css$/.test(path),
        );
        assert.ok(looks.length > 1, `${dir}: the plain paint and another look`);
        const shared = [...FILES]
          .filter(([path]) => posix.dirname(path) === `${dir}/shared`)
          .flatMap(([, code]) => parts(code));
        for (const [path, css] of looks) paints(css, shared, path);
      }
    });
  });

  test("a whole film's page loads only what its folder or shared/ holds", () => {
    let read = 0;
    for (const [path, html] of FILES) {
      if (!/\/examples\/[^/]+\/beats\/.*\.html$/.test(path)) continue;
      for (const [, file = ""] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        if (file === "times.js") continue; // `framevise cues build` writes it
        read += 1;
        const here = posix.dirname(path);
        const found = [here, posix.join(here, "../../shared")].map((at) => posix.join(at, file));
        assert.equal(found.filter((at) => FILES.has(at)).length, 1, `${path}: ${file}`);
      }
    }
    assert.ok(read > 0, "a film's pages are read");
  });

  test("a whole film's shared drawing reads all that a scene hands to it", () => {
    let read = 0;
    for (const [path, code] of FILES) {
      const dir = /^(.*\/examples\/[^/]+)\/beats\/[^/]+\/move\.js$/.exec(path)?.[1];
      if (!dir) continue;
      const readers = [...FILES]
        .filter(([p]) => p === `${dir}/sound.mjs` || p.startsWith(`${dir}/shared/`))
        .map(([, text]) => text)
        .join("\n");
      // What `sky.play((t) => { … return { … } })` gives back: one key a line.
      for (const [, given = ""] of code.matchAll(/^ {2}return \{\n([\s\S]*?)^ {2}\};\n\}\);/gm)) {
        for (const [, key] of given.matchAll(/^ {4}(\w+)(?=[,:])/gm)) {
          read += 1;
          // `s.key`, `change("key", t)`, or taken out of the state: `{ key } = s`, `({ key = …, ...s }) =>`.
          const taken = `\\{[^{}]*\\b${key}\\b[^{}]*\\}(?: = s\\b|\\) =>)`;
          assert.ok(
            new RegExp(`\\.${key}\\b|"${key}"|${taken}`).test(readers),
            `${path}: ${key} is not read`,
          );
        }
      }
    }
    assert.ok(read > 0, "the scenes are read");
  });
});
