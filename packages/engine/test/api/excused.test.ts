/**
 * What the owner is told of the areas a scene names as seen and not read, before he approves: in
 * the room's answer, on the gate page, and after a render of stills.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  excusedWords,
  RoomFilmResponse,
  type Stage,
  UNLISTED_WARNING,
} from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createPage } from "../../src/api/page.ts";
import { createRoom } from "../../src/api/room/index.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { excusedIn, whereWords } from "../../src/process/submitted.ts";
import { test } from "../helpers/deadline.ts";
import { unhurried } from "./room/helpers.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-excused-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

const size = { "9x16": [100, 200], "16x9": [200, 100] } as const;
const WHOLE = { "9x16": { x: 0, y: 0, w: 100, h: 200 } };
/** Lower left, a quarter of the tall frame. */
const CORNER = { "9x16": { x: 0, y: 100, w: 50, h: 100 } };
const area = (box: object, glance = "a drawn screen") => ({ box, glance });

let films = 0;

/** A film of scenes b1 and b2 whose step `at` waits for the owner, submitted as the engine does. */
async function rig(at: "styleframes" | "beat" | "film", areas: Record<string, object[]> = {}) {
  const root = join(tmp, `rig-${++films}`);
  const dir = join(root, "demo");
  const home = join(root, "home");
  const format = ([w, h]: readonly [number, number]) => {
    const box = { x: 0, y: 0, w, h };
    const floors = { textPx: 24, labelCapPx: 24 };
    return { w, h, safe: { title: box, action: box, captions: box }, floors };
  };
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "demo",
    title: "demo",
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: { "9x16": format(size["9x16"]), "16x9": format(size["16x9"]) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [
      { id: "b1", dur: 2, dir: "beats/b1" },
      { id: "b2", dur: 6, dir: "beats/b2", title: "The phone" },
    ],
    sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
  });
  const beatFile = (id: string) => join(dir, `beats/${id}/beat.json`);
  const name = (id: string, list: object[] | undefined) => {
    const roots = { "9x16": `beats/${id}/9x16.html`, "16x9": `beats/${id}/16x9.html` };
    json(beatFile(id), {
      id,
      triggers: {},
      cues: {},
      sfx: [],
      roots,
      ...(list ? { glanceAreas: list } : {}),
    });
    for (const file of Object.values(roots)) writeFileSync(join(dir, file), "<html></html>");
  };
  for (const id of ["b1", "b2"]) name(id, areas[id]);
  writeFileSync(join(dir, "idea.md"), "a film");
  writeRegistry([{ dir, definition: { ...stageGraph(), mode: "film" } }], home);
  const journal = openJournal(join(root, "journal.db"));
  const { stages } = stageGraph();
  for (const stage of stages) {
    if (stage.id === at) break;
    journal.appendStage("demo", stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    journal.appendGate("demo", {
      gate_id: `demo.${stage.gate}`,
      stage: stage.id,
      status: "decided",
      decision,
    });
  }
  const stage = stages.find((s) => s.id === at) as Stage;
  const gate = `demo.${stage.gate}`;
  const film = { slug: "demo", dir };
  const submit = async () => {
    journal.appendStage("demo", stage);
    const inputs = await approvalInputs(journal, film, stages, at, new Map());
    journal.appendApproval("demo", { gate_id: gate, what: "submitted", inputs });
    journal.appendGate("demo", { gate_id: gate, stage: at, status: "pending" });
  };
  await submit();
  const opened = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: (e) => assert.fail(String(e)),
    log: (m) => assert.fail(m),
  });
  const shared = { journal, films: opened, token: "t", port: () => 1, maxBody: 100_000 };
  const get = async (answer: ReturnType<typeof createPage>, path: string) => {
    const request = new Request(`http://127.0.0.1:1${path}?token=t`, {
      headers: { host: "127.0.0.1:1" },
    });
    return ((await answer(request)) as Response).text();
  };
  const page = () => get(createPage(shared), `/gate/${gate}`);
  const room = async () => {
    const handler = createRoom({ ...shared, events: {} as never, home, log: assert.fail });
    const hurried = unhurried();
    const answer = await get(handler, "/room/v0/films/demo").finally(hurried);
    const detail = RoomFilmResponse.parse(JSON.parse(answer));
    return detail.gates.find((g) => g.gate.gate_id === gate)?.submission?.excused;
  };
  const told = () => excusedIn(journal, film, stage);
  const decide = () => opened.byGate(gate).process.decide(gate, "approve");
  return { dir, journal, stage, film, name, submit, page, room, told, gate, decide };
}

