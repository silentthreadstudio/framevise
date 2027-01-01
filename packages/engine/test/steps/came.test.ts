/** Every comment gets an answer: what is shown next says what became of each, or is refused. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach } from "node:test";
import type { RoomFilmResponse, SheetCame } from "@framevise/spec";
import { test } from "../helpers/spawning.ts";
import { png, refusal, rig } from "./rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig();
  await r.begin();
});
afterEach(() => r.close());

const detail = async () => (await r.app("films/lio")).body as unknown as RoomFilmResponse;
const write = async (text: string, at?: object) => {
  const { status, body } = await r.app("notes", { film: "lio", text, at });
  assert.equal(status, 200, JSON.stringify(body));
  return body.id as string;
};
const noteOf = async (id: string) => (await detail()).notes.find((n) => n.id === id);
const entry = (note: string, more: Partial<SheetCame> = {}) => ({
  ...{ note, done: true, what: "Warmer light." },
  ...more,
});

test("a new round is refused until each comment since the round before has its entry", async () => {
  await r.show("intent");
  const onPicture = await write("Closer", { step: "intent", answer: "b" });
  await r.decide("intent", { verdict: "changes", note: "Warmer." });
  const words = (await detail()).notes.find((n) => n.text === "Warmer.");
  assert.ok(words);
  assert.match(words.id, /^w-/);
  assert.deepEqual(words.where.at, { step: "intent", round: 1 });
  const { lines } = (await r.client.next({ film: r.dir })) as { lines: string[] };
  assert.match(lines.join("\n"), new RegExp(`\\[${words.id}\\]: Warmer\\.`));
  assert.ok((await noteOf(onPicture))?.read, "the Director has it");

  const refused = await refusal(r.show("intent"));
  assert.match(refused, new RegExp(`Intent, round 1\\. Note \\[${onPicture}\\] on b: .*Closer`));
  assert.match(refused, new RegExp(`\\[${words.id}\\]: Warmer\\.`));
  const half = await refusal(r.show("intent", { came: [entry(words.id), entry("n-nobody")] }));
  assert.match(half, /no comment of the user has the id "n-nobody"/);
  assert.match(half, new RegExp(onPicture));
  assert.doesNotMatch(half, /Warmer\./);

  const notDone = { done: false, why: "The drawing has no near side." };
  const came = [entry(words.id), entry(onPicture, notDone)];
  const { shown } = await r.show("intent", { came, own: ["A shorter title"] });
  assert.deepEqual([shown.sheet.came, shown.sheet.own], [came, ["A shorter title"]]);
  assert.deepEqual(
    [await noteOf(onPicture), await noteOf(words.id)].map((n) => [n?.state, n?.reply]),
    [
      ["ready", "The drawing has no near side."],
      ["ready", "Warmer light."],
    ],
  );
  assert.equal((await detail()).gates[0]?.earlier?.length, 1);
});

test("a yes with words is answered in the next step's first sheet; presses need no answer", async () => {
  await r.show("intent");
  await r.decide("intent", { verdict: "approve", pick: "a", note: "Yes, but no rain." });
  const refused = await refusal(r.show("explore"));
  assert.match(refused, /Yes, but no rain\./);
  await r.show("explore", { came: await r.came() });
  await r.decide("explore", { verdict: "approve", pick: "a" });
  await r.show("plan");
});

test("a comment on a picture is not done while the picture is the same", async () => {
  const pictures = [1, 2].map((n) => ({ title: `Sketch ${n}`, file: `tried/${n}.png` }));
  for (const { file } of pictures) r.put(file, png());
  const sheet = { answers: undefined, pictures };
  await r.show("intent", sheet);
  const id = await write("No hand, please.", { step: "intent", picture: 1 });
  const other = await write("Shorter.", { step: "intent" });
  const all = [entry(id), entry(other)];
  const refused = await refusal(r.show("intent", { ...sheet, came: all }));
  assert.match(refused, new RegExp(`"${id}" is said to be done.*the same file as before`));
  assert.doesNotMatch(refused, new RegExp(other));
  // Left as it is, he reads why; or it was made again.
  const stays = entry(id, { done: false, why: "It shows who holds it." });
  assert.equal((await r.show("intent", { ...sheet, came: [stays, all[1]] })).shown.round, 2);
  const again = await write("Still there.", { step: "intent", picture: 1 });
  r.put("tried/1.png", png(40));
  assert.equal((await r.show("intent", { ...sheet, came: [entry(again)] })).shown.round, 3);
});

test("go on is no yes while a comment waits", async () => {
  await r.show("intent");
  const id = await write("No hand, please.", { step: "intent", answer: "a" });
  await r.host.said("go on");
  const refused = await refusal(r.yes("intent", "go on", { pick: "a" }));
  assert.match(refused, new RegExp(`it is no yes.*\\[${id}\\].*No hand, please`, "s"));
  await r.show("intent", { came: await r.came() });
  await r.host.said("Go on.");
  await r.yes("intent", "Go on.", { pick: "a" });
  // A comment on a step with a yes is answered with the step that is open.
  const late = await write("Bluer.", { step: "intent", answer: "a" });
  const words = { film: r.dir, note: late, words: "Yes.", now: true as const };
  const { lines } = await r.client.stepAnswer(words);
  assert.match(lines.join("\n"), /run framevise show explore once/);
});

test("a note to the team does not hold up a first round, and is due with the second", async () => {
  await r.through("intent");
  r.put("finds/egg.json", JSON.stringify({ kind: "fact", title: "Eggs float" }));
  await detail();
  const early = await write("Make it funnier.");
  const press = await write("like", { step: "explore", find: "egg", mark: "like" });
  await r.client.next({ film: r.dir });
  // The first call only hands the note over, where no host brings it.
  await r.show("explore").catch(() => r.show("explore"));
  await r.decide("explore", { verdict: "changes", note: "Another." });
  const late = await write("And slower.");
  assert.deepEqual((await noteOf(late))?.where.at, { step: "explore", round: 1 });
  assert.equal((await noteOf(late))?.read, undefined, "sent, and nobody has it yet");
  // The note that was just sent is handed over first; then comes the refusal for want of entries.
  await refusal(r.show("explore"));
  const refused = await refusal(r.show("explore"));
  assert.match(refused, new RegExp(early));
  assert.doesNotMatch(refused, new RegExp(press));
});

test("the Director may write the file of a series, and next names it", async () => {
  await r.host.bash("framevise next");
  const file = join(r.folder, "series.md");
  assert.equal(await r.host.may("Write", { file_path: file }), "");
  assert.match(await r.host.may("Write", { file_path: join(r.folder, "other.md") }), /words only/);
  writeFileSync(file, "Episode 2: the hat.");
  const { lines } = (await r.client.next({ film: r.dir })) as { lines: string[] };
  assert.match(lines.join("\n"), /one of a series: read .*series\.md/);
});
