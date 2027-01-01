/** What a step shows: the sheet is read and copied once, and the app and the Director get the same. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import type { RoomFilmResponse } from "@framevise/spec";
import { test } from "../helpers/spawning.ts";
import { bare, png, refusal, rig } from "./rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig();
  await r.begin();
});
afterEach(() => r.close());

const detail = async () => (await r.app("films/lio")).body as unknown as RoomFilmResponse;

test("what was shown is a copy, and after Intent it stays while the makers write on", async () => {
  const { shown, link } = await r.show("intent");
  assert.equal(link, "framevise://gate/lio.intent");
  const path = "shown/intent/1/a.png";
  assert.deepEqual(shown.media[0], { path, w: 16, h: 9 });
  const [gate] = (await detail()).gates;
  assert.deepEqual(gate?.submission?.shown, shown);
  assert.equal(gate?.submission?.files.length, 3);
  assert.deepEqual(gate?.options?.[0], { id: "a", line: "Way a" });
  const film = JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8"));
  assert.deepEqual([film.title, Object.keys(film.formats)], ["Lío", ["1x1"]]);

  await r.decide("intent", { verdict: "approve", pick: "a" });
  const answers = ["a", "b"].map((id) => ({ id, title: id, line: "x", file: `tests/${id}.png` }));
  await r.show("explore", { answers });
  r.put("tests/a.png", png(20));
  await detail();
  assert.deepEqual(readFileSync(join(r.dir, "shown/explore/1/a.png")), png());
});

test("the app is told what the rounds before showed, and only of a step shown again", async () => {
  const intent = async () => (await detail()).gates[0];
  await r.show("intent");
  assert.equal((await intent())?.earlier, undefined);
  await r.decide("intent", { verdict: "changes", note: "Warmer." });
  await r.show("intent", { came: await r.came() });
  const row = await intent();
  assert.equal(row?.submission?.shown?.round, 2);
  assert.deepEqual(
    row?.earlier?.map(({ shown }) => [shown?.round, shown?.sheet.answers?.[0]?.file]),
    [[1, "shown/intent/1/a.png"]],
  );
});

test("a pick and notes from the app come back from wait word for word", async () => {
  await r.through("intent");
  await r.show("explore");
  const waiting = r.client.stepWait({ film: r.dir });
  const at = { step: "explore", answer: "b" };
  assert.equal((await r.app("notes", { film: "lio", text: "This one, “slower”", at })).status, 200);
  const none = await r.app("notes", {
    film: "lio",
    text: "x",
    at: { step: "explore", answer: "z" },
  });
  assert.equal(none.status, 422);
  await r.decide("explore", { verdict: "approve", pick: "b", note: "B, but at night" });
  const first = await waiting;
  assert.ok(first.status === "answered");
  assert.deepEqual(bare(first.answer.lines), [
    "Explore: yes, in the app.",
    "The user picked b: Way b",
    "The user's words: B, but at night",
    "Note on b: Way b: This one, “slower”",
    "Time for Film Plan: 0 of 10 minutes.",
  ]);

  await r.show("plan", { came: await r.came() });
  const on = (n: number) => ({ film: "lio", text: "Too long", at: { step: "plan", moment: n } });
  assert.match(String((await r.app("notes", on(4))).body.message), /has no moment 4/);
  assert.equal((await r.app("notes", { ...on(2), time: 2 })).status, 200);
  await r.decide("plan", { verdict: "changes" });
  const second = await r.client.stepWait({ film: r.dir });
  assert.ok(second.status === "answered");
  assert.equal(second.answer.verdict, "changes");
  assert.deepEqual(bare(second.answer.lines), [
    "Film Plan: change this, in the app.",
    "Note on moment 2 (The run), at second 2: Too long",
    "This round of changes has no limit of its own: the time you tell the user counts.",
  ]);
});

test("the big moment has a name, and one version or two", async () => {
  for (const step of ["intent", "explore", "plan", "looks"] as const) await r.through(step);
  const versions = (...ids: string[]) =>
    JSON.stringify({
      ...{ title: "The honey lands", say: "You should want to touch it." },
      answers: ids.map((id) => ({ id, title: id, line: "l", file: `tests/${id}.mp4` })),
    });
  for (const id of ["a", "b", "c"]) r.clip(`tests/${id}.mp4`);
  r.put("show/moment.json", versions("a", "b", "c"));
  assert.match(
    await refusal(r.client.stepShow({ film: r.dir, step: "moment" })),
    /shown in one or two versions; here are 3/,
  );
  r.put("show/moment.json", versions("a"));
  assert.equal((await r.client.stepShow({ film: r.dir, step: "moment" })).shown.round, 1);
});

test("a doubt stands in its own answer, and one text for all of them is refused", async () => {
  await r.through("intent");
  const sheet = (more: object, weak?: string) => {
    const answers = ["a", "b"].map((id) => ({ id, title: `Way ${id}`, line: "l", ...more }));
    r.put("show/explore.json", JSON.stringify({ say: "Two.", answers, weak }));
    return r.client.stepShow({ film: r.dir, step: "explore" });
  };
  const all = "1: the toy grows far more than ice does. 2: the sketch opens too much. 3: it turns.";
  assert.match(
    await refusal(sheet({}, `${all} And it explains the least.`)),
    /at most 60 letters, and it has 1\d\d.* Write: \{ "id": "a", "title": "Way a", …, "weak": "/,
  );
  assert.match(await refusal(sheet({ weak: all.repeat(2) })), /number 1: "weak" is one short line/);
  const { shown } = await sheet({ doubt: undefined, weak: "It explains the least." });
  assert.equal(shown.sheet.answers?.[1]?.weak, "It explains the least.");
});

describe("a sheet that cannot be shown", () => {
  const refused = async (step: "intent" | "explore", text: string) => {
    r.put(`show/${step}.json`, text);
    const said = await refusal(r.client.stepShow({ film: r.dir, step }));
    assert.ok(!existsSync(join(r.dir, "shown", step, "1")));
    return said;
  };

  for (const [name, text, corrected] of [
    ["a word too few", '{ "title": "x" }', 'Write: "say": "What the user should read'],
    [
      "another word",
      '{ "say": "x", "question": "Which?" }',
      'There is no "question". Write: "ask": "Which\\?"',
    ],
    ["a comma too many", '{ "say": "x",\n "ask": "Which?",\n}', 'Line 2 is not JSON. Write: "ask"'],
    ["a shape of its own", '{ "say": "x", "format": "16:9" }', 'Write: "format": "16x9"'],
    [
      "too many finds behind a way",
      '{ "say": "x", "answers": [{ "id": "a", "title": "A", "from": ["a", "b", "c", "d", "e"] }] }',
      'Write: "from": \\["a","b","c","d"\\]',
    ],
    [
      "a scene's name that is too long",
      '{ "say": "x", "scenes": [{ "title": "The coffee forest", "from": 0, "to": 2 }] }',
      'Write: "title": "Coffee forest"',
    ],
    [
      "the scenes inside an answer",
      '{ "say": "x", "answers": [{ "id": "a", "title": "A", "scenes": [] }] }',
      'there is no "scenes": write it beside "answers", not inside it',
    ],
    [
      "one reading",
      '{"say":"x","answers":[{"id":"a","title":"t","line":"l"}]}',
      "two or three ways",
    ],
    [
      "an id with spaces",
      '{"say":"x","answers":[{"id":"The Old Man","title":"t","line":"l"}]}',
      'In "answers", number 1: "id" .* Write: "id": "the-old-man"',
    ],
    ["the field of another step", '{ "say": "x", "page": "plan.md" }', "belongs to Film Plan"],
    [
      "a way without its picture",
      JSON.stringify({
        say: "x",
        answers: ["a", "b"].map((id) => ({
          ...{ id, title: id, line: "l" },
          ...(id === "a" ? { file: "a.png" } : {}),
        })),
      }),
      'number 2: its picture is missing. Write: "file": "tried/b.png"',
    ],
  ] as const) {
    test(`with ${name} says what to write`, async () => {
      assert.match(await refused("intent", text), new RegExp(corrected));
    });
  }
});

test("the film is shown in full size and with its sound, or with the user's own words for none", async () => {
  for (const step of ["intent", "explore", "plan", "looks", "moment"] as const) {
    await r.through(step);
  }
  r.clip("film/film.mp4", true, 540);
  const film = { film: r.dir, step: "cut" } as const;
  const sheet = { say: "The film.", file: "film/film.mp4" };
  r.put(
    "show/cut.json",
    JSON.stringify({ ...sheet, say: "Then it opens, and one hears it. ".repeat(6) }),
  );
  assert.match(
    await refusal(r.client.stepShow(film)),
    /two short sentences, at most 160 letters, and it has 197\. The rest belongs in the chat\. Write: "say": "The whole film/,
  );
  r.put("show/cut.json", JSON.stringify(sheet));
  assert.match(
    await refusal(r.client.stepShow(film)),
    /is a draft: 540 .* 1080\..* framevise clip <its page> film\/film\.mp4 --from 0 --to 1 --sound/,
  );
  r.clip("film/film.mp4", false, 1080);
  assert.match(await refusal(r.client.stepShow(film)), /has no sound/);
  r.put("show/cut.json", JSON.stringify({ ...sheet, silent: "no sound please" }));
  assert.match(await refusal(r.client.stepShow(film)), /never wrote the words in "silent"/);
  await r.host.said("No sound, please!");
  const { shown } = await r.client.stepShow(film);
  assert.equal(shown.media[0]?.sound, false);
  assert.ok(Math.abs((shown.media[0]?.seconds ?? 0) - 1) < 0.05);
  const at = { step: "cut" };
  assert.equal((await r.app("notes", { film: "lio", text: "x", time: 3, at })).status, 422);
  assert.equal((await r.app("notes", { film: "lio", text: "x", time: 0.5, at })).status, 200);
});

test("what was tried in Explore is made there, shown beside the words, and missed when it is not", async () => {
  await r.through("intent");
  const page = {
    film: r.dir,
    folder: r.dir,
    page: "tried/none.html",
    out: "tried/x.mp4",
    from: 0,
    to: 1,
  };
  assert.doesNotMatch(await refusal(r.client.makeClip(page)), /no clip is made yet/);

  r.clip("tried/wave.mp4");
  r.clip("tried/wall.mp4");
  const way = (id: string, file?: string) => ({ id, title: `Way ${id}`, line: "So.", file });
  const found = [{ title: "Waves bend", line: "Only how it moves.", file: "tried/wave.mp4" }];
  const first = await r.show("explore", { answers: [way("a"), way("b")], found });
  const untold = (lines: string[]) => lines.filter((line) => /not on the table/.test(line));
  assert.match(untold(first.notes).join("\n"), /^tried\/wall\.mp4: tried/);

  await r.decide("explore", { verdict: "changes", note: "Show me the wall." });
  const answers = [way("a", "tried/wall.mp4"), way("b")];
  const came = await r.came();
  const { shown, notes } = await r.show("explore", { answers, found, came });
  assert.deepEqual(untold(notes), []);
  assert.deepEqual(
    shown.media.map((m) => [m.path, m.seconds]),
    [
      ["shown/explore/2/a.mp4", 1],
      ["shown/explore/2/found-1.mp4", 1],
    ],
  );
});

test("after a change, what he chose may be shown alone", async () => {
  await r.through("intent");
  const one = { answers: [{ id: "a", title: "Ink", line: "It spreads." }] };
  assert.match(await refusal(r.show("explore", one)), /two or three answers/);
  await r.show("explore");
  await r.decide("explore", { verdict: "changes", note: "a, but let the letters melt." });
  const again = await r.show("explore", { ...one, came: await r.came() });
  assert.equal(again.shown.sheet.answers?.length, 1);
});

test("a look has its colours and a picture of its letters, and one of them is suggested", async () => {
  for (const step of ["intent", "explore", "plan"] as const) await r.through(step);
  const look = (id: string, more = {}) => ({
    ...{ id, title: `Look ${id}`, line: "One line.", file: `tests/${id}.png` },
    ...more,
  });
  r.put("tests/letters.png", png(40));
  const a = { colours: ["#1f35f2", "#fbf0dc"], letters: "tests/letters.png", suggested: true };
  const { shown } = await r.show("looks", { answers: [look("a", a), look("b")] });
  const [first, second] = shown.sheet.answers ?? [];
  assert.deepEqual([first?.colours, first?.suggested], [a.colours, true]);
  assert.equal(first?.letters, "shown/looks/1/a-letters.png");
  assert.ok(shown.media.some(({ path }) => path === first?.letters));
  assert.equal(second?.colours, undefined);
  const wrong = [look("a", { ...a, colors: a.colours }), look("b", a)];
  const said = await refusal(r.show("looks", { answers: wrong }));
  assert.match(said, /no "colors"\. Write: "colours": \["#1f35f2","#fbf0dc"\]/);
});

test("a look may be mixed, and a note on one of them is no pick", async () => {
  for (const step of ["intent", "explore", "plan"] as const) await r.through(step);
  await r.show("looks");
  const lines = async () => {
    const said = await r.client.stepWait({ film: r.dir });
    assert.ok(said.status === "answered");
    return said.answer;
  };
  await r.app("notes", { film: "lio", text: "Not this.", at: { step: "looks", answer: "b" } });
  await r.decide("looks", { verdict: "changes" });
  const none = await lines();
  assert.equal(none.pick, undefined);
  assert.equal(none.decision.pick, undefined);
  assert.deepEqual(bare(none.lines).slice(1), [
    "The user picked none of them. A note on one of them is no pick.",
    "Note on b: Way b: Not this.",
    "This round of changes has no limit of its own: the time you tell the user counts.",
  ]);

  await r.show("looks", { came: await r.came() });
  const mix = { movement: "b", letters: "a", colours: "a" };
  const status = async (body: object) => (await r.decide("looks", body as never)).status;
  assert.equal(await status({ verdict: "approve", pick: "a", mix: { movement: "c" } }), 422);
  assert.equal(await status({ verdict: "approve", mix }), 422, "a mix is no pick either");
  await r.app("notes", { film: "lio", text: "Faster.", at: { step: "looks", answer: "a" } });
  assert.equal(await status({ verdict: "approve", pick: "a", mix }), 200);
  const { decision, lines: said } = await lines();
  assert.deepEqual(decision.mix, mix);
  assert.deepEqual(bare(said).slice(1), [
    "The user picked a: Way a",
    "The user mixes them, and it counts from now on:",
    "- movement: as in b, Way b",
    "- letters: as in a, Way a",
    "- colours: as in a, Way a",
    "Note on a: Way a: Faster.",
    "Time for Big moment: 0 of 20 minutes.",
  ]);
});
