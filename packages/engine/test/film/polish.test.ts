/**
 * The polish rounds: what a submit of the animatic, the motion test, the critique or the film is
 * told while they lack something, and what a round lets move.
 */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { PolishPlace, PolishRound } from "@framevise/spec";
import { keepPolish, polishMisses } from "../../src/film/polish.ts";
import { test } from "../helpers/deadline.ts";
import { drew, round, roundPath, writeRound } from "../helpers/rounds.ts";
import { earlierGraph } from "../process/earlier.ts";
import { beat, film, type Json, type Rig, rig } from "./two-scenes.ts";

/** What `step` lacks, in one text. */
const lacks = (r: Rig, step: string) =>
  polishMisses(r.journal, r.film, step)
    .map((m) => m.message)
    .join("\n");
const write = (r: Rig, place: PolishPlace, ...rounds: ReturnType<typeof round>[]) => {
  for (const one of rounds) writeRound(r.dir, place, one);
};

let videos = 0;
/** A video assembled at `path`, whose sound is `sound`. */
const assembled = (r: Rig, path: string, sound = "silent") =>
  r.journal.appendJob("demo", {
    id: `video-${++videos}`,
    kind: "assemble",
    status: "done",
    made: [{ path, sha256: "a".repeat(64), from: { picture: "p", sound } }],
  });

/** The first animatic drawn and assembled, and judged in round 0. */
async function judged() {
  const r = await rig();
  for (const id of ["b1", "b2"]) drew(r.journal, "demo", id, "first");
  assembled(r, "film/animatic/demo-9x16.mp4");
  write(r, "animatic", round("animatic", 0, { score: 5 }));
  return r;
}
/** Round 1 written too, its scene drawn anew. */
async function redone(last: Parameters<typeof round>[2] = {}) {
  const r = await judged();
  drew(r.journal, "demo", "b1", "second");
  write(r, "animatic", round("animatic", 1, last));
  return r;
}
const STEP = { animatic: "script", beat: "beat", film: "film" } as const;

/** The filled example a refusal ends with: the JSON from `start` on. */
function example(message: string, start: string): Json {
  const from = message.lastIndexOf(start);
  assert.ok(from >= 0, message);
  for (let to = message.length; to > from; to--) {
    try {
      return JSON.parse(message.slice(from, to));
    } catch {}
  }
  return assert.fail(`no JSON in ${message}`);
}