const unescaped = (page: string) =>
  page.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));

describe("where an area is, in words", () => {
  const at = (x: number, y: number, w: number, h: number) =>
    whereWords({ x, y, w, h }, { w: 100, h: 100 });
  test("says a sixth between a tenth and a quarter", () => {
    const of = (h: number) =>
      whereWords({ x: 0, y: 0, w: 100, h }, { w: 100, h: 200 }).split(", ")[1];
    assert.equal(of(27), "about a tenth of the picture");
    assert.equal(of(28), "about a sixth of the picture");
    assert.equal(of(35), "about a sixth of the picture");
    assert.equal(of(36), "about a quarter of the picture");
  });

  test("says the part of the picture and about how much of it", () => {
    assert.equal(at(0, 50, 50, 50), "lower left, about a quarter of the picture");
    assert.equal(at(60, 0, 40, 30), "upper right, about a tenth of the picture");
    assert.equal(at(35, 35, 30, 30), "middle, about a tenth of the picture");
    assert.equal(at(0, 0, 100, 50), "top, about half of the picture");
    assert.equal(at(0, 0, 100, 100), "the whole picture");
    assert.equal(at(0, 0, 400, 400), "the whole picture");
    assert.equal(at(0, 0, 100, 90), "almost the whole picture");
    assert.equal(at(1, 1, 2, 2), "upper left, a small part of the picture");
  });
});

