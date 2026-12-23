/**
 * The continuity check (D64) on film folders made here: scene pages with empty named holders, and
 * no render. What matters most: a carry that is not kept fails, and nothing unread passes.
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
    const started = Date.now();
    for (const part of ["<a ", "<!--", "</", '<a b="', "<", "<script>", "<a b= "]) {
      pageNames(part.repeat(2 ** 20 / part.length));
    }
    assert.ok(Date.now() - started < 5000);
  });
});