describe("round 0", () => {
  for (const [step, path] of [
    ["script", "critique/rounds/animatic/0.json"],
    ["beat", "critique/rounds/beat/0.json"],
    ["critique", "critique/rounds/film/0.json"],
    ["film", "critique/rounds/film/0.json"],
  ] as const) {
    test(`is asked for at ${step}, with one written out`, async () => {
      const r = await rig();
      const [miss, ...more] = polishMisses(r.journal, r.film, step);
      assert.equal(miss?.path, path);
      assert.deepEqual(more, []);
      assert.match(miss?.message ?? "", /is missing: nobody has judged .* Next: /);
      const shown = example(miss?.message ?? "", '{"round"');
      assert.ok(PolishRound.safeParse(shown).success);
      // Copied as it is, it is refused: it scores one part, of scenes no film has.
      r.write(path, JSON.stringify(shown));
      assert.match(
        lacks(r, step),
        /has no score for .*\n.*names 1 weak moments.*\n.*no such scene/s,
      );
    });
  }

  test("is all the critique asks for", async () => {
    const r = await rig();
    write(r, "film", round("film", 0, { score: 4 }));
    assert.equal(lacks(r, "critique"), "");
    assert.match(lacks(r, "film"), /film\/1\.json is missing/);
  });

  test("scores every part of what is judged, and names three weak moments", async () => {
    const r = await rig();
    const whole = round("film", 0);
    write(r, "film", {
      ...whole,
      scores: whole.scores.filter((s) => s.part !== "sound" && s.part !== "look"),
      weakest: whole.weakest.slice(1),
    });
    const said = lacks(r, "critique");
    assert.match(said, /film\/0\.json has no score for look and sound\. Next: add to "scores"/);
    assert.match(said, /film\/0\.json names 2 weak moments, and a round names the three weakest/);
    assert.equal(example(said.split("\n")[0] ?? "", '{"part"').part, "look");
  });

  test("names scenes the film has", async () => {
    const r = await rig();
    write(r, "film", round("film", 0, { scene: "b9" }));
    assert.match(
      lacks(r, "critique"),
      /names "b9" in "weakest".* write the scene's id .*: b1, b2\./,
    );
  });

  test("that cannot be read or used is told by its field", async () => {
    const r = await rig();
    const path = roundPath("film", 0);
    r.write(path, "{");
    assert.match(lacks(r, "critique"), /film\/0\.json.* write it again as one JSON object/);
    r.write(path, JSON.stringify({ ...round("film", 0), by: "owner" }));
    assert.match(lacks(r, "critique"), /film\/0\.json cannot be used: by: .* Next: mend that/);
    write(r, "film", round("film", 0));
    r.write(path, JSON.stringify({ ...round("film", 0), round: 3 }));
    assert.match(lacks(r, "critique"), /"round" is 3, and this file is round 0/);
    const [a, b, c] = round("film", 0).weakest;
    assert.ok(a && b && c);
    write(r, "film", round("film", 0, { weakest: [a, { ...b, id: a.id }, { ...c, to: 0 }] }));
    assert.match(lacks(r, "critique"), /weak moment "enter-0" stands there twice; "rest-0" ends/);
  });
});

