/** The A8 flag: a line that finds elements by their visible text, and only such lines. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { textSelectors } from "../../src/film/index.ts";

const lines = (text: string) => textSelectors("anim.js", text).map((w) => w.line);

describe("textSelectors", () => {
  test("flags a comparison of textContent or innerText with a literal, either way round", () => {
    const text = [
      "const a = els.filter((t) => t.textContent === 'No.');",
      'const b = els.find((t) => "Ada" == t.innerText);',
      "const c = els.find((t) => t.textContent !== `Zoe`);",
    ].join("\n");
    assert.deepEqual(lines(text), [1, 2, 3]);
  });

  test("leaves alone setting text, and selecting by data-k or id", () => {
    const text = [
      "label.textContent = 'No.';",
      "const tk = svg.querySelector('[data-k=\"ticket:ada\"]');",
      "const same = a.textContent === b.textContent;",
    ].join("\n");
    assert.deepEqual(lines(text), []);
  });

  test("names the file, the line and the words in the warning", () => {
    const [w] = textSelectors("beats/b4-find/assets/anim.js", "\n\nx.textContent === 'No.'");
    assert.equal(w?.file, "beats/b4-find/assets/anim.js");
    assert.equal(w?.line, 3);
    assert.match(w?.message ?? "", /beats\/b4-find\/assets\/anim\.js:3 .*"No\."/);
  });
});
