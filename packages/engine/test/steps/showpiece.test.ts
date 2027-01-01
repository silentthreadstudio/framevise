/** How big a film is meant to be: who says it, and what a showpiece has to hold in each step. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { hardLacks } from "../../src/steps/showpiece.ts";
import { refusal, rig } from "./rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig();
  await r.begin();
});
afterEach(() => r.close());

const film = () => JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8"));
const says = async (begins: string) => {
  const now = await r.client.next({ film: r.dir });
  return (now && "lines" in now ? now.lines : []).find((l) => l.startsWith(begins)) ?? "";
};
const SMALL = { value: "Pequeña, un chiste", size: "small" };
const BIG = { value: "Grande, cada escena otro mundo", size: "showpiece" };
const LENGTH = { name: "Length", value: "9 seconds" };
/** Intent with the size it proposes, and the other one. */
const intent = (now = SMALL, other = BIG) => ({
  answers: undefined,
  rows: [LENGTH, { name: "Tamaño", ...now, others: [other] }],
});

describe("the size", () => {
  test("is proposed in Intent, and is what the user leaves or takes, in any language", async () => {
    assert.match(await says("Size:"), /^Size: not said yet, .*Propose small or showpiece as a row/);
    await r.show("intent", intent());
    assert.equal(film().size, undefined, "nobody has said yes to it");
    const changes = [{ row: 2, value: BIG.value }];
    assert.equal((await r.decide("intent", { verdict: "approve", changes })).status, 200);
    assert.equal(film().size, "showpiece");
    assert.match(await says("Size:"), /^Size: showpiece\./);
    assert.equal(await says("Time"), "Time for Explore: 0 of 20 minutes.");
    assert.match(await says("Size:"), /could not be made with one place and one view/);
  });

  test("stands with a yes that changes nothing, and can be changed later", async () => {
    await r.show("intent", intent(BIG, SMALL));
    await r.decide("intent", { verdict: "approve" });
    assert.equal(film().size, "showpiece");
    r.put("film.json", JSON.stringify({ ...film(), size: "small" }));
    assert.equal(await says("Size:"), "Size: small.");
    assert.equal(await says("Time"), "Time for Explore: 0 of 15 minutes.");
  });

  test("is small where nobody said it, and limits of the film's own go first", async () => {
    await r.through("intent");
    assert.equal(film().size, undefined);
    assert.match(await says("Size:"), /^Size: small, as nobody said it\. .*"size": "showpiece"/);
    r.put("film.json", JSON.stringify({ ...film(), size: "showpiece", limits: { explore: 7 } }));
    assert.equal(await says("Time"), "Time for Explore: 0 of 7 minutes.");
  });

  test("is said with an intent that the user brought along, and never small in silence", async () => {
    await r.host.said("A showpiece, please. All of it is in intent.md");
    r.put("intent.md", "An old man sells umbrellas.");
    const words = "A showpiece, please";
    const brought = { brought: true } as const;
    const said = await refusal(r.yes("intent", words, brought));
    assert.match(said, /--size showpiece or --size small/);
    assert.equal(await says("Size:").then((l) => l.startsWith("Size: not said yet")), true);
    const { now } = await r.yes("intent", words, { ...brought, size: "showpiece" });
    assert.equal(film().size, "showpiece");
    assert.ok(now.lines.some((l) => l.startsWith("Size: showpiece.")));
    r.put("explore.md", "Two ways.");
    const later = r.yes("explore", words, { ...brought, size: "small" });
    assert.match(await refusal(later), /goes only with an intent/);
  });

  test("a row that cannot be changed to the other size is refused", async () => {
    const said = await refusal(r.show("intent", intent(SMALL, SMALL)));
    assert.match(said, /The row "Tamaño" says how big the film is: it has one of the two sizes/);
  });
});

/** Six moments of a second and a half; `over` changes those it names, by their number. */
const plan = (over: Record<number, object> = {}) => ({
  moments: Array.from({ length: 6 }, (_, i) => ({
    ...{ title: `Part ${i + 1}`, seconds: 1.5, file: `tried/plan-${i + 1}.png`, see: "A street." },
    ...(i > 0 ? { new: "We are nearer now.", newIn: ["camera"] } : {}),
    ...(i === 3 ? { big: true, hard: true } : {}),
    ...(i === 4 ? { hard: true } : {}),
    ...over[i + 1],
  })),
});
const showpiece = () => r.put("film.json", JSON.stringify({ ...film(), size: "showpiece" }));

