/**
 * The continuity check on film folders made here: scene pages with empty named holders, and no
 * render. What matters most: a carry that is not kept fails, and nothing unread passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat, BeatFilm, BeatRef, FormatId } from "@framevise/spec";
import { checkContinuity, pageNames } from "../../src/checks/continuity.ts";
import { runChecks } from "../../src/checks/run.ts";
import { TEXT_MAX_BYTES } from "../../src/film/fingerprint.ts";
import { readFilm } from "../../src/film/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { apart } from "../helpers/apart.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-continuity-");
after(tmp.cleanup);

const holder = (names: string) => `<div data-k="${names}"></div>`;

function put(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

let made = 0;

/**
 * A film of the beats given, each with what its plan adds and its page per format; a page that is
 * undefined is not written.
 */
function folder(
  beats: [Partial<BeatRef>, ...(string | undefined)[]][],
  formats: FormatId[] = ["16x9"],
): string {
  const dir = join(tmp.dir, `f${made++}`);
  const refs = beats.map(([part], i) => ({ ...beatRef(`b${i + 1}`, 1), ...part }));
  const f: BeatFilm = { ...film(refs, { formats, driver: { kind: "authored" } }) };
  put(dir, "film.json", JSON.stringify(f));
  beats.forEach(([, ...pages], i) => {
    const id = `b${i + 1}`;
    const roots = Object.fromEntries(formats.map((x) => [x, `beats/${id}/${x}.html`]));
    const b: Beat = { ...beat(id, {}), roots };
    put(dir, `beats/${id}/beat.json`, JSON.stringify(b));
    formats.forEach((x, k) => {
      const page = pages[k];
      if (page !== undefined) put(dir, `beats/${id}/${x}.html`, page);
    });
  });
  return dir;
}

const carries = (element: string, becomes?: string): Partial<BeatRef> => ({
  carries: [{ element, how: "moves", ...(becomes ? { becomes } : {}) }],
});
const HARD: Partial<BeatRef> = { transitionIn: { kind: "hard-cut", reason: "a new place" } };

const findings = (dir: string) => checkContinuity(readFilm(dir)).findings;
const oks = (dir: string) => findings(dir).map((f) => f.ok);

