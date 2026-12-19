import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { BeatRef, Path } from "../src/index.ts";

/** Zod and the emitted JSON Schema must give the same answer for every path. */
const jsonSchema = new Ajv2020({ strict: true }).compile(z.toJSONSchema(Path));
const accepts = (path: string) => {
  const zod = Path.safeParse(path).success;
  assert.equal(jsonSchema(path), zod, `JSON Schema and Zod disagree on ${JSON.stringify(path)}`);
  return zod;
};

describe("Path stays inside the film folder", () => {
  test("accepts relative POSIX paths", () => {
    for (const p of [
      "timeline/words.json",
      "beats/b1-open/",
      "beats/b1-open/16x9.html",
      "a..b/c.d",
    ]) {
      assert.equal(accepts(p), true, p);
    }
  });

  test("refuses an absolute path", () => {
    assert.equal(accepts("/etc/passwd"), false);
  });

  test("refuses a '..' segment anywhere", () => {
    for (const p of ["..", "../x", "beats/../../x", "beats/..", "x/\n/../y"])
      assert.equal(accepts(p), false, p);
  });

  test("refuses a backslash", () => {
    assert.equal(accepts("beats\\b1-open\\16x9.html"), false);
  });

  test("refuses a drive letter", () => {
    assert.equal(accepts("C:/Windows"), false);
  });

  test("refuses a URL scheme", () => {
    assert.equal(accepts("file:///etc/passwd"), false);
  });

  test("refuses an empty path", () => {
    assert.equal(accepts(""), false);
  });

  test("a beat's dir follows the same rule", () => {
    assert.equal(BeatRef.safeParse({ id: "b1", dur: 1, dir: "../../outside" }).success, false);
    assert.equal(BeatRef.safeParse({ id: "b1", dur: 1, dir: "beats/b1/" }).success, true);
  });
});
