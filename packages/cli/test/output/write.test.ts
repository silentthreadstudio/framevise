/** What `write` prints: no raw control character, and JSON that reads back as what it was given. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasControl } from "../../src/control/index.ts";
import { write } from "../../src/output/index.ts";

const CODES = [0x1b, 0x7f, 0x9b, 0x061c, 0x200b, 0x200e, 0x200f, 0x2028, 0x2029, 0x202e, 0x2069];
const TEXT = `a\n${String.fromCodePoint(...CODES)}\\u202e 映画 🎬`;

test("escapes keys and values alike, indented or not", (t) => {
  for (const json of [false, true]) {
    let printed = "";
    const stdout = t.mock.method(process.stdout, "write", (chunk: string) => {
      printed += chunk;
      return true;
    });
    write({ [TEXT]: [TEXT] }, json);
    stdout.mock.restore();
    const lines = printed.trimEnd().split("\n");
    assert.equal(lines.length === 1, json);
    for (const code of CODES) {
      assert.equal(lines.join("").includes(String.fromCodePoint(code)), false, code.toString(16));
    }
    assert.deepEqual(JSON.parse(printed), { [TEXT]: [TEXT] });
  }
});

/** A Hebrew line as it is typed: with the marks that keep "4K" and the stop on their sides. */
const HEBREW = "\u200fלהאט את הנפילה ב\u200e4K\u200e\u061c.";

test("takes a right-to-left line as input, and prints its marks only as escapes", (t) => {
  assert.equal(hasControl(HEBREW), false);
  let printed = "";
  const stdout = t.mock.method(process.stdout, "write", (chunk: string) => {
    printed += chunk;
    return true;
  });
  write({ said: HEBREW }, true);
  stdout.mock.restore();
  assert.doesNotMatch(printed, /[\u061c\u200e\u200f]/);
  assert.match(printed, /\\u200fלהאט/);
  assert.deepEqual(JSON.parse(printed), { said: HEBREW });
});
