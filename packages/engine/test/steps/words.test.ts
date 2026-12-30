/** What the user wrote, read without what a host puts around it. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ideaIn, withoutMarks } from "../../src/steps/words.ts";

describe("the idea of a film", () => {
  test("is without the marks around what was pasted, and the rest of it stays as it was", () => {
    const said =
      'a film of this\n<pasted_content id="1">\nA snail.\n\nIt waits.\n</pasted_content id="1">';
    assert.equal(ideaIn([said]), "a film of this\n\nA snail.\n\nIt waits.");
    assert.equal(ideaIn(["/framevise a film about a snail"]), "a film about a snail");
    assert.equal(
      ideaIn(['<pasted_content id="1">/framevise a film about a snail</pasted_content>']),
      "a film about a snail",
    );
  });

  test("written down earlier and cut in the middle of a mark, it ends before the mark", () => {
    assert.equal(withoutMarks('It waits.\n</pasted_content id="'), "It waits.");
    assert.equal(withoutMarks("less < more, and <b>loud</b>"), "less < more, and <b>loud</b>");
  });
});
