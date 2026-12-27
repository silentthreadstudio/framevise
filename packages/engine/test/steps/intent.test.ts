/** Intent's sheet: rows that the user changes, one question, ways, and files that come later. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test as quick } from "node:test";
import { type RoomFilmResponse, rowValues, type Sheet } from "@framevise/spec";
import { test } from "../helpers/spawning.ts";
import { png, refusal, rig } from "./rig.ts";

const row = (name: string, value: string, more: object = {}) => ({ name, value, ...more });
const clear = {
  title: "Why the wifi is bad",
  format: "16x9",
  answers: undefined,
  pictures: ["Beginning", "Middle"].map((title) => ({ title, file: `tried/${title}.png` })),
  rows: [
    row("Length", "60 seconds"),
    row("Shape", "Wide"),
    row("Voice", "Calm", { others: [{ value: "Dry", file: "tried/dry.wav" }] }),
  ],
};
const question = {
  ask: "How should it end?",
  answers: [
    { id: "bar", title: "One bar left", suggested: true },
    { id: "fix", title: "The fix" },
  ],
};

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig();
  await r.host.said("/framevise A film about why the wifi is bad in my kitchen");
  await r.host.said("ok");
  await r.begin();
  await r.host.opened("fv-intent");
});
afterEach(() => r.close());

const detail = async () => (await r.app("films/lio")).body as unknown as RoomFilmResponse;
const answered = async () => {
  const said = await r.client.stepWait({ film: r.dir });
  assert.ok(said.status === "answered");
  return said.answer;
};

test("what he changed reaches the Director as one list, and a new shape is the film's at once", async () => {
  r.put("tried/Beginning.png", png());
  r.put("tried/Middle.png", png(9));
  await r.show("intent", { ...clear, ...question });
  const none = await r.decide("intent", {
    verdict: "approve",
    pick: "bar",
    changes: [{ row: 3, value: "Loud" }],
  });
  assert.match(String(none.body.message), /offers no "Loud" on row 3/);
  const changes = [
    { row: 1, value: "30 seconds" },
    { row: 2, value: "Tall" },
  ];
  assert.equal(
    (await r.decide("intent", { verdict: "approve", pick: "bar", changes })).status,
    200,
  );
  assert.deepEqual((await answered()).lines, [
    "Intent: yes, in the app.",
    'To "How should it end?" the user took what you suggested, bar: One bar left',
    "The user changed, and it counts from now on:",
    "- Length: 30 seconds, not 60 seconds",
    "- Shape: Tall, not Wide",
  ]);
  const film = JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8"));
  assert.deepEqual(Object.keys(film.formats), ["9x16"]);
});

test("a change of a row asks for a new round by itself; so do words on a row and on the question", async () => {
  await r.show("intent", { ...clear, ...question });
  const at = (more: object) => ({
    film: "lio",
    text: "Like the song",
    at: { step: "intent", ...more },
  });
  assert.equal((await r.app("notes", at({ row: 4 }))).status, 422);
  assert.equal((await r.app("notes", at({ row: 1 }))).status, 200);
  assert.equal((await r.app("notes", at({ ask: true }))).status, 200);
  await r.decide("intent", { verdict: "changes", changes: [{ row: 1, value: "90 seconds" }] });
  const { lines } = await answered();
  assert.deepEqual(lines.slice(1), [
    "The user changed, and it counts from now on:",
    "- Length: 90 seconds, not 60 seconds",
    "Note on Length: Like the song",
    'Note on the question "How should it end?": Like the song',
  ]);
});

test("words on the question stand for a pick", async () => {
  await r.show("intent", { ...clear, ...question });
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 422);
  await r.app("notes", { film: "lio", text: "It never ends", at: { step: "intent", ask: true } });
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 200);
});

test("what is missing blocks nothing, and comes into its place in the same round", async () => {
  r.put("tried/Beginning.png", png());
  const first = await r.show("intent", clear);
  assert.equal(first.notes.length, 2);
  assert.match(first.notes.join(), /Middle\.png is not there yet[\s\S]*dry\.wav is not there yet/);
  assert.equal(first.shown.media.length, 1);
  const again = () => r.client.stepShow({ film: r.dir, step: "intent" });

  r.put("tried/Middle.png", png(9));
  const { shown, notes } = await again();
  assert.deepEqual([shown.round, shown.media.length, notes.length], [1, 2, 1]);
  assert.deepEqual(shown.sheet, first.shown.sheet);
  assert.ok(existsSync(join(r.dir, "shown/intent/1/picture-2.png")));
  const [gate] = (await detail()).gates;
  assert.deepEqual([gate?.submission?.shown?.round, gate?.earlier], [1, undefined]);

  // Another picture in the place of one that he saw is something new to look at.
  r.put("tried/Beginning.png", png(77));
  assert.equal((await again()).shown.round, 2);
  assert.equal((await detail()).gates[0]?.earlier?.length, 1);
});

test("the app is told what the film began with", async () => {
  assert.equal((await detail()).work?.idea, "A film about why the wifi is bad in my kitchen");
});

test("a sheet that mixes two things says which one to write", async () => {
  const refused = async (over: object) => {
    r.sheet("intent", { answers: undefined, ...over });
    return refusal(r.client.stepShow({ film: r.dir, step: "intent" }));
  };
  const plain = question.answers.map(({ id, title }) => ({ id, title }));
  assert.match(
    await refused({ ...question, answers: plain }),
    /"suggested": true[\s\S]*its picture/,
  );
  assert.match(await refused({ answers: question.answers }), /Write: "ask"/);
  const ways = plain.map((a) => ({ ...a, line: "x", file: `tried/${a.id}.png` }));
  assert.match(await refused({ answers: ways, rows: clear.rows }), /take them out/);
  assert.match(await refused({ rows: [row("Length", "")] }), /In "rows", number 1/);
  assert.match(await refused({ rows: clear.rows, format: undefined }), /Write: "format"/);
});

quick("a length offers the next ones, in the words of the sheet", () => {
  const values = (value: string, more: object = {}, sheet: Partial<Sheet> = {}) =>
    rowValues({ say: "x", ...sheet }, { name: "Length", value, ...more }).map((one) => one.value);
  assert.deepEqual(values("60 seconds"), ["30 seconds", "60 seconds", "90 seconds"]);
  assert.deepEqual(values("45 segundos"), ["30 segundos", "45 segundos", "60 segundos"]);
  assert.deepEqual(values("15 seconds"), ["15 seconds", "30 seconds", "60 seconds"]);
  assert.deepEqual(values("200 seconds"), ["120 seconds", "180 seconds", "200 seconds"]);
  assert.deepEqual(values("2 minutes"), ["2 minutes"]);
  assert.deepEqual(values("20 to 30 seconds"), ["20 to 30 seconds"]);
  assert.deepEqual(values("60 seconds", { others: [{ value: "A minute" }] }), [
    "60 seconds",
    "A minute",
  ]);
  assert.deepEqual(values("Vertical", { kind: "shape" }, { format: "9x16" }), [
    "Wide",
    "Vertical",
    "Square",
  ]);
});
