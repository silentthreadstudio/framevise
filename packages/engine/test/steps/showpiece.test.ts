/** How big a film is meant to be: who says it, and what a showpiece has to hold in each step. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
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
    assert.equal(await says("Size:"), "Size: small.");
    r.put("film.json", JSON.stringify({ ...film(), size: "showpiece", limits: { explore: 7 } }));
    assert.equal(await says("Time"), "Time for Explore: 0 of 7 minutes.");
  });

  test("a row that cannot be changed to the other size is refused", async () => {
    const said = await refusal(r.show("intent", intent(SMALL, SMALL)));
    assert.match(said, /The row "Tamaño" says how big the film is: it has one of the two sizes/);
  });
});