describe("the plan of a showpiece", () => {
  beforeEach(async () => {
    await r.through("intent");
    await r.through("explore");
    showpiece();
  });
  const said = (over: Record<number, object>) => refusal(r.show("plan", plan(over)));

  test("says in each moment what is new, and which are the hardest", async () => {
    assert.match(await says("Size:"), /"new" and "newIn".*"hard": true/);
    const none = { new: undefined, newIn: undefined };
    const missing = await said({ 2: none, 5: { ...none, hard: undefined } });
    assert.match(missing, /Missing in 2 "Part 2" and 5 "Part 5"\. Write in each: "new": "/);
    assert.match(missing, /the hardest to make, have "hard": true.* Here one has it\./);
    assert.match(
      await said({ 3: { newIn: ["camera", "colour"] } }),
      /number 3: "newIn" .*Write: "newIn": \["camera"\]/,
    );
    await r.show("plan", plan());
  });

  test("may rest for two moments, and not for three in a row", async () => {
    const rest = { new: "Nothing: the same street.", newIn: [] };
    assert.match(
      await said({ 2: rest, 3: rest, 4: rest }),
      /The moments 2 "Part 2", 3 "Part 3" and 4 "Part 4" bring nothing new in the picture/,
    );
    await r.show("plan", plan({ 2: rest, 3: rest, 5: rest, 6: rest }));
    await r.decide("plan", { verdict: "approve" });
    const page = readFileSync(join(r.dir, "plan.md"), "utf8");
    assert.match(page, /\| It becomes \| New in the picture \| Sketch \|/);
    assert.match(page, /Part 4 \(the big moment\) \(hard to make\).*We are nearer now\./);
  });

  test("asks nothing of a small film", async () => {
    r.put("film.json", JSON.stringify({ ...film(), size: "small" }));
    await r.show("plan");
  });
});

describe("the hard moments of a showpiece", () => {
  const one = (scenes?: object[], more: object = {}) => ({
    answers: [{ id: "a", title: "Both", line: "One sentence.", file: "tests/hard.mp4" }],
    ...(scenes ? { scenes } : {}),
    ...more,
  });
  const BOTH = [
    { title: "Part 4", from: 0, to: 0.5, moment: 4 },
    { title: "Part 5", from: 0.5, to: 1, moment: 5 },
  ];

  test("are all in the clip, by their place in the plan as the user left it", async () => {
    await r.through("intent");
    await r.through("explore");
    showpiece();
    await r.show("plan", plan());
    // The first moment goes out, so the hard ones are 3 and 4 now.
    const moments = [2, 3, 4, 5, 6].map((of) => ({ of }));
    assert.equal((await r.decide("plan", { verdict: "approve", moments })).status, 200);
    assert.match(await refusal(r.show("looks", { alsoMoment: true })), /Take "alsoMoment" out/);
    await r.through("looks");
    assert.match(await says("Size:"), /the hardest moments of the plan, 3 "Part 4" and 4 "Part 5"/);
    assert.match(await refusal(r.show("moment", one())), /Missing: 3 "Part 4" and 4 "Part 5"\./);
    assert.match(await refusal(r.show("moment", one(BOTH))), /Missing: 3 "Part 4"\./);
    const now = BOTH.map((scene) => ({ ...scene, moment: scene.moment - 1 }));
    await r.show("moment", one(now));
    assert.equal((await r.decide("moment", { verdict: "approve", pick: "a" })).status, 200);
  });

  test("are two at least where the plan marks none, and late, what is there with its doubt", () => {
    const moments = [1, 2, 3].map((n) => ({ n, title: `Part ${n}` }));
    const sheet = (scenes: object[], weak?: string) =>
      ({ say: "Both.", scenes, ...(weak ? { weak } : {}) }) as Parameters<typeof hardLacks>[0];
    const lacks = (own: ReturnType<typeof sheet>, late = false, hard = moments.slice(1)) =>
      hardLacks(own, moments, hard, late).map(({ message }) => message);
    const [first, second] = BOTH.map((scene, i) => ({ ...scene, moment: i + 1 }));
    assert.match(lacks(sheet([first ?? {}]), false, [])[0] ?? "", /two or three hard moments/);
    assert.deepEqual(lacks(sheet([first ?? {}, second ?? {}]), false, []), []);
    assert.match(
      lacks(sheet(BOTH))[0] ?? "",
      /The plan has 3 moments, and "scenes" names moment 4/,
    );
    assert.match(lacks(sheet([second ?? {}]), true)[0] ?? "", /show what is there now/);
    assert.deepEqual(lacks(sheet([second ?? {}], "Part 3 is not there yet."), true), []);
    assert.equal(lacks(sheet([second ?? {}], "Part 3 is not there yet."))[0]?.includes("3"), true);
  });

  test("a small film shows its big moment as before", async () => {
    for (const step of ["intent", "explore", "plan", "looks", "moment"] as const) {
      await r.through(step);
    }
    assert.equal(await says("Size:"), "Size: small.");
  });
});