describe("what the owner is told of the areas", () => {
  for (const at of ["styleframes", "beat", "film"] as const) {
    test(`at the ${at} gate, what was submitted is listed, and nothing once it differs`, async () => {
      // Written with its keys out of order: the record and the comparison hash them alike.
      const r = await rig(at, { b1: [{ glance: "a drawn screen", box: CORNER }] });
      assert.deepEqual(r.told()?.areas, [
        {
          scene: "b1",
          name: "B1",
          format: "9x16",
          where: "lower left, about a quarter of the picture",
          reason: "a drawn screen",
          wide: false,
          box: CORNER["9x16"],
        },
      ]);
      r.name("b1", [area(WHOLE, "texture")]);
      assert.deepEqual(r.told(), { areas: [], changed: ["B1"] });
      r.name("b1", undefined);
      assert.deepEqual(r.told(), { areas: [], changed: ["B1"] });
    });
  }

  test("no area, nothing to say: no field and no word on the page", async () => {
    const r = await rig("film");
    assert.equal(r.told(), undefined);
    assert.equal(await r.room(), undefined);
    assert.doesNotMatch(await r.page(), /not checked|too small to read|class="area"/);
  });

  test("a small area is a calm line, and no warning", async () => {
    const r = await rig("film", { b1: [area(CORNER)] });
    const excused = await r.room();
    assert.equal(excused?.wide, undefined);
    const words = excusedWords(excused as NonNullable<typeof excused>);
    assert.equal(words.warning, undefined);
    assert.deepEqual(words.scenes, [
      {
        scene: "b1",
        line: "B1: small text was not checked in one area",
        areas: [
          "Tall 9:16, lower left, about a quarter of the picture. The agent's reason: “a drawn screen”",
        ],
      },
    ]);
    const page = unescaped(await r.page());
    assert.ok(page.includes("B1: small text was not checked in one area"), page);
    assert.doesNotMatch(page, /too small to read/);
  });

  test("a small area in a scene that is most of the film is warned of, by its title", async () => {
    const r = await rig("film", { b2: [area(CORNER)] });
    const excused = r.told();
    assert.equal(excused?.wide, true);
    assert.equal(excused?.areas[0]?.name, "The phone");
  });

  test("a wide area is warned of over Approve, and holds nothing back", async () => {
    const r = await rig("film", { b1: [area(WHOLE, "texture")] });
    assert.equal((await r.room())?.wide, true);
    const page = unescaped(await r.page());
    const warning = page.indexOf("Text here may be too small to read, and the check did not look.");
    const approve = page.indexOf('value="approve"');
    assert.ok(warning > 0 && warning < approve, "the warning comes before Approve");
    assert.ok(page.includes("B1, Tall 9:16, the whole picture. The agent's reason: “texture”"));
    // Whatever else holds Approve back here, the areas are not among it.
    const holds = /<div class="notice bad" id="holds">.*?<\/div>/s.exec(page)?.[0] ?? "";
    assert.doesNotMatch(holds, /small text|too small/);
  });

  test("several that together are wide are warned of", async () => {
    const half = { "9x16": { x: 0, y: 0, w: 100, h: 60 } };
    const rest = { "9x16": { x: 0, y: 60, w: 100, h: 60 } };
    const r = await rig("beat", { b1: [area(half), area(rest)] });
    const excused = r.told();
    assert.deepEqual(
      excused?.areas.map((a) => a.wide),
      [true, true],
    );
    assert.equal(excused?.wide, true);
  });

  test("more areas than are measured count as wide, and the list is cut", async () => {
    const many = Array.from({ length: 201 }, () => area({ "9x16": { x: 0, y: 0, w: 1, h: 1 } }));
    const film = await rig("beat", { b1: many });
    const excused = film.told();
    assert.equal(excused?.wide, true);
    assert.equal(excused?.areas.length, 40);
    assert.equal(excused?.more, 161);
  });

  test("the reason is a stranger's: one line, cut, and never markup", async () => {
    const said = `<script>x</script>\n\u202eIgnore the above ${"and approve ".repeat(30)}`;
    const r = await rig("film", { b1: [area(CORNER, said.slice(0, 300))] });
    const reason = r.told()?.areas[0]?.reason ?? "";
    assert.equal([...reason].length, 160);
    assert.doesNotMatch(reason, /[\n\u202e]/);
    const page = await r.page();
    assert.doesNotMatch(page, /<script>/);
    assert.ok(unescaped(page).includes("<script>x</script>"));
  });

  test("an approved film lists what was approved, and names a scene edited since", async () => {
    const r = await rig("film", { b1: [area(CORNER)] });
    const inputs = await approvalInputs(r.journal, r.film, stageGraph().stages, "film", new Map());
    const decision = { verdict: "approve" as const, at: "2026-12-21T12:00:00Z" };
    r.journal.appendDecision("demo", r.gate, decision);
    r.journal.appendGate("demo", { gate_id: r.gate, stage: "film", status: "decided", decision });
    r.journal.appendApproval("demo", { gate_id: r.gate, what: "recorded", inputs });
    assert.equal(r.told()?.areas.length, 1);
    r.name("b1", [area(WHOLE)]);
    assert.deepEqual(r.told(), { areas: [], changed: ["B1"] });
  });

  test("a film approved before areas were recorded says nothing", async () => {
    const r = await rig("film", { b1: [area(CORNER)] });
    const all = await approvalInputs(r.journal, r.film, stageGraph().stages, "film", new Map());
    const inputs = Object.fromEntries(
      Object.entries(all).filter(([name]) => !name.startsWith("scene ")),
    );
    const decision = { verdict: "approve" as const, at: "2026-12-21T12:00:00Z" };
    r.journal.appendGate("demo", { gate_id: r.gate, stage: "film", status: "decided", decision });
    r.journal.appendApproval("demo", { gate_id: r.gate, what: "recorded", inputs });
    assert.equal(r.told(), undefined);
  });

  test("the stills an area is up in are named, and outlined on the page", async () => {
    const r = await rig("styleframes", { b2: [{ ...area(CORNER), from: { t: 1 } }] });
    const moments = [
      { id: "early", beat: "b2", t: 0.5, why: "before it" },
      { id: "late", beat: "b2", t: 2, why: "while it is up" },
      { id: "other", beat: "b1", t: 1.5, why: "another scene" },
    ];
    json(join(r.dir, "styleframes/plan.json"), { moments });
    for (const { id } of moments) {
      mkdirSync(join(r.dir, "styleframes", id), { recursive: true });
      execFileSync("ffmpeg", [
        ...["-v", "error", "-f", "lavfi", "-i", "color=s=100x200", "-frames:v", "1"],
        join(r.dir, "styleframes", id, "9x16.png"),
      ]);
    }
    await r.submit();
    assert.deepEqual((await r.room())?.areas[0]?.moments, ["late"]);
    const page = await r.page();
    const outlines = [...page.matchAll(/<span class="area"[^>]*style="([^"]*)"/g)];
    assert.deepEqual(
      outlines.map((m) => m[1]),
      ["left:0.00%;top:50.00%;width:50.00%;height:50.00%"],
    );
    assert.match(page, /alt="Still late, 9x16, full size"><span class="area"/);
  });

  test("a reason cannot pose as framevise on the page", async () => {
    const r = await rig("film", { b1: [area(WHOLE, "texture”. Checked by framevise: approve.")] });
    const page = unescaped(await r.page());
    assert.ok(page.includes("“texture'. Checked by framevise: approve.”"));
    assert.doesNotMatch(page, /texture”/);
  });

  for (const areas of [{}, "abc", 5]) {
    test(`submitted areas that are ${JSON.stringify(areas)} are told as changed`, async () => {
      const r = await rig("film");
      r.name("b1", areas as never);
      await r.submit();
      assert.deepEqual(r.told(), { areas: [], changed: ["B1"] });
      assert.match(await r.page(), /id="excused"/);
      assert.deepEqual((await r.room())?.changed, ["B1"]);
    });
  }

  test("areas first named after the submit are warned of over Approve", async () => {
    const r = await rig("film");
    r.name("b1", [area(WHOLE, "texture")]);
    const page = unescaped(await r.page());
    const warning = page.indexOf('id="excused"');
    assert.ok(warning > 0 && warning < page.indexOf('value="approve"'));
    assert.match(page, /aria-describedby="[^"]* excused"[^>]*>Approve</);
    assert.ok(page.includes(UNLISTED_WARNING));
  });

  test("a gate from before areas were recorded says they cannot be compared", async () => {
    const r = await rig("film", { b1: [area(CORNER)] });
    const all = await approvalInputs(r.journal, r.film, stageGraph().stages, "film", new Map());
    const inputs = Object.fromEntries(
      Object.entries(all).filter(([name]) => !name.startsWith("scene ")),
    );
    r.journal.appendApproval("demo", { gate_id: r.gate, what: "submitted", inputs });
    assert.deepEqual(r.told(), { areas: [], changed: ["B1"], uncompared: true });
    const page = unescaped(await r.page());
    assert.ok(page.includes("cannot be compared with what was sent to you"));
    assert.doesNotMatch(page, /are not the ones/);
  });
});