describe("a later round", () => {
  for (const place of ["animatic", "beat", "film"] as const) {
    test(`is asked for at ${place}, with the weak moments to redo`, async () => {
      const r = await rig();
      write(r, place, round(place, 0, { score: 5 }));
      const said = lacks(r, STEP[place]);
      assert.match(said, new RegExp(`critique/rounds/${place}/1\\.json is missing`));
      assert.match(said, /"enter-0" \(scene b1, 0 to 1 s: it could be any shape\)/);
      assert.match(said, /Next: redo .* run framevise render b1, framevise mix/);
      assert.equal(example(said, '{"id"').id, "enter-0");
    });
  }

  test("that answers each weak moment, drawn anew and ended, is enough", async () => {
    const r = await redone({ stop: "at the measure" });
    assert.equal(lacks(r, "script"), "");
  });

  test("that leaves a weak moment out is refused by its name", async () => {
    const r = await redone();
    const whole = round("animatic", 1, { stop: "at the measure" });
    write(r, "animatic", { ...whole, redone: whole.redone?.slice(1) ?? [] });
    const said = lacks(r, "script");
    assert.match(said, /animatic\/1\.json says nothing of "enter-0" .*, which round 0 named weak/);
    assert.doesNotMatch(said, /turn-0/);
    assert.equal(example(said, '{"id"').id, "enter-0");
  });

  test("that calls a scene redone which was never drawn differently is refused", async () => {
    const r = await judged();
    write(r, "animatic", round("animatic", 1, { stop: "at the measure" }));
    const never =
      /animatic\/1\.json says .* were redone, but framevise has drawn scene b1 in no other way/;
    assert.match(lacks(r, "script"), never);
    // The same picture again, and another scene, are not it.
    drew(r.journal, "demo", "b1", "first");
    drew(r.journal, "demo", "b2", "second");
    assert.match(lacks(r, "script"), never);
    drew(r.journal, "demo", "b1", "second");
    assert.equal(lacks(r, "script"), "");
  });

  test("may keep the old version, once the new one was drawn", async () => {
    const r = await redone({ stop: "at the measure" });
    drew(r.journal, "demo", "b1", "first");
    assert.equal(lacks(r, "script"), "");
  });

  test("needs a new drawing of its own", async () => {
    const r = await redone();
    write(r, "animatic", round("animatic", 2, { stop: "at the measure" }));
    assert.match(lacks(r, "script"), /animatic\/2\.json says .* in no other way since round 1/);
    drew(r.journal, "demo", "b1", "third");
    assert.equal(lacks(r, "script"), "");
  });

  test("is not a second one where its first change reaches another format", async () => {
    const r = await redone();
    write(r, "animatic", round("animatic", 2, { stop: "at the measure" }));
    // The helper drew "second" in both formats: that was round 1. Again in one alone is round 2.
    drew(r.journal, "demo", "b1", "second");
    assert.match(lacks(r, "script"), /in no other way since round 1/);
    drew(r.journal, "demo", "b1", "third", ["16x9"]);
    assert.equal(lacks(r, "script"), "");
    write(r, "animatic", round("animatic", 2), round("animatic", 3, { stop: "at the measure" }));
    drew(r.journal, "demo", "b1", "third", ["9x16"]);
    assert.match(lacks(r, "script"), /animatic\/3\.json says .* in no other way since round 2/);
    drew(r.journal, "demo", "b1", "fourth", ["9x16"]);
    assert.equal(lacks(r, "script"), "");
  });

  test("may answer a weak moment of the sound with a new sound alone", async () => {
    const r = await judged();
    const start = round("animatic", 0, { score: 5 });
    const weakest = start.weakest.map((w) => ({ ...w, part: "sound" as const }));
    write(r, "animatic", { ...start, weakest }, round("animatic", 1, { stop: "at the measure" }));
    assert.match(lacks(r, "script"), /in no other way/);
    assembled(r, "film/animatic/demo-9x16.mp4", "a new mix");
    assert.equal(lacks(r, "script"), "");
  });

  test("may answer a weak moment by taking its scene out", async () => {
    const r = await judged();
    write(r, "animatic", round("animatic", 1, { stop: "at the measure", scene: "b2" }));
    write(r, "animatic", {
      ...round("animatic", 1, { stop: "at the measure", scene: "b2" }),
      redone: round("animatic", 1).redone,
    });
    film(r, (f) => f.beats.shift());
    assert.equal(lacks(r, "script"), "");
  });
});

