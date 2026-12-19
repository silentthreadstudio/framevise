/** The characters the CLI refuses, at the edges of each range, and how a refusal shows them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasControl, quoted } from "../../src/control/index.ts";

const char = (code: number) => String.fromCodePoint(code);

test("refuses C0, DEL, C1, the bidi controls, U+200B and the line separators", () => {
  const refused = [0x00, 0x1f, 0x7f, 0x9f, 0x200b, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069];
  for (const code of refused) assert.equal(hasControl(`a${char(code)}b`), true, code.toString(16));
});

test("accepts the characters just outside each refused range", () => {
  const allowed = [0x20, 0x7e, 0xa0, 0x200a, 0x200c, 0x2027, 0x202f, 0x2065, 0x206a];
  for (const code of allowed) assert.equal(hasControl(`a${char(code)}b`), false, code.toString(16));
  assert.equal(hasControl("research/é 映画 🎬"), false);
});

test("quoted escapes every refused character JSON.stringify leaves as is", () => {
  assert.equal(quoted("a\u202eb\u009bc\nd"), '"a\\u202eb\\u009bc\\nd"');
  assert.equal(quoted("plain"), '"plain"');
});
