/** The film plan in moments: what is refused, what is there while it is written, and his own order. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { momentChanges, type PlanDraft, putMoment, type SheetMoment } from "@framevise/spec";
import { MOMENTS, png, refusal, rig } from "./rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
let r: Rig;
beforeEach(async () => {
  r = await rig();
  await r.begin();
  await r.through("intent");
  await r.through("explore");
});
afterEach(() => r.close());

const plan = () => ({ film: r.dir, step: "plan" }) as const;
const page = (path: string) => readFileSync(join(r.dir, path), "utf8");
const own = () => JSON.parse(page("show/plan.json"));

describe("the film plan", () => {
  test("is refused without its sketches, one big moment and its real length", async () => {
    r.sheet("plan", {
      rows: [{ name: "Duración", kind: "length", value: "30 segundos" }],
      moments: MOMENTS.map(({ big: _, ...one }) => one),
    });
    const said = await refusal(r.client.stepShow(plan()));
    assert.match(said, /One of the moments is the big one/);
    assert.match(
      said,
      /last 9 seconds together, and "Duración" says 30 segundos\. Write: "value": "9 segundos"/,
    );
    r.put("show/plan.json", JSON.stringify({ say: "The film.", page: "plan.md" }));
    assert.match(await refusal(r.client.stepShow(plan())), /Write: "moments": \[\{ "title"/);
    const shots = MOMENTS.map(({ see, ...one }) => ({ ...one, "we see": see }));
    r.put("show/plan.json", JSON.stringify({ say: "The film.", moments: shots }));
    assert.match(
      await refusal(r.client.stepShow(plan())),
      /number 1: there is no "we see"\. Write: "see"/,
    );
    r.sheet("plan", { moments: MOMENTS.map((one) => ({ ...one, file: "tried/plan-1.png" })) });
    assert.match(await refusal(r.client.stepShow(plan())), /1 and 2 have the same sketch/);
  });

  test("is there while it is written, a moment as soon as it can be read, and can be written on", async () => {
    const draft = async () =>
      (await r.app("films/lio")).body.draft as { moments: SheetMoment[]; media: unknown[] };
    assert.equal(await draft(), undefined);
    r.put(
      "show/plan.json",
      JSON.stringify({ moments: [...MOMENTS.slice(0, 2), { title: "Half" }] }),
    );
    r.put("tried/plan-1.png", png());
    const now = await draft();
    assert.deepEqual(
      now.moments.map(({ title }) => title),
      ["The rain", "The run"],
    );
    assert.deepEqual(now.media, [{ path: "tried/plan-1.png", w: 16, h: 9 }]);
    const note = (moment: number) =>
      r.app("notes", { film: "lio", text: "Colder", at: { step: "plan", moment } });
    assert.equal((await note(2)).status, 200);
    assert.equal((await note(3)).status, 422);
    // Drawn as another kind of picture than the sheet says, it is still the sketch.
    r.put(
      "tried/plan-2.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"></svg>',
    );
    const drawn = await draft();
    assert.equal(drawn.moments[1]?.file, "tried/plan-2.svg");
    assert.deepEqual(drawn.media[1], { path: "tried/plan-2.svg", w: 160, h: 90 });
    const beside = { file_path: join(r.dir, "..", "tried", "plan-3.svg"), content: "<svg/>" };
    assert.match(
      await r.host.may("Write", beside, { who: "helper", agent: "fv-art-director" }),
      /saved in its own folder: .*lio\/tried\/plan-3\.svg/,
    );
    assert.match(await r.host.bash("framevise next"), /^$/);
  });

  test("keeps a moment whose text is too long, cut short, and tells the Director once", async () => {
    const long = "The coins fall. ".repeat(30);
    const [first, second, third] = MOMENTS;
    const write = (see: string) =>
      r.put(
        "show/plan.json",
        JSON.stringify({ moments: [{ ...first, see, file: undefined }, second, third] }),
      );
    write(long);
    const { draft } = (await r.app("films/lio")).body as { draft: PlanDraft };
    assert.deepEqual(
      draft.moments.map(({ title }) => title),
      ["The rain", "The run", "The gift"],
    );
    const [{ see, file } = { see: "", file: "" }] = draft.moments;
    assert.ok(see.length <= 300 && see.startsWith("The coins fall.") && see.endsWith("…"), see);
    assert.equal(file, "tried/plan-1.png");

    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    const used = async () => (await r.client.host({ ...main, kind: "used" })).say ?? "";
    assert.match(await used(), /Moment 1, "The rain": "see" has 479 letters and may have 300\./);
    assert.equal(await used(), "", "told once");
    const { lines } = (await r.client.next({ film: r.dir })) as { lines: string[] };
    assert.match(lines.join("\n"), /"see" has 479 letters/);
    write("Rain.");
    assert.equal(await used(), "");
    assert.match(await refusal(r.show("plan", { moments: [{ ...first, see: long }] })), /"see"/);
  });

  test("offers each song with its kind and its sound, and one he takes keeps both", async () => {
    for (const name of ["a", "b"]) {
      const song = ["-f", "lavfi", "-i", "sine=d=9", join(r.dir, `tried/${name}.wav`)];
      r.put(`tried/${name}.wav`, "");
      execFileSync("ffmpeg", ["-v", "error", "-y", ...song]);
    }
    const length = { name: "Length", value: "9 seconds" };
    const kemet = { name: "Song", kind: "sound", value: "Kemet", file: "tried/a.wav" };
    const sky = { value: "Blue Sky", line: "Bright, ukulele", file: "tried/b.wav" };
    const rows = (line?: string) => [
      length,
      { ...kemet, ...(line ? { line } : {}), others: [sky, { value: "No song" }] },
    ];
    assert.match(
      await refusal(r.show("plan", { rows: rows() })),
      /the user hears "Kemet" and reads what kind of song.*"file":"tried\/a\.wav"/,
    );
    const { shown } = await r.show("plan", { rows: rows("Afro groove, heavy drums") });
    assert.equal(shown.sheet.rows?.[1]?.line, "Afro groove, heavy drums");
    await r.decide("plan", { verdict: "approve", changes: [{ row: 2, value: "Blue Sky" }] });
    const { value, line, file, others } = own().rows[1];
    assert.deepEqual({ value, line, file }, sky);
    assert.deepEqual(others[0], {
      value: "Kemet",
      line: "Afro groove, heavy drums",
      file: "tried/a.wav",
    });
  });

  test("goes on in his order: his list tells old and new, and sheet and page have it", async () => {
    await r.show("plan", {
      ask: "The last words?",
      answers: [
        { id: "a", title: "Good night", suggested: true },
        { id: "b", title: "None" },
      ],
    });
    const moments = [
      { of: 1 },
      { of: 3, moved: true, seconds: 6 },
      { see: "The rain stops.", seconds: 3 },
    ];
    assert.equal(
      (await r.decide("plan", { verdict: "approve", pick: "a", moments: [{ of: 3 }, { of: 1 }] }))
        .status,
      422,
    );
    const { status } = await r.decide("plan", { verdict: "approve", pick: "a", moments });
    assert.equal(status, 200);
    const said = await r.client.stepWait({ film: r.dir });
    assert.ok(said.status === "answered");
    assert.deepEqual(said.answer.lines.slice(2), [
      "The user changed the moments, and it counts from now on:",
      "- The gift: moment 2, at 0:02 (it was moment 3, at 0:05)",
      "- The gift: 6 seconds (it was 4 seconds)",
      "- The rain stops., a new one: moment 3, at 0:08, 3 seconds: The rain stops.",
      "- The run: taken out (it was moment 2, at 0:02, 3 seconds)",
      "show/plan.json has them so already. What is new has no sketch yet.",
      "Time for Look: 0 of 20 minutes.",
    ]);
    assert.deepEqual(
      own().moments.map((m: SheetMoment) => [m.seconds, m.file]),
      [
        [2, "tried/plan-1.png"],
        [6, "tried/plan-3.png"],
        [3, "tried/plan-new-1.png"],
      ],
    );
    assert.equal(own().rows[0].value, "11 seconds");
    const text = page("plan.md");
    assert.match(text, /- Length: 11 seconds/);
    assert.match(
      text,
      /\| 0:02 to 0:08, 6 seconds \| The gift \(the big moment\) \| Two hands\. \| A song\. \| {2}\| tried\/plan-3\.png \|/,
    );
    assert.match(text, /- The last words\? Good night/);
  });

  test("sent back with his order is written on by the Director as he left it", async () => {
    r.put("tried/song.wav", "");
    const song = ["-f", "lavfi", "-i", "sine=d=9", join(r.dir, "tried/song.wav")];
    execFileSync("ffmpeg", ["-v", "error", "-y", ...song]);
    await r.show("plan", { sound: "tried/song.wav" });
    r.put("plan.md", "By hand.");
    await r.decide("plan", { verdict: "changes", moments: [{ of: 1 }, { of: 3 }] });
    assert.deepEqual(
      own().moments.map((m: SheetMoment) => m.title),
      ["The rain", "The gift"],
    );
    assert.equal(page("plan.md"), "By hand.");
    const read = async () => ((await r.app("films/lio")).body as { draft: PlanDraft }).draft;
    assert.equal((await read()).moments.length, 2);
    // The song is of the old order until somebody cuts it again.
    assert.equal((await read()).uncut, true);
    assert.match(await refusal(r.client.stepShow(plan())), /song\.wav is still cut to the moments/);
    const later = new Date(Date.now() + 2_000);
    utimesSync(join(r.dir, "tried/song.wav"), later, later);
    assert.equal((await read()).uncut, undefined);
  });
});

test("a moment put back between its neighbours was never moved", () => {
  const moments = MOMENTS as SheetMoment[];
  const order = [{ of: 1 }, { of: 2 }, { of: 3 }];
  const moved = putMoment(order, 2, 0);
  assert.deepEqual(moved, [{ of: 3, moved: true }, { of: 1 }, { of: 2 }]);
  assert.deepEqual(
    momentChanges(moments, moved).map(({ name, to }) => [name, to]),
    [["The gift", "moment 1, at 0:00"]],
  );
  assert.deepEqual(putMoment(moved, 0, 2), order);
});
