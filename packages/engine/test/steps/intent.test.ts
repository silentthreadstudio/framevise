/** Intent's sheet: rows that the user changes, one question, ways, and files that come later. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test as quick } from "node:test";
import {
  type FormatId,
  type RoomFilmResponse,
  rowValues,
  type Sheet,
  withShape,
} from "@framevise/spec";
import { test } from "../helpers/spawning.ts";
import { bare, png, refusal, rig } from "./rig.ts";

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
    "Time for Explore: 0 of 15 minutes.",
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
  assert.deepEqual(bare(lines).slice(1), [
    "The user changed, and it counts from now on:",
    "- Length: 90 seconds, not 60 seconds",
    "Note on Length: Like the song",
    'Note on the question "How should it end?": Like the song',
    "This round of changes has no limit of its own: the time you tell the user counts.",
  ]);
});

test("words on the question stand for a pick", async () => {
  await r.show("intent", { ...clear, ...question });
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 422);
  await r.app("notes", { film: "lio", text: "It never ends", at: { step: "intent", ask: true } });
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 200);
});

test("what is missing comes into its place by itself, in the same round", async () => {
  r.put("tried/Beginning.png", png());
  const again = () => r.client.stepShow({ film: r.dir, step: "intent" });
  const { shown, lines } = await r.show("intent", clear);
  assert.equal(shown.media.length, 1);
  assert.match(
    lines.join("\n"),
    /Still missing, and made now: tried\/Middle\.png, tried\/dry\.wav\./,
  );
  const next = (await r.client.next({ film: r.dir })) as { lines: string[] };
  assert.match(next.lines.join("\n"), /made now: tried\/Middle\.png/);

  // Half written: not taken, and not refused for good.
  r.put("tried/Middle.png", png(9).subarray(0, 20));
  assert.equal((await detail()).gates[0]?.submission?.shown?.media.length, 1);
  r.put("tried/Middle.png", png(9));
  const [gate] = (await detail()).gates;
  assert.equal(gate?.submission?.shown?.media.length, 2);
  assert.deepEqual([gate?.submission?.shown?.round, gate?.earlier], [1, undefined]);
  assert.ok(existsSync(join(r.dir, "shown/intent/1/picture-2.png")));

  // Shown again all the same: he has what he had.
  const same = await again();
  assert.deepEqual([same.shown.round, same.shown.sheet], [1, shown.sheet]);
  assert.match(same.lines.join("\n"), /as it was[\s\S]*made now: tried\/dry\.wav\./);
  // Other words are something new to look at.
  assert.equal((await r.show("intent", { ...clear, say: "Other words." })).shown.round, 2);
  assert.equal((await detail()).gates[0]?.earlier?.length, 1);
});

test("a picture he sees may be made again until he answers, in the same round", async () => {
  const copy = () => readFileSync(join(r.dir, "shown/intent/1/picture-1.png"));
  const later = (seed: number) => {
    r.put("tried/Beginning.png", png(seed));
  };
  r.put("tried/Beginning.png", png());
  await r.show("intent", {
    ...clear,
    rows: clear.rows.slice(0, 2),
    pictures: clear.pictures.slice(0, 1),
  });
  later(9);
  const now = (await detail()).gates[0]?.submission?.shown;
  assert.deepEqual([now?.round, now?.media.map((one) => one.again)], [1, [1]]);
  assert.deepEqual(copy(), png(9));
  // What he said yes to stays what he saw.
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 200);
  later(33);
  await detail();
  assert.deepEqual(copy(), png(9));
});

test("while Intent waits, only what it names is made, and only for that a helper is sent", async () => {
  const picture = (out: string) =>
    refusal(
      r.client.makePicture({
        film: r.dir,
        folder: r.dir,
        page: "tried/no.html",
        out,
        seconds: [0],
      }),
    );
  const send = (prompt: string, agent = "fv-art-director") =>
    r.host.may("Agent", { subagent_type: agent, prompt: `Video: lio\nOpen: fv-drawn\n${prompt}` });
  r.put("tried/Beginning.png", png());
  await r.show("intent", clear);
  // Past the lock, the next thing in its way is the page that nobody wrote.
  assert.match(await picture("tried/Middle.png"), /There is no page/);
  const only = /Until then only these files of it are made: tried\/Beginning\.png/;
  assert.match(await picture("tried/other.png"), only);
  assert.match(await picture("tried/Beginning.png"), /There is no page/);
  assert.equal(await send("Draw tried/Middle.png."), "");
  assert.match(await send("Draw three looks."), only);
  assert.match(await send("Draw tried/Middle.png.", "fv-animator"), /no work in Intent/);

  // The yes needs no picture, and one that comes after it changes nothing.
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 200);
  r.put("tried/Middle.png", png(9));
  const after = await detail();
  assert.equal(after.gates[0]?.submission?.shown?.media.length, 1);
  assert.equal(after.gates[0]?.gate.status, "decided");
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
  const both = ways.map((a) => ({ ...a, suggested: true as const }));
  assert.match(await refused({ answers: both }), /Only one of the ways/);
  assert.match(await refused({ rows: [row("Length", "")] }), /In "rows", number 1/);
  assert.match(await refused({ rows: clear.rows, format: undefined }), /Write: "format"/);
});

test("one of the ways may be suggested, and a yes still has to name one", async () => {
  const way = { line: "x", file: "tried/late.png" };
  await r.show("intent", { answers: question.answers.map((a) => ({ ...a, ...way })) });
  assert.equal((await r.decide("intent", { verdict: "approve" })).status, 422);
  assert.equal((await r.decide("intent", { verdict: "approve", pick: "fix" })).status, 200);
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
  // The app has one word for a shape, whatever the sheet says.
  const named = (value: string, film?: FormatId, format?: FormatId) => {
    const sheet = { rows: [{ name: "Shape", value }], ...(format ? { format } : {}) };
    const { rows, format: is } = withShape(sheet, film);
    return [rows?.[0]?.value, is];
  };
  assert.deepEqual(named("16x9"), ["Wide", "16x9"]);
  assert.deepEqual(named("1080 x 1920, vertical", "16x9"), ["Tall", "9x16"]);
  assert.deepEqual(named("tall 9:16"), ["Tall", "9x16"]);
  assert.deepEqual(named("Cuadrado", "1x1"), ["Square", "1x1"]);
  assert.deepEqual(named("Vertical", "16x9", "9x16"), ["Tall", "9x16"]);
  assert.deepEqual(named("As the poster"), ["As the poster", undefined]);
  assert.deepEqual(values("Vertical", { kind: "shape" }, { format: "9x16" }), [
    "Wide",
    "Vertical",
    "Square",
  ]);
});

test("a note on one sketch of a single Intent stays with that sketch", async () => {
  r.put("tried/Beginning.png", png());
  r.put("tried/Middle.png", png(9));
  await r.show("intent", clear);
  const on = (picture: number) =>
    r.app("notes", { film: "lio", text: "Closer", at: { step: "intent", picture } });
  assert.match(String((await on(3)).body.message), /shows no picture 3/);
  const { body } = await on(2);
  assert.deepEqual((body as { where: object }).where, {
    at: { step: "intent", picture: 2, round: 1 },
  });
  assert.equal((body as { to?: string }).to, undefined);
  await r.decide("intent", { verdict: "changes" });
  assert.ok(bare((await answered()).lines).includes('Note on the sketch "Middle": Closer'));
});

test("a raw idea's question never names the film: what the user takes does", async () => {
  const title = () => JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8")).title;
  await r.show("intent", { title: "What should it be about?" });
  await r.decide("intent", { verdict: "approve", pick: "b" });
  const { answers } = JSON.parse(readFileSync(join(r.dir, "show/intent.json"), "utf8"));
  assert.equal(title(), answers.find(({ id }: { id: string }) => id === "b").title);
});
