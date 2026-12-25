import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConceptOption, DEFAULT_STAGES, Measurement, TextLine } from "@framevise/spec";
import { MIN_TEXT_CAP_PX } from "../../src/checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../src/checks/renders.ts";
import { BRIEF_MAX_LINES, BRIEFS, briefFor } from "../../src/film/briefs/index.ts";
import { stageGraph } from "../../src/film/stages.ts";

/** A line that wraps more than once would make the brief longer than a screen. */
const LINE_MAX = 120;

describe("stage briefs", () => {
  test("each default stage has one, short enough for a screen", () => {
    assert.deepEqual(Object.keys(BRIEFS).sort(), [...DEFAULT_STAGES].sort());
    for (const [stage, lines] of Object.entries(BRIEFS)) {
      assert.ok(lines.length <= BRIEF_MAX_LINES, `${stage}: ${lines.length} lines`);
      for (const line of lines) {
        assert.ok(TextLine.safeParse(line).success, `${stage}: ${line}`);
        assert.ok(line.length <= LINE_MAX, `${stage}: ${line.length} characters: ${line}`);
      }
    }
  });

  test("every default stage has rules of its own", () => {
    const empty = DEFAULT_STAGES.filter((stage) => briefFor(stage).length === 0);
    assert.deepEqual(empty, []);
    assert.deepEqual(briefFor("material"), []);
    assert.deepEqual(briefFor("constructor"), []);
  });

  test("script gives the fact's shape and the limits, and leaves the how to its skill", () => {
    const script = briefFor("script").join("\n");
    assert.match(script, /^Load fv-beat-plan first/);
    assert.match(script, /facts\.json is a list of \{claim, where, source/);
    assert.match(script, new RegExp(`under ${MIN_TEXT_CAP_PX} px`));
    assert.match(script, new RegExp(`over ${MAX_NEAR_STILL_SECONDS} s needs intendedStill`));
    assert.match(script, new RegExp(`at most ${MAX_STILL_SHARE * 100} %`));
  });

  for (const stage of ["beat", "build"]) {
    test(`${stage} opens the named techniques and reads its limits from the checks`, () => {
      const brief = briefFor(stage).join("\n");
      assert.match(brief, /open the entries .*techniques name in film\.json/);
      assert.match(brief, new RegExp(`under ${MIN_TEXT_CAP_PX} px`));
      assert.match(brief, new RegExp(`over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill`));
      assert.match(brief, new RegExp(`at most ${MAX_STILL_SHARE * 100} %`));
    });
  }

  for (const stage of ["assemble", "film"]) {
    test(`${stage} says only framevise's own videos are taken`, () => {
      const brief = briefFor(stage).join("\n");
      assert.match(brief, /framevise assemble/);
      assert.match(brief, /never edit, re-encode or copy a video into film\/renders/);
    });
  }

  test("critique has a stranger look and score, and a maker who judges says so", () => {
    const critique = briefFor("critique").join("\n");
    assert.match(critique, /new fv-viewer says what it saw, then fills in the scorecard/);
    assert.match(critique, /you judge your own film\. Tell the user/);
  });

  test("each step that is polished names its own folder of rounds, and the skill that has the loop", () => {
    for (const [stage, folder] of [
      ["script", "animatic"],
      ["beat", "beat"],
      ["critique", "film"],
      ["film", "film"],
    ] as const) {
      const brief = briefFor(stage).join("\n");
      assert.ok(brief.includes(`critique/rounds/${folder}/`), stage);
      assert.match(brief, /\(fv-eye\)/, stage);
    }
  });

  test("a step that can fail says the submit that opens the one before it", () => {
    assert.match(
      briefFor("script").join("\n"),
      /concepts\.md and the new story in concept\.json, then framevise submit concept with no --option/,
    );
    assert.match(
      briefFor("styleframes").join("\n"),
      /change its scene, then framevise submit script/,
    );
    assert.match(
      briefFor("beat").join("\n"),
      /change looks\/ and the plan, then framevise submit styleframes, no --option/,
    );
  });

  test("film locks the story and says how a note is handed back", () => {
    const brief = briefFor("film").join("\n");
    assert.match(brief, /Locked until the user's note asks: scenes, their order and length, words/);
    assert.match(brief, /Movement is locked too, except in a scene that a round names/);
    assert.match(brief, /framevise note ready <id> --fix <file> --say/);
  });

  test("research gives the date's format", () => {
    assert.match(briefFor("research").join("\n"), /date is YYYY-MM-DD/);
  });

  test("script says to write another file's path out", () => {
    assert.match(briefFor("script").join("\n"), /another file.*never build it by script/);
  });

  test("look asks how things are drawn and allows the fonts folder", () => {
    const look = briefFor("look").join("\n");
    assert.match(look, /never look like/);
    assert.match(look, /into the scene's look\/fonts\//);
    assert.match(look, /web family.*framevise fetches it and keeps it/);
  });

  test("look keeps the picked look but for a wish the user gave with it", () => {
    assert.match(briefFor("look").join("\n"), /Change only what they wished with the pick/);
  });

  test("look covers everything the film shows, places too", () => {
    assert.match(briefFor("look").join("\n"), /each main thing.*how we know a place/);
  });

  test("styleframes fixes what fails instead of reporting it", () => {
    assert.match(briefFor("styleframes").join("\n"), /fix what fails, don't just report it/);
  });

  test("concept has the story told in the chat before any file, then drawn as the storyboard", () => {
    const concept = briefFor("concept").join("\n");
    assert.match(concept, /before any file: three tiny stories/);
    assert.match(concept, /beat by beat until the user says yes .*concepts\.md/);
    assert.match(concept, /storyboard, sketches\/<id>\/<format>\.html: 4 to 8 s/);
    assert.match(concept, /framevise render sketches\/<id> and look at the strip before submit/);
  });

  test("styleframes shows looks of one moment, each offered, and never picks for the owner", () => {
    const styleframes = briefFor("styleframes").join("\n");
    assert.match(styleframes, /one moment of the film in 2 or 3 looks.*Never pick for them/);
    assert.match(styleframes, /looks\/<look>\/, a whole copy of that scene's folder/);
    assert.match(styleframes, /Offer every look: .*--option <look>=/);
  });

  // The look step runs no job, so its brief may not order a timing that only a render gives.
  test("the time to draw is told where something is drawn, and look renders nothing", () => {
    const look = briefFor("look").join("\n");
    assert.deepEqual(stageGraph().stages.find((s) => s.id === "look")?.allowedJobs, []);
    assert.match(look, /Render nothing: this step runs no job/);
    assert.doesNotMatch(look, /minutes|\btimed?\b/i);
    for (const stage of ["styleframes", "beat"]) {
      assert.match(briefFor(stage).join("\n"), /20 minutes/, stage);
    }
  });

  test("look writes down the pick, and says what to do in a film with none", () => {
    const look = briefFor("look").join("\n");
    assert.match(look, /the pick in decisions\/styleframes\.json/);
    // Last, or a session reads it as true of its own film.
    assert.match(look, /\nOnly if inputs does not list looks\/ \(an older film\): [^\n]*$/);
    assert.match(
      briefFor("styleframes").join("\n"),
      /\nOnly if expects does not list looks\/ \(an older film\): [^\n]*$/,
    );
    assert.match(briefFor("beat").join("\n"), /No looks\/ in inputs: an older film.*submit look/);
  });

  test("concept says what counts as material", () => {
    assert.match(briefFor("concept").join("\n"), /will show; \[\] when there are none/);
  });

  test("concept names the critic each option needs", () => {
    const concept = briefFor("concept").join("\n");
    assert.match(concept, /critic: \{by: critic\|author, failed: \[\{question, why\}\] or \[\]\}/);
  });

  test("names every field its stage's check needs", () => {
    for (const field of Object.keys(ConceptOption.shape)) {
      assert.match(briefFor("concept").join("\n"), new RegExp(field), field);
    }
    for (const field of Object.keys(Measurement.shape)) {
      assert.match(briefFor("research").join("\n"), new RegExp(field), field);
    }
  });
});
