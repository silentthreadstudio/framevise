import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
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

describe("the example film's share.sh", () => {
  const VENUS = join(import.meta.dirname, "../../../skills/fv-films/examples/venus");
  let dir = "";
  const at = (...path: string[]) => join(dir, ...path);
  const text = (...path: string[]) => readFileSync(at(...path), "utf8");
  const share = (cwd: string, script: string, ...args: string[]) =>
    spawnSync("sh", [script, ...args], { cwd, encoding: "utf8" });
  const into = (cwd: string, to: string) => share(cwd, join(VENUS, "share.sh"), "into", to);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fv-share-"));
    // What `new` makes.
    mkdirSync(at("film"));
    writeFileSync(at("film/film.json"), "{}");
    writeFileSync(at("film/idea.md"), "");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("copies the film into a new one, without its critique and its idea", () => {
    for (const [cwd, to] of [
      [dir, "film"],
      [dir, "./film"],
      [at("film"), "."],
      [dir, at("film")],
    ] as const) {
      const run = into(cwd, to);
      assert.equal(run.status, 0, `into ${to}: ${run.stderr}${run.stdout}`);
      assert.ok(existsSync(at("film/beats/rose/move.js")), `into ${to}`);
      assert.ok(!existsSync(at("film/critique")), `into ${to}`);
      assert.equal(text("film/idea.md"), "", `into ${to}`);
      rmSync(at("film"), { recursive: true });
      mkdirSync(at("film"));
      writeFileSync(at("film/film.json"), "{}");
      writeFileSync(at("film/idea.md"), "");
    }
  });

  test("copies into a folder whose name begins with a dash", () => {
    mkdirSync(at("-film"));
    writeFileSync(at("-film/film.json"), "{}");
    const run = into(dir, "-film");
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(at("-film/beats/rose/move.js")));
  });

  test("refuses a film that has begun, and changes nothing in it", () => {
    writeFileSync(at("film/idea.md"), "My own words.");
    const idea = into(dir, "film");
    assert.notEqual(idea.status, 0);
    assert.match(idea.stderr, /idea\.md/);

    writeFileSync(at("film/idea.md"), "");
    mkdirSync(at("film/beats"));
    writeFileSync(at("film/script.md"), "My script.");
    const beats = into(dir, "film");
    assert.notEqual(beats.status, 0);
    assert.match(beats.stderr, /beats/);
    assert.equal(text("film/script.md"), "My script.");
    assert.ok(!existsSync(at("film/shared")));

    rmSync(at("film/beats"), { recursive: true });
    const script = into(dir, "film");
    assert.notEqual(script.status, 0);
    assert.match(script.stderr, /script\.md/);
    assert.equal(text("film/script.md"), "My script.");
    assert.ok(!existsSync(at("film/beats")));
  });

  test("refuses a folder that is no film", () => {
    for (const to of ["", "nowhere", "."]) assert.notEqual(into(dir, to).status, 0, `"${to}"`);
  });

  test("keeps the picked look, and never overwrites a look that is there", () => {
    cpSync(VENUS, at("venus"), { recursive: true });
    const again = () => assert.equal(share(at("venus"), "share.sh").status, 0);
    again();
    const first = text("venus/looks/thinlight/look/look.css");
    assert.equal(first, text("venus/shared/look/look.css"));

    cpSync(at("venus/looks/thread/look"), at("venus/shared/look"), { recursive: true });
    again();
    assert.equal(text("venus/beats/rose/look/look.css"), text("venus/looks/thread/look/look.css"));
    assert.equal(text("venus/looks/thinlight/look/look.css"), first);
  });

  test("goes on when the scene of the looks has another name or is gone", () => {
    cpSync(VENUS, at("venus"), { recursive: true });
    rmSync(at("venus/beats/rose"), { recursive: true });
    const gone = share(at("venus"), "share.sh");
    assert.equal(gone.status, 0, gone.stderr);

    const plan = at("venus/styleframes/plan.json");
    writeFileSync(plan, readFileSync(plan, "utf8").replaceAll('"rose"', '"turn"'));
    assert.equal(share(at("venus"), "share.sh").status, 0);
    assert.equal(text("venus/looks/thread/move.js"), text("venus/beats/turn/move.js"));
  });
});
