import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { BeatRef, FilePath, Path } from "../src/index.ts";

/** Zod and the emitted JSON Schema must give the same answer for every path. */
const jsonSchema = new Ajv2020({ strict: true }).compile(z.toJSONSchema(Path));
const accepts = (path: string) => {
  const zod = Path.safeParse(path).success;
  assert.equal(jsonSchema(path), zod, `JSON Schema and Zod disagree on ${JSON.stringify(path)}`);
  return zod;
};

describe("Path stays inside its root folder", () => {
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

  test("refuses '.' as the whole path", () => {
    assert.equal(accepts("."), false);
  });

  test("refuses a '.' segment anywhere", () => {
    for (const p of ["./a", "a/./b", "a/.", "./"]) assert.equal(accepts(p), false, p);
  });

  test("refuses an empty segment", () => {
    for (const p of ["a//b", "a//", ".claude//agents/x.md"]) assert.equal(accepts(p), false, p);
  });

  test("refuses a whitespace-only segment", () => {
    for (const p of [" ", "a/ /b", "a/ ", "  /x"]) assert.equal(accepts(p), false, p);
  });

  test("refuses a segment that is only U+FEFF", () => {
    for (const p of ["\ufeff", "a/\ufeff/b", "a/\ufeff\ufeff"]) {
      assert.equal(accepts(p), false, JSON.stringify(p));
    }
    assert.equal(accepts("\ufeffa/b"), true);
  });

  test("the emitted pattern names U+FEFF, which Python's \\s leaves out", () => {
    const { allOf } = z.toJSONSchema(Path) as { allOf: { pattern: string }[] };
    const whitespace = allOf.find((p) => p.pattern.includes("+(?:\\/|$)"));
    assert.match(whitespace?.pattern ?? "", /\\uFEFF/);
  });

  test("refuses a NUL or other control character", () => {
    for (const p of ["a\u0000b", "\n", "a/b\r", "a\u001fb", "a\u007fb"]) {
      assert.equal(accepts(p), false, JSON.stringify(p));
    }
  });

  test("keeps names that only look like the refused forms", () => {
    for (const p of [
      ".claude/agents/fv-director.md",
      "a/.hidden",
      "a b/c d.md",
      " lead/x",
      "a/b/",
    ]) {
      assert.equal(accepts(p), true, p);
    }
  });

  test("names its root folder, not the film, when it refuses", () => {
    const issue = Path.safeParse("/etc/passwd").error?.issues[0];
    assert.equal(issue?.message, "must be relative to its root folder, not absolute");
  });

  test("a beat's dir follows the same rule", () => {
    assert.equal(BeatRef.safeParse({ id: "b1", dur: 1, dir: "../../outside" }).success, false);
    assert.equal(BeatRef.safeParse({ id: "b1", dur: 1, dir: "beats/b1/" }).success, true);
  });
});

describe("FilePath names a file", () => {
  const fileSchema = new Ajv2020({ strict: true }).compile(z.toJSONSchema(FilePath));
  const acceptsFile = (path: string) => {
    const zod = FilePath.safeParse(path).success;
    assert.equal(fileSchema(path), zod, `JSON Schema and Zod disagree on ${JSON.stringify(path)}`);
    return zod;
  };

  test("refuses a trailing '/', which names a folder", () => {
    for (const p of ["a/", ".claude/agents/"]) assert.equal(acceptsFile(p), false, p);
  });

  test("accepts a file path and keeps every Path rule", () => {
    assert.equal(acceptsFile(".claude/agents/fv-director.md"), true);
    for (const p of ["/x", "../x", "./x", "a//b", "a\\b"]) assert.equal(acceptsFile(p), false, p);
  });
});
