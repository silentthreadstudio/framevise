/** The A8 flag: a line that compares an element's visible text, and only such lines. */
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

  test("flags a comparison with a variable, another element's text, or a trimmed text", () => {
    const text = [
      "const a = els.find((t) => t.textContent === label);",
      "const same = a.textContent === b.textContent;",
      "if (name != el.innerText) return;",
      "const c = els.find((t) => t.textContent.trim() === WORDS[i]);",
      "const d = els.find((t) => t?.textContent?.toLowerCase() !== want);",
      "if (want === els[i].textContent) pick(els[i]);",
    ].join("\n");
    assert.deepEqual(lines(text), [1, 2, 3, 4, 5, 6]);
  });

  test("leaves alone setting text, reading it, and selecting by data-k or id", () => {
    const text = [
      "label.textContent = 'No.';",
      "label.textContent += '!';",
      "const words = el.textContent.split(' ');",
      "const tk = svg.querySelector('[data-k=\"ticket:ada\"]');",
      "if (el.id === 'ada') pick(el);",
    ].join("\n");
    assert.deepEqual(lines(text), []);
  });

  test("names the file and the line, and quotes the line", () => {
    const [w] = textSelectors("beats/b4-find/assets/anim.js", "\n\n  x.textContent === 'No.'");
    assert.equal(w?.file, "beats/b4-find/assets/anim.js");
    assert.equal(w?.line, 3);
    assert.match(
      w?.message ?? "",
      /beats\/b4-find\/assets\/anim\.js:3 .*\(x\.textContent === 'No\.'\)/,
    );
  });
});