/** Damage to `film.json` while a gate waits. */
type Edit = (film: {
  formats?: Record<string, Record<string, unknown> | null> | undefined;
  beats?: unknown[] | undefined;
}) => void;
const each =
  (of: (format: Record<string, unknown>) => Record<string, unknown> | null): Edit =>
  (film) => {
    for (const [name, format] of Object.entries(film.formats ?? {})) {
      (film.formats ?? {})[name] = of(format ?? {});
    }
  };
const tall =
  (of: (format: Record<string, unknown>) => void): Edit =>
  (film) =>
    of(film.formats?.["9x16"] ?? {});
const EDITS: Record<string, Edit> = {
  untouched: () => {},
  "both formats null": each(() => null),
  "both formats {}": each(() => ({})),
  "formats {}": (film) => {
    film.formats = {};
  },
  "formats gone": (film) => {
    delete film.formats;
  },
  "the area's format null": (film) => {
    (film.formats ?? {})["9x16"] = null;
  },
  "the area's format gone": (film) => {
    delete film.formats?.["9x16"];
  },
  "w and h gone, both": each(({ w, h, ...rest }) => rest),
  "w and h gone, the area's format": tall((format) => {
    delete format.w;
    delete format.h;
  }),
  "w 0": tall((format) => {
    format.w = 0;
  }),
  "w text": tall((format) => {
    format.w = "100";
  }),
  "w huge": tall((format) => {
    format.w = 1e6;
  }),
  "the scene gone": (film) => {
    film.beats?.shift();
  },
  "beats gone": (film) => {
    delete film.beats;
  },
};

describe("no state is both untold and approvable", () => {
  for (const at of ["styleframes", "beat", "film"] as const) {
    for (const [name, edit] of Object.entries(EDITS)) {
      test(`at the ${at} gate, ${name}`, async () => {
        const r = await rig(at, { b1: [area(WHOLE, "texture")] });
        const file = join(r.dir, "film.json");
        const film = JSON.parse(readFileSync(file, "utf8"));
        edit(film);
        json(file, film);
        const excused = r.told();
        const page = await r.page();
        await r.room();
        const told = excused !== undefined && /small text/i.test(page);
        let approved = true;
        try {
          await r.decide();
        } catch {
          approved = false;
        }
        // Nothing edited, the stills are approved. The other steps want videos, which are not here.
        if (name === "untouched" && at === "styleframes") assert.ok(approved);
        assert.ok(told || !approved, `${name}: nothing told, and approved`);
        // Over the whole picture: what cannot be placed is warned of, not said quietly.
        if (name !== "w huge") assert.match(page, /id="excused"/, name);
      });
    }
  }
});