describe("the end of the rounds", () => {
  /** The film judged in round 0, sent on with the critique, then redone in round 1. */
  async function atFilm(...later: Parameters<typeof round>[2][]) {
    const r = await rig();
    drew(r.journal, "demo", "b1", "0");
    write(r, "film", round("film", 0, { score: 5 }));
    keepPolish(r.journal, r.film, "critique");
    for (const [i, last] of later.entries()) {
      drew(r.journal, "demo", "b1", String(i + 1));
      write(r, "film", round("film", i + 1, last));
    }
    return r;
  }
  /** The scores of the seven parts, in the order of the card. */
  const scored = (n: number, ...scores: number[]) =>
    round("film", n).scores.map((s, i) => ({ ...s, score: scores[i] ?? 8 }));

  for (const place of ["animatic", "beat"] as const) {
    test(`comes at the ${place} after one real round, whatever the scores`, async () => {
      const r = await rig();
      drew(r.journal, "demo", "b1", "0");
      assembled(r, place === "beat" ? "beats/b1/renders/b1-9x16.mp4" : "film/animatic/a.mp4");
      write(r, place, round(place, 0, { score: 5 }), round(place, 1, { score: 4 }));
      assert.match(lacks(r, STEP[place]), /in no other way/);
      drew(r.journal, "demo", "b1", "1");
      assert.equal(lacks(r, STEP[place]), "");
    });
  }

  test("tells what stayed weak where the next place is judged", async () => {
    const r = await redone();
    assert.match(
      lacks(r, "beat"),
      /Still weak in the last round of the animatic, so look there too: "enter-1" \(scene b1,/,
    );
  });

  test("is written down in the film, and which end fits is told", async () => {
    const low = lacks(await atFilm({ score: 6 }), "film");
    assert.match(low, /1\.json has no "stop".*argument has 6 of 8.* Next: go on: redo/);
    assert.match(low, /if the owner asked to see it now: "stop": "asked" with his words/);
    const high = lacks(await atFilm({}), "film");
    assert.match(high, /no "stop".* write in it "stop": "at the measure"/);
  });

  test("at the measure names each part below it", async () => {
    const r = await atFilm({ stop: "at the measure", scores: scored(1, 8, 8, 8, 7) });
    const said = lacks(r, "film");
    assert.match(said, /stops "at the measure", but shapes has 7 of 8\. Next: go on/);
    assert.match(said, /then write critique\/rounds\/film\/2\.json/);
  });

  test("a better film beside it raises its measure, and a worse one does not lower it", async () => {
    const against = (score: number, beside: number) =>
      atFilm({
        stop: "at the measure",
        beside: "a clock film",
        scores: scored(1).map((s) => ({ ...s, score, beside })),
      });
    assert.match(lacks(await against(8, 9), "film"), /argument has 8 of 9/);
    assert.match(lacks(await against(6, 4), "film"), /argument has 6 of 8/);
    assert.equal(lacks(await against(8, 4), "film"), "");
  });

  const cause = { step: "script" as const, why: "nothing lives through the cuts" };
  test("no gain takes two rounds that raised no part, and the step of the cause", async () => {
    const one = await atFilm({ score: 5, stop: "no gain", cause });
    assert.match(lacks(one, "film"), /"no gain" too early: that takes two rounds in a row/);
    const up = await atFilm({ score: 5 }, { score: 6, stop: "no gain", cause });
    assert.match(lacks(up, "film"), /but the last two rounds raised argument, .* above the best/);
    const bare = await atFilm({ score: 5 }, { score: 5, stop: "no gain" });
    assert.match(lacks(bare, "film"), /"cause" has no step\. Next: .*"step":"script"/);
    const whole = await atFilm({ score: 5 }, { score: 5, stop: "no gain", cause });
    assert.equal(lacks(whole, "film"), "");
  });

  test("scores that only change places are no gain", async () => {
    const [a, b] = [
      [7, 8, 8, 8],
      [8, 7, 8, 8],
    ] as const;
    const r = await atFilm(
      { scores: scored(1, ...a) },
      { scores: scored(2, ...b) },
      { scores: scored(3, ...a) },
      { scores: scored(4, ...b) },
    );
    assert.match(lacks(r, "film"), /raised no part\. Next: write in it "stop": "no gain"/);
  });

  test("the animatic's cause lies in the idea or the storyboard", async () => {
    const r = await redone({ stop: "no gain", cause });
    const said = lacks(r, "script");
    assert.match(said, /names script, which does not come before the animatic/);
    assert.match(said, /one of research \(the idea\), concept \(the storyboard\), such as/);
    assert.match(said, /"step":"concept"/);
    assert.doesNotMatch(said, /styleframes|"step":"script"/);
    write(
      r,
      "animatic",
      round("animatic", 1, { stop: "no gain", cause: { ...cause, step: "concept" } }),
    );
    assert.equal(lacks(r, "script"), "");
  });

  test("asked carries the owner's words, after one whole round", async () => {
    const r = await redone({ score: 5, stop: "asked" });
    assert.match(lacks(r, "script"), /without his words\. Next: add them, such as/);
    const asked = { score: 5, stop: "asked" as const, cause: { why: "show me now" } };
    write(r, "animatic", round("animatic", 1, asked));
    assert.equal(lacks(r, "script"), "");
    assert.equal(lacks(await atFilm(asked), "film"), "");
    const early = await judged();
    write(early, "animatic", round("animatic", 0, asked));
    assert.match(lacks(early, "script"), /1\.json is missing.* the gate opens after one round/);
  });
});

/** A round that holds only the owner's words. */
const WISH = {
  by: "maker" as const,
  scores: [],
  weakest: [],
  redone: [],
  stop: "asked" as const,
  cause: { why: "a deeper blue" },
};

describe("once for each approval", () => {
  /** The animatic polished, submitted and approved through the real steps. */
  async function approved() {
    const r = await rig();
    await r.greyFilm();
    return r;
  }
  /** A step taken once more, as a submit of it journals. */
  const sentAgain = (r: Rig, step: string) => {
    const stage = r.film.definition.stages.find((s) => s.id === step);
    assert.ok(stage);
    r.journal.appendStage("demo", stage);
    keepPolish(r.journal, r.film, step);
  };

  test("one opened again wants a round newer than those it stood on", async () => {
    const r = await approved();
    assert.match(lacks(r, "script"), /animatic\/2\.json is missing.* never shown it again/);
    write(r, "animatic", round("animatic", 2));
    assert.match(lacks(r, "script"), /2\.json says .* in no other way/);
    drew(r.journal, "demo", "b1", "for the second approval");
    assert.equal(lacks(r, "script"), "");
  });

  test("the owner's own words are enough for the change he asks for after it", async () => {
    const r = await approved();
    const shown = example(lacks(r, "script"), '{"round"');
    assert.ok(PolishRound.safeParse(shown).success);
    r.write(roundPath("animatic", 2), JSON.stringify(shown));
    assert.match(lacks(r, "script"), /names "example-street" in "weakest".* no such scene/);
    r.write(roundPath("animatic", 2), JSON.stringify({ ...shown, weakest: [] }));
    assert.equal(lacks(r, "script"), "");
    r.write(roundPath("animatic", 2), JSON.stringify({ ...shown, weakest: [], cause: null }));
    assert.notEqual(lacks(r, "script"), "");
  });

  /** Round 2 of the animatic only his words, taken and approved. */
  async function wished() {
    const r = await approved();
    write(r, "animatic", round("animatic", 2, WISH));
    assert.equal(lacks(r, "script"), "");
    sentAgain(r, "script");
    r.answered("script");
    return r;
  }

  test("a round of his words, once approved, is asked for no scores at his next wish", async () => {
    const r = await wished();
    const said = lacks(r, "script");
    assert.match(said, /^critique\/rounds\/animatic\/3\.json is missing/);
    assert.doesNotMatch(said, /has no score|weak moments, and|redo ;|undefined/);
    const shown = example(said, '{"round"');
    assert.equal(shown.round, 3);
    write(r, "animatic", { ...PolishRound.parse(shown), weakest: [] });
    assert.equal(lacks(r, "script"), "");
  });

  test("a whole round after one of his words is taken too, and answers none of them", async () => {
    const r = await approved();
    const [moment] = round("animatic", 2).weakest;
    assert.ok(moment);
    write(r, "animatic", round("animatic", 2, { ...WISH, weakest: [moment] }));
    sentAgain(r, "script");
    r.answered("script");
    write(r, "animatic", round("animatic", 3, { redone: [] }));
    assert.equal(lacks(r, "script"), "");
  });

  test("a round of his words is asked for no scores after a step back either", async () => {
    const r = await wished();
    sentAgain(r, "concept");
    const said = lacks(r, "script");
    assert.match(said, /^critique\/rounds\/animatic\/3\.json is missing.* score from 1 to 10/);
    assert.doesNotMatch(said, /has no score|redo ;|undefined/);
    assert.equal(example(said, '{"round"').round, 3);
    write(r, "animatic", round("animatic", 3, { redone: [] }));
    assert.equal(lacks(r, "script"), "");
  });

  test("a round of his words is no score that the film's next rounds are measured by", async () => {
    const r = await approved();
    write(r, "film", round("film", 0), round("film", 1, { stop: "at the measure" }));
    keepPolish(r.journal, r.film, "film");
    r.answered("film");
    write(r, "film", round("film", 2, WISH));
    sentAgain(r, "film");
    r.answered("film");
    write(r, "film", round("film", 3, { score: 5 }), round("film", 4, { score: 5 }));
    drew(r.journal, "demo", "b1", "for the fourth round");
    const said = lacks(r, "film");
    assert.match(said, /film\/4\.json has no "stop"/);
    assert.doesNotMatch(said, /raised no part/);
  });

  test("the motion test looks at what the last scored animatic named weak, not at his wish", async () => {
    const r = await approved();
    const [moment] = round("animatic", 2).weakest;
    assert.ok(moment);
    const weakest = [{ ...moment, id: "darker-street" }];
    write(r, "animatic", round("animatic", 2, { ...WISH, weakest }));
    const said = lacks(r, "beat");
    assert.match(said, /Still weak in the last round of the animatic.*"enter-1"/);
    assert.doesNotMatch(said, /darker-street/);
  });

  test("the owner's changes ask for no round at the gate he answered, and at no other", async () => {
    const r = await rig();
    r.answered("script", "changes");
    assert.equal(lacks(r, "script"), "");
    const later = await approved();
    later.answered("film", "changes");
    assert.equal(lacks(later, "film"), "");
    assert.match(lacks(later, "script"), /animatic\/2\.json is missing/);
    assert.match(lacks(later, "beat"), /beat\/0\.json is missing/);
  });

  test("a new animatic after his changes at the film is polished at each place again", async () => {
    const r = await approved();
    write(r, "beat", round("beat", 0), round("beat", 1));
    keepPolish(r.journal, r.film, "beat");
    r.answered("beat");
    write(r, "film", round("film", 0), round("film", 1, { stop: "at the measure" }));
    r.answered("film", "changes");
    film(r, (f) => f.beats.push({ ...f.beats[1], id: "b3" } as never));
    assert.match(lacks(r, "script"), /animatic\/2\.json is missing/);
    sentAgain(r, "script");
    assert.match(lacks(r, "beat"), /beat\/2\.json is missing/);
    assert.match(lacks(r, "film"), /film\/2\.json is missing/);
    // He approved the motion test before, so his words are enough there; the film he never did.
    write(r, "beat", round("beat", 2, WISH));
    write(r, "film", round("film", 2, WISH));
    assert.equal(lacks(r, "beat"), "");
    assert.match(lacks(r, "film"), /film\/2\.json has no score for/);
  });

  /** All three places polished and approved. */
  async function finished() {
    const r = await approved();
    r.answered("styleframes");
    for (const place of ["beat", "film"] as const) {
      write(r, place, round(place, 0), round(place, 1, { stop: "at the measure" }));
      sentAgain(r, place);
      r.answered(place);
    }
    return r;
  }

  for (const [wish, steps] of [
    ["a deeper blue, through the motion test", ["beat", "film"]],
    ["another word, through the animatic", ["script", "beat", "film"]],
  ] as const) {
    test(`after the film is approved, his words are enough all the way: ${wish}`, async () => {
      const r = await finished();
      for (const step of steps) {
        const place = PolishPlace.options.find((p) => STEP[p] === step);
        assert.ok(place);
        const said = lacks(r, step);
        assert.match(said, new RegExp(`${place}/2\\.json is missing.*write only his words`));
        write(r, place, round(place, 2, WISH));
        assert.equal(lacks(r, step), "");
        sentAgain(r, step);
        r.answered(step);
      }
      // The next wish goes the same way.
      for (const step of steps) assert.match(lacks(r, step), /3\.json is missing.*only his words/);
    });
  }

  for (const [what, anew, free] of [
    ["a new storyboard", "concept", []],
    // The animatic wears no look.
    ["a new pick", "styleframes", ["animatic"]],
  ] as const) {
    test(`after ${what} his words are not enough until the place is approved again`, async () => {
      const r = await finished();
      sentAgain(r, anew);
      r.answered(anew);
      for (const place of PolishPlace.options) {
        const step = STEP[place];
        const passes = (free as readonly string[]).includes(place);
        assert.equal(/only his words/.test(lacks(r, step)), passes, place);
        write(r, place, round(place, 2, WISH));
        if (passes) {
          assert.equal(lacks(r, step), "");
          continue;
        }
        assert.match(lacks(r, step), /2\.json has no score for/);
        write(r, place, round(place, 2));
        drew(r.journal, "demo", "b1", `anew for ${place}`);
        sentAgain(r, step);
        r.answered(step);
        write(r, place, round(place, 3, WISH));
        assert.equal(lacks(r, step), "");
      }
    });
  }

  test("a step back asks for a round at each place after it, not before", async () => {
    const r = await approved();
    write(r, "film", round("film", 0), round("film", 1, { stop: "at the measure" }));
    sentAgain(r, "styleframes");
    assert.match(lacks(r, "film"), /film\/2\.json is missing/);
    assert.match(lacks(r, "beat"), /beat\/0\.json is missing/);
    assert.equal(lacks(await redone(), "script"), "");
  });
});

describe("a round edited after its submit", () => {
  test("asks for the step again while the gate waits, and reopens nothing after", async () => {
    const r = await rig();
    r.through("script");
    await r.made("film/animatic");
    assert.equal(await r.submit("script"), "");
    r.film.process.openGate("script");
    const last = round("animatic", 1, { stop: "at the measure" });
    write(r, "animatic", { ...last, by: "maker" });
    await assert.rejects(
      async () => r.film.process.decide("demo.animatic", "approve"),
      /critique\/rounds\/animatic\/1\.json changed/,
    );
    assert.equal(await r.asked("script"), "");
    await r.film.process.decide("demo.animatic", "approve");
    write(r, "animatic", last);
    r.through("styleframes");
    assert.doesNotMatch(await r.asked("styleframes"), /rounds/);
    assert.equal(r.film.process.next()?.step, "styleframes");
  });

  test("is noticed at the film when it is the critique's, with what it was", async () => {
    const r = await rig();
    const first = round("film", 0, { score: 4 });
    write(r, "film", first);
    keepPolish(r.journal, r.film, "critique");
    const easier = round("film", 0, { score: 4, scene: "b2" });
    write(r, "film", easier, round("film", 1, { stop: "at the measure" }));
    const said = lacks(r, "film");
    assert.match(said, /film\/0\.json changed since the critique was submitted with it/);
    r.write(roundPath("film", 0), JSON.stringify(example(said, '{"round"'), null, 2));
    assert.doesNotMatch(lacks(r, "film"), /changed since/);
  });
});

describe("what a round lets move", () => {
  const move = (r: Rig, id: string) => r.write(`beats/${id}/move.js`, "// another way\n");

  for (const step of ["beat", "film"] as const) {
    test(`at ${step}: a scene it names, and the gate lists it`, async () => {
      const r = await rig();
      await r.greyFilm();
      r.through(step);
      move(r, "b1");
      beat(r, "b1", (b) => (b.cues.land = { t: 0.24 }));
      r.change("film.json", (f) =>
        Object.assign((f.beats as Json[])[0] as Json, { transitionIn: { kind: "cut" } }),
      );
      const refused = await r.asked(step);
      assert.match(refused, /^moved since the animatic: .*beats\/b1\/move\.js changed/m);
      assert.match(
        refused,
        new RegExp(`name it in "weakest" of a round in critique/rounds/${step}/`),
      );
      await r.made(step === "beat" ? "beats" : "film/renders");
      assert.equal(await r.submit(step), "");
      const since = r.kept(step)?.lock?.since?.join("\n") ?? "";
      assert.match(since, /scene 1/);
      assert.doesNotMatch(since, /scene 2/);
    });

    for (const [what, said, change] of [
      [
        "its length",
        /scene 1 is 0\.4 s longer/,
        (r: Rig) => film(r, (f) => (f.beats[0].dur = 0.8)),
      ],
      ["a word", /hook/, (r: Rig) => film(r, (f) => (f.world.text.hook.en = "Goodbye"))],
      ["another scene", /beats\/b2\/move\.js changed/, (r: Rig) => move(r, "b2")],
    ] as const) {
      test(`at ${step}: not ${what}`, async () => {
        const r = await rig();
        await r.greyFilm();
        r.through(step);
        write(r, step, round(step, 0));
        move(r, "b1");
        change(r);
        const refused = await r.asked(step);
        assert.match(refused, /moved since the animatic/);
        assert.match(refused, said);
        assert.doesNotMatch(refused, /beats\/b1\/move\.js/);
      });
    }
  }

  test("not before the motion test", async () => {
    const r = await rig();
    await r.greyFilm();
    write(r, "beat", round("beat", 0));
    write(r, "film", round("film", 0));
    move(r, "b1");
    assert.match(await r.asked("styleframes"), /beats\/b1\/move\.js changed/);
  });

  test("not a file that a scene it does not name is served too", async () => {
    const r = await rig(undefined, (dir) => {
      const page = join(dir, "beats/b2/9x16.html");
      rmSync(page);
      assert.ok(!existsSync(page));
    });
    beat(r, "b2", (b) => (b.roots["9x16"] = "beats/b1/9x16.html"));
    await r.greyFilm();
    r.through("beat");
    write(r, "beat", round("beat", 0));
    r.write("beats/b1/9x16.html", "<html>moved</html>");
    assert.match(await r.asked("beat"), /beats\/b1\/9x16\.html changed/);
  });

  test("is told a round's own fault, when that is why its scene stays locked", async () => {
    const r = await rig();
    await r.greyFilm();
    r.through("beat");
    move(r, "b1");
    const whole = round("beat", 0);
    const [first, ...others] = whole.scores;
    r.write(
      roundPath("beat", 0),
      JSON.stringify({ ...whole, scores: [{ ...first, part: "arguments" }, ...others] }),
    );
    const said = await r.asked("beat");
    assert.match(said, /^critique\/rounds\/beat\/0\.json cannot be used: scores\[0\]\.part: /);
    assert.match(said, /beats\/b1\/move\.js changed/);
    write(r, "beat", whole);
    assert.doesNotMatch(await r.asked("beat"), /cannot be used|moved since/);
  });

  /** The motion test approved with its videos, and the film at its last step. */
  async function atFilm() {
    const r = await rig();
    await r.greyFilm();
    r.through("beat");
    await r.made("beats");
    assert.equal(await r.submit("beat"), "");
    await r.decide("beat");
    r.through("film");
    return r;
  }

  test("in the finished film, without the motion test asked again", async () => {
    const r = await atFilm();
    write(r, "film", round("film", 0));
    move(r, "b1");
    r.write("beats/b1/renders/b1-9x16.mp4", "the scene as it moves now");
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    await r.decide("film");
    assert.equal(r.film.process.next()?.step, "package");
  });

  test("but a hardest scene no round names still asks for it", async () => {
    const r = await atFilm();
    write(r, "film", round("film", 0, { scene: "b2" }));
    r.write("beats/b1/renders/b1-9x16.mp4", "another video");
    await r.made("film/renders");
    await assert.rejects(r.asked("film"), /changed since beat was approved/);
  });
});

test("a film stored in an older order is asked for no round", async () => {
  const r = await rig(earlierGraph() as unknown as Json);
  r.through("script");
  await r.made("film/animatic");
  assert.equal(await r.asked("script"), "");
  await r.decide("script");
  r.through("film");
  await r.made("film/renders");
  assert.equal(await r.asked("film"), "");
  assert.ok(!existsSync(join(r.dir, "critique/rounds")));
});
