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

  test("does not pick who the film is for", () => says("`Who it is for: not said`"));
});
