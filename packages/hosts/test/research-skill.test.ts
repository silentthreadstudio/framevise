import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

/** What the research skill must not leave the agent to guess, each rule in any line breaking. */
const SKILL = readFileSync("skills/fv-research/SKILL.md", "utf8").replace(/\s+/g, " ");

const says = (...rules: string[]) => {
  for (const rule of rules) assert.ok(SKILL.includes(rule), rule);
};

describe("the research skill", () => {
  test("uses an answer the owner wrote in a note, their approval's too", () =>
    says(
      "with an approval too",
      "use the answer and ask only what is still open",
      "neither the idea nor a note of theirs says who the film is for, ask that",
      "do not edit the research only to record an answer",
    ));

  test("says what to do when nothing can be measured, and invents nothing", () =>
    says("leave it empty", "Never make up a measurement"));

  test("asks before research only when the idea does not say what the film shows", () =>
    says(
      "Can you name the one thing the film shows?",
      "at most three questions",
      "your suggested answer first",
      "A clear idea gets no question",
      "in their words",
      "do not ask again",
    ));

  test("leaves no case of the questions unanswered", () =>
    says(
      "in their language",
      "**Ask once.**",
      "Whatever comes back, send no second round",
      "write `not said` under each question still open",
      "every question you asked",
      "has had its round",
      "answered `not said`",
      "their latest words win",
      "unless they already told you to choose",
      "Chosen by the agent, not said by the owner",
    ));

  test("offers stories where there is no subject yet, instead of asking for one", () =>
    says("do not ask what they want: offer three stories now (`fv-idea`)"));

  test("tells what it found with the ideas, what speaks against the idea too", () =>
    says("Research has no stop of its own", "which must never be left out"));

  test("leaves no other leave to ask again", () => {
    assert.ok(!SKILL.includes("marked the same way"));
    assert.ok(!SKILL.includes("ask only for the `not said` lines"));
    assert.ok(!SKILL.includes("returns that note once"));
  });

  test("reads the earlier notes once the research is asked again", () =>
    says("asked again", "`decisions/research.json`"));

  test("does not pick who the film is for", () => says("`Who it is for: not said`"));
});

describe("the loop rules", () => {
  const read = (path: string) => readFileSync(path, "utf8").replace(/\s+/g, " ");
  const loop = read("packages/hosts/templates/fv-loop.md.hbs");

  test("work from the folder above the film", () =>
    assert.ok(loop.includes("add `--film <folder>` to every command except `new`")));

  test("ask the owner about a vague idea before the research is delegated", () =>
    assert.ok(loop.includes("Before research")));

  test("name the numbers that need a source as the command reference does", () => {
    const rule = "number in `script.md` and `world.text`";
    assert.ok(loop.includes(rule), "loop");
    assert.ok(read("skills/fv-directing/references/commands.md").includes(rule), "reference");
  });
});
