/** Proof 3's plan: the render jobs it submits, their pin and intended black, the joins it reads. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { beatRef, film } from "../../cues/film.ts";
import {
  beatBlack,
  bestOffset,
  labPin,
  PLACEMENT_FLOOR,
  placedAtZero,
  publishedJoins,
  renderJobs,
  unjudgedBeats,
} from "./plan.ts";

// Three beats at 30 fps: a [0, 60), b [60, 300), c [300, 330).
const f = film([beatRef("a", 2), beatRef("b", 8), beatRef("c", 1)]);

describe("beatBlack: the film's intended black, per beat, in the beat's own frames", () => {
  test("a span inside a beat moves to the beat's frames", () => {
    assert.deepEqual(beatBlack(f, "b", [{ from: 3, to: 4 }]), [{ from: 30, to: 60 }]);
  });

  test("a span across a cut is clipped to each beat it covers", () => {
    const black = [{ from: 1.5, to: 2.5 }];
    assert.deepEqual(beatBlack(f, "a", black), [{ from: 45, to: 60 }]);
    assert.deepEqual(beatBlack(f, "b", black), [{ from: 0, to: 15 }]);
  });

  test("a span outside the beat, or ending at its first frame, is left out", () => {
    assert.deepEqual(beatBlack(f, "c", [{ from: 0, to: 10 }]), []);
    assert.deepEqual(beatBlack(f, "b", [{ from: 0, to: 2 }]), []);
  });

  test("a film with no intended black gives none", () => {
    assert.deepEqual(beatBlack(f, "a"), []);
  });
});

describe("renderJobs", () => {
  const jobs = renderJobs(
    { ...f, intendedBlack: [{ from: 9.5, to: 10.5 }] },
    { hyperframes: "1.2.3" },
    (beat) => `/film/beats/${beat}`,
    (beat, format) => `/frames/${beat}-${format}`,
  );

  test("every beat in every format, in chunks of at most 120 frames covering it", () => {
    const b16 = jobs.filter((j) => j.beat === "b" && j.format === "16x9").map((j) => j.input);
    assert.deepEqual(
      b16.map((i) => [i.from, i.to]),
      [
        [0, 120],
        [120, 240],
      ],
    );
    assert.equal(jobs.length, 3 * (1 + 2 + 1));
    assert.deepEqual([...new Set(jobs.map((j) => j.input.composition))].sort(), [
      "index.html",
      "square.html",
      "vertical.html",
    ]);
  });

  test("each job renders at the pin given and carries its beat's intended black", () => {
    assert.ok(jobs.every((j) => j.input.runners.hyperframes === "1.2.3"));
    const c = jobs.find((j) => j.beat === "c");
    assert.deepEqual(c?.input.intendedBlack, [{ from: 0, to: 15 }]);
    assert.deepEqual(c?.input.project, "/film/beats/c");
  });
});

test("publishedJoins reads each cut's frame and its percentage per format", () => {
  const edl = [
    "### Joins: % of pixels that change across each cut",
    "",
    "| Cut | Frame | 16x9 join (before / after) | 9x16 join (before / after) | 1x1 join (before / after) |",
    "|---|---|---|---|---|",
    "| a to b | 150 | **4.11 %** (0.08 / 2.58) | **4.50 %** (0.08 / 2.49) | **5.14 %** (0.16 / 3.30) |",
    "| b to c | 198 | **12.00 %** (1 / 2) | **0.50 %** (1 / 2) | **7.25 %** (1 / 2) |",
    "",
    "### Next",
    "| x to y | 999 | **1.00 %** (0 / 0) | **1.00 %** (0 / 0) | **1.00 %** (0 / 0) |",
  ].join("\n");
  assert.deepEqual(publishedJoins(edl), {
    "16x9": [
      { frame: 150, pct: 4.11 },
      { frame: 198, pct: 12 },
    ],
    "9x16": [
      { frame: 150, pct: 4.5 },
      { frame: 198, pct: 0.5 },
    ],
    "1x1": [
      { frame: 150, pct: 5.14 },
      { frame: 198, pct: 7.25 },
    ],
  });
  assert.throws(() => publishedJoins("# no joins here"), /no "Joins" section/);
});

describe("labPin", () => {
  const lab = mkdtempSync(join(tmpdir(), "fv-lab-pin-"));
  after(() => rmSync(lab, { recursive: true, force: true }));
  const pin = (beat: string, scripts: string) => {
    mkdirSync(join(lab, "beats", beat), { recursive: true });
    writeFileSync(join(lab, "beats", beat, "package.json"), `{"scripts":{${scripts}}}`);
  };
  pin("a", '"render":"npx hyperframes@0.10.49 render","check":"npx hyperframes@0.10.49 check"');
  pin("b", '"render":"npx hyperframes@0.10.49 render"');
  pin("c", '"render":"npx hyperframes@0.10.52 render"');
  pin("d", '"render":"node build.js"');

  test("the one version the beats pin", () => {
    assert.deepEqual(labPin(lab, ["a", "b"]), { hyperframes: "0.10.49" });
  });

  test("refuses beats that disagree, or one that pins none", () => {
    assert.throws(() => labPin(lab, ["a", "c"]), /pin hyperframes 0\.10\.49, 0\.10\.52/);
    assert.throws(() => labPin(lab, ["a", "d"]), /beats\/d\/package\.json pins no hyperframes/);
  });
});

describe("placedAtZero: a beat sits at its own frames", () => {
  const scan = (...ssim: number[]) => ssim.map((v, i) => ({ offset: i - 2, ssim: v }));

  test("passes when offset 0 matches best", () => {
    assert.equal(placedAtZero(scan(0.96, 0.97, 0.985, 0.975, 0.965)), true);
  });

  test("fails when a beat matches better one frame off", () => {
    assert.equal(placedAtZero(scan(0.96, 0.97, 0.975, 0.985, 0.965)), false);
  });

  test("a beat that holds still ties every offset and passes", () => {
    assert.equal(placedAtZero(scan(0.99, 0.99, 0.99, 0.99, 0.99)), true);
  });

  test("fails with no score at offset 0", () => {
    assert.equal(placedAtZero([{ offset: 1, ssim: 0.9 }]), false);
    assert.equal(placedAtZero(scan(0.9, 0.9, Number.NaN, 0.9, 0.9)), false);
  });

  test("peaks at 0 but under the floor: the wrong picture, not a timing fault", () => {
    assert.equal(placedAtZero(scan(0.7, 0.72, 0.86, 0.73, 0.7)), false);
    assert.equal(placedAtZero(scan(0.7306, 0.7306, 0.7306, 0.7306, 0.7306)), false);
  });

  test("the floor itself passes, and a correct beat's lowest score clears it", () => {
    assert.equal(placedAtZero(scan(0.9, 0.9, PLACEMENT_FLOOR, 0.9, 0.9)), true);
    assert.equal(placedAtZero(scan(0.9, 0.9, 0.966, 0.9, 0.9)), true);
  });
});

describe("bestOffset: the offset a scan matches best", () => {
  const scan = (...ssim: number[]) => ssim.map((v, i) => ({ offset: i - 2, ssim: v }));

  test("names the highest score, wherever it is", () => {
    assert.equal(bestOffset(scan(0.7306, 0.7, 0.7306, 0.7309, 0.7309)), 1);
    assert.equal(bestOffset(scan(0.9, 0.8, 0.7, 0.8, 0.8)), -2);
  });

  test("a tie keeps 0, then the offset nearest it", () => {
    assert.equal(bestOffset(scan(0.99, 0.99, 0.99, 0.99, 0.99)), 0);
    assert.equal(bestOffset(scan(0.5, 0.9, 0.5, 0.9, 0.5)), -1);
  });

  test("skips a NaN score", () => {
    assert.equal(bestOffset(scan(Number.NaN, Number.NaN, 0.8, Number.NaN, 0.9)), 2);
  });
});

describe("unjudgedBeats: a beat none of whose spans was judged", () => {
  test("names a beat with no judged span in any format", () => {
    const spans = [
      { beat: "a", judged: true },
      { beat: "a", judged: false },
      { beat: "b", judged: false },
      { beat: "b", judged: false },
    ];
    assert.deepEqual(unjudgedBeats(spans), ["b"]);
  });

  test("a lab with no renders leaves every beat unjudged; one judged span each is enough", () => {
    assert.deepEqual(
      unjudgedBeats([
        { beat: "a", judged: false },
        { beat: "b", judged: false },
      ]),
      ["a", "b"],
    );
    assert.deepEqual(
      unjudgedBeats([
        { beat: "a", judged: true },
        { beat: "b", judged: true },
      ]),
      [],
    );
  });
});