describe("checkContinuity", () => {
  test("passes a change whose carried element is in both pages, by id or data-k", () => {
    const dir = folder([
      [carries("route"), '<svg><path id="route"/></svg>'],
      [{}, holder("map route")],
    ]);
    const r = checkContinuity(readFilm(dir));
    assert.deepEqual(oks(dir), [true]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.files, ["beats/b1/16x9.html", "beats/b2/16x9.html"]);
  });

  test("looks for element going out and for becomes coming in", () => {
    const pages = (a: string, b: string) =>
      folder([
        [carries("dot", "hand"), holder(a)],
        [{}, holder(b)],
      ]);
    assert.deepEqual(oks(pages("dot", "hand")), [true]);
    assert.deepEqual(oks(pages("dot", "dot")), [false]);
    assert.deepEqual(oks(pages("hand", "hand")), [false]);
  });

  test("fails nothing carried and no hard cut, naming both beats and the format", () => {
    const dir = folder([
      [carries("a"), holder("a")],
      [{}, holder("a")],
      [{}, holder("a")],
    ]);
    const [first, second] = findings(dir);
    assert.equal(first?.ok, true);
    assert.equal(second?.ok, false);
    assert.equal(second?.format, "16x9");
    assert.match(second?.message ?? "", /nothing carries from beat b2 into beat b3 .*16x9/);
    assert.match(second?.message ?? "", /carries.*hard-cut/);
  });

  test("passes a declared hard cut with nothing carried", () => {
    const dir = folder([
      [carries("a"), holder("a")],
      [{}, holder("a")],
      [HARD, holder("z")],
    ]);
    assert.deepEqual(oks(dir), [true, true]);
  });

  test("fails a broken carry even beside a good one, and into a hard cut", () => {
    const two: Partial<BeatRef> = {
      carries: [
        { element: "a", how: "stays" },
        { element: "gone", how: "stays" },
      ],
    };
    for (const next of [{}, HARD]) {
      const dir = folder([
        [two, holder("a gone")],
        [next, holder("a")],
      ]);
      const [f, ...rest] = findings(dir);
      assert.deepEqual(rest, []);
      assert.equal(f?.ok, false);
      assert.match(f?.message ?? "", /"gone".*beat b1 .*beat b2.*16x9/);
    }
  });

  test("judges every carry in every format", () => {
    const dir = folder(
      [
        [carries("a"), holder("a"), holder("a")],
        [{}, holder("a"), holder("b")],
      ],
      ["16x9", "9x16"],
    );
    assert.deepEqual(
      findings(dir).map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
    const only = checkContinuity(readFilm(dir), { formats: ["16x9"] });
    assert.deepEqual(
      only.findings.map((f) => f.ok),
      [true],
    );
  });

  test("does not judge a film with no carries anywhere, hard cuts or not", () => {
    const dir = folder([
      [{ carries: [] }, ""],
      [HARD, ""],
      [{}, ""],
    ]);
    const [f, ...rest] = findings(dir);
    assert.deepEqual([f?.ok, rest], [null, []]);
    assert.match(f?.message ?? "", /no beat names a carry/);
    assert.equal(checkContinuity(readFilm(dir)).ok, false);
  });

  test("does not judge one beat, which has no change", () => {
    assert.deepEqual(oks(folder([[carries("a"), holder("a")]])), [null]);
  });

  test("does not judge by a page that is not there or too large, and says what to do", () => {
    const missing = folder([[carries("a"), holder("a")], [{}]]);
    const [f] = findings(missing);
    assert.equal(f?.ok, null);
    assert.match(f?.message ?? "", /beats\/b2\/16x9\.html is not there.*roots/);
    const huge = folder([
      [carries("a"), holder("a")],
      [{}, holder("a")],
    ]);
    truncateSync(join(huge, "beats/b2/16x9.html"), TEXT_MAX_BYTES + 1);
    const [big] = findings(huge);
    assert.equal(big?.ok, null);
    assert.match(big?.message ?? "", /larger than 16 MiB/);
  });

  test("fails a carry gone from one page though the other cannot be read", () => {
    assert.deepEqual(oks(folder([[carries("a"), holder("b")], [{}]])), [false, null]);
  });

  test("does not judge a name it cannot see on a page that loads other pages", () => {
    const loads = (names: string) =>
      `<div ${names} data-composition-src="compositions/shot.html"></div>`;
    const dir = folder([
      [carries("a"), holder("a")],
      [{}, loads("")],
    ]);
    const [f] = findings(dir);
    assert.equal(f?.ok, null);
    assert.match(f?.message ?? "", /data-composition-src.*list "a" in the data-k/);
    const listed = folder([
      [carries("a"), holder("a")],
      [{}, loads('data-k="a"')],
    ]);
    assert.deepEqual(oks(listed), [true]);
  });

  test("runs as the continuity kind of check, over the pages it read", async () => {
    const dir = folder([
      [carries("a"), holder("a")],
      [{}, holder("b")],
    ]);
    const [r] = await runChecks(readFilm(dir), ["continuity"]);
    assert.equal(r?.ok, false);
    assert.deepEqual(
      r?.findings.map((f) => [f.ok, f.format]),
      [[false, "16x9"]],
    );
    assert.ok(r?.files?.includes("beats/b2/16x9.html"), JSON.stringify(r?.files));
  });
});

describe("checkContinuity: what it counts and what it says", () => {
  const pair = (from: string, to: string, part: Partial<BeatRef> = {}) =>
    folder([
      [carries("a"), from],
      [part, to],
    ]);
  const said = (dir: string) => findings(dir).map((f) => f.message);

  test("counts a template only when a host on the page draws it", () => {
    const template = (id: string) => `<template ${id}>${holder("a")}</template>`;
    const host = '<div data-composition-id="shot"></div>';
    const drawn = template('id="shot-template"');
    assert.deepEqual(oks(pair(holder("a"), drawn + host)), [true]);
    for (const page of [template(""), drawn, template('id="other-template"') + host]) {
      assert.deepEqual(oks(pair(holder("a"), page)), [false], page);
    }
    assert.match(said(pair(holder("a"), holder("a")))[0] ?? "", /named in both pages.*not checked/);
  });

  // As the pinned CLI draws them: a nested template needs its own host, and a host that holds an
  // element other than a script keeps what it holds.
  test("counts what the CLI draws of nested templates and filled hosts", () => {
    const template = (id: string, body: string) =>
      `<template id="${id}-template">${body}</template>`;
    const host = (id: string, own = "") => `<div data-composition-id="${id}">${own}</div>`;
    const a = holder("a");
    for (const [drawn, page] of [
      [false, host("m") + template("m", `<p></p>${template("n", a)}`)],
      [true, host("m") + template("m", host("n") + template("n", a))],
      [true, host("m") + template("m", host("n")) + template("n", a)],
      [false, host("m", "<p></p>") + template("m", a)],
      [false, host("m", "<br>") + template("m", a)],
      [false, host("m", "<script>1</script><p></p>") + template("m", a)],
      [false, host("m") + template("m", host("n", "<p></p>")) + template("n", a)],
      [true, host("m", "words <!-- c -->") + template("m", a)],
      [true, host("m", "<script>1</script>") + template("m", a)],
    ] as const) {
      assert.deepEqual(oks(pair(a, page)), [drawn], page);
    }
  });

  test("counts no element that is never drawn, and no composition's own id", () => {
    const pages = [
      ...["html", "head", "body", "meta", "link", "title", "noscript"].map((t) => `<${t} id="a">`),
      '<script id="a"></script>',
      '<style data-k="a"></style>',
      '<div id="a" data-composition-id="main"></div>',
      '<div id="a" data-composition-id="shot" data-composition-src="shot.html"></div>',
    ];
    for (const page of pages) {
      const [f] = findings(pair(holder("a"), page));
      assert.equal(f?.ok, false, page);
      assert.match(f?.message ?? "", /never drawn or a composition's own.*holder/, page);
    }
  });

  test("says in the passing text that the last beat's carries are not checked", () => {
    const dir = folder([
      [carries("a"), holder("a")],
      [carries("typo"), holder("a")],
    ]);
    const [f, ...rest] = findings(dir);
    assert.deepEqual([f?.ok, rest], [true, []]);
    assert.match(f?.message ?? "", /beat b2 is the last.*"typo".*not checked/);
  });

  test("says that a carry into a hard cut is planned both ways", () => {
    const [kept] = findings(pair(holder("a"), holder("a"), HARD));
    assert.equal(kept?.ok, true);
    assert.match(kept?.message ?? "", /also declares a hard cut.*says both/);
    const [broken] = findings(pair(holder("a"), holder("z"), HARD));
    assert.equal(broken?.ok, false);
    assert.match(broken?.message ?? "", /hard cut.*dropping the carry is enough/);
  });

  test("names the beat's real folder", () => {
    const dir = folder([
      [carries("a"), holder("a")],
      [{ dir: "scenes/two/" }, undefined],
    ]);
    put(
      dir,
      "scenes/two/beat.json",
      JSON.stringify({ ...beat("b2", {}), roots: { "16x9": "scenes/two/16x9.html" } }),
    );
    assert.match(said(dir)[0] ?? "", /roots in scenes\/two\/beat\.json/);
  });
});

describe("pageNames", () => {
  const names = (html: string) => [...pageNames(html).names].sort();

  test("reads ids and data-k names from start tags, however they are quoted", () => {
    const html = `<!doctype html><DIV ID='a' data-k="b  c
      d"></DIV><canvas data-k=e></canvas><i title="x>y" id = "f"/><svg><g id="g"/></svg>`;
    assert.deepEqual(names(html), ["a", "b", "c", "d", "e", "f", "g"]);
  });

  test("takes no name from a comment, a script, a style, text or an attribute's value", () => {
    const html = [
      '<!-- <div id="no"> --><!--> <b id="yes1">',
      '<script>const s = "<div id=no>"; // </scripts></script >',
      '<style>/* <div id="no"> */</style><textarea><p id="no"></textarea>',
      '<title><p id="no"></title><![CDATA[ > <p id="no"> ]]>',
      '<p title="<div id=no>" data-id="no" data-key="no">id="no" data-k="no"</p>',
      '</p id="no"><p id="yes2" id="no">',
    ].join("");
    assert.deepEqual(names(html), ["yes1", "yes2"]);
  });

  test("takes no name from a tag or a comment the file ends inside", () => {
    for (const html of ['<div id="no"', '<div id="no>', "<!-- <b id=no>", "<script><b id=no>"]) {
      assert.deepEqual(names(html), [], html);
    }
  });

  test("reads on after a self-closed element inside an svg", () => {
    assert.deepEqual(names('<svg><title/><style /></svg><b id="a">'), ["a"]);
  });

  test("reads a large hostile page in linear time", () => {
    const parts = ["<a ", "<!--", "</", '<a b="', "<", "<script>", "<a b= "];
    // So large that one which goes back at each tag does not end.
    const from = join(import.meta.dirname, "../../src/checks/continuity.ts");
    const code = `const { pageNames } = await import(${JSON.stringify(from)});
      for (const part of JSON.parse(process.env.INPUT)) pageNames(part.repeat(2 ** 23 / part.length));
      process.stdout.write("read");`;
    assert.equal(apart(code, parts), "read");
  });
});
