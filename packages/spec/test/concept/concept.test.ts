import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Concept, CRITIC_QUESTIONS } from "../../src/index.ts";

const option = {
  id: "cold-open",
  sentence: "One request, followed to the edge and back.",
  tension: "it feels instant, it travels far",
  carrier: "one packet",
  grammar: "each beat starts where the packet lands",
  music: "none: the ticks carry the pace",
  material: [
    { what: "the trace", path: "research/subject.md" },
    { what: "the docs", url: "https://example.org" },
  ],
  technique: "a match cut: the route is the subject",
  medium: "2D: a route is a line",
  bar: "a plain, exact explainer",
  limits: "no host names",
  drivenBy: "the measured trace",
};
const ok = (value: unknown) => Concept.safeParse(value).success;

describe("Concept", () => {
  test("takes options with every field filled", () => {
    assert.ok(ok({ options: [option] }));
    assert.equal(ok({ options: [] }), false);
  });

  test("refuses two options with one id", () => {
    assert.equal(ok({ options: [option, { ...option }] }), false);
    assert.ok(ok({ options: [option, { ...option, id: "warm-open" }] }));
  });

  test("names every later option that repeats an id", () => {
    const other = { ...option, id: "warm-open" };
    const got = Concept.safeParse({ options: [option, other, option, option] });
    assert.deepEqual(
      got.error?.issues.map(({ path, message }) => [path.join("."), message]),
      [
        ["options.2.id", "another option has this id"],
        ["options.3.id", "another option has this id"],
      ],
    );
  });

  test("refuses a missing or blank field, or one over two lines", () => {
    for (const field of Object.keys(option)) {
      for (const value of [undefined, "", "  ", "one\ntwo"]) {
        assert.equal(ok({ options: [{ ...option, [field]: value }] }), false, `${field} ${value}`);
      }
    }
  });

  test("takes an option with a one-line feeling, and an older one with none", () => {
    assert.ok(ok({ options: [option] }));
    assert.ok(ok({ options: [{ ...option, feeling: "relief" }] }));
    for (const feeling of ["", "  ", "one\ntwo", 3]) {
      assert.equal(ok({ options: [{ ...option, feeling }] }), false, String(feeling));
    }
  });

  test("takes an empty material list, and each item with a path or a url", () => {
    assert.ok(ok({ options: [{ ...option, material: [] }] }));
    for (const material of [
      [{ what: "x" }],
      [{ what: "x", path: "a.png", url: "https://example.org" }],
      [{ path: "a.png" }],
      [{ what: "x", path: "../a.png" }],
    ]) {
      assert.equal(ok({ options: [{ ...option, material }] }), false, JSON.stringify(material));
    }
  });
});

describe("an option's critic", () => {
  const judged = (critic: unknown) => ok({ options: [{ ...option, critic }] });
  const failed = [{ question: "tension", why: "both can be had" }];

  test("says who judged and what failed, and an older concept has none", () => {
    assert.ok(ok({ options: [option] }));
    assert.ok(judged({ by: "critic", failed: [] }));
    assert.ok(judged({ by: "author", failed }));
  });

  test("refuses an unknown judge or question, and a reason that is not one line", () => {
    for (const critic of [
      {},
      { by: "critic" },
      { by: "owner", failed: [] },
      { by: "critic", failed: [{ question: "taste", why: "x" }] },
      { by: "critic", failed: [{ question: "bar" }] },
      { by: "critic", failed: [{ question: "bar", why: "one\ntwo" }] },
    ]) {
      assert.equal(judged(critic), false, JSON.stringify(critic));
    }
  });

  test("takes a reason of 300 characters and no more", () => {
    const why = (length: number) =>
      judged({ by: "critic", failed: [{ question: "real", why: "w".repeat(length) }] });
    assert.ok(why(300));
    assert.equal(why(301), false);
  });

  test("names the questions as the critic does", () => {
    const path = "../../../../skills/fv-concept/references/critic.md";
    const critic = readFileSync(join(import.meta.dirname, path), "utf8");
    const names = [...critic.matchAll(/^(?:\d )?([a-z][a-z ]+): /gm)].map((m) => m[1]);
    assert.deepEqual(names, [...CRITIC_QUESTIONS]);
  });
});
