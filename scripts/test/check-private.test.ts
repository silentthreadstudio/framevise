import { expect, test } from "bun:test";
import { findings } from "../check-private.ts";

const why = (path: string, text = "", bytes = 10) => findings(path, text, bytes);

test("refuses private notes, secrets, films, sounds and databases by their path", () => {
  for (const path of [
    ".docs/plan.md",
    "packages/cli/CLAUDE.md",
    "AGENTS.md",
    ".env",
    "site/.env.local",
    "a/signing.p12",
    "films/one.mp4",
    "voice.WAV",
    "home/journal.sqlite-wal",
  ]) {
    expect(why(path)).toHaveLength(1);
  }
});

test("lets the files through that only sound like them", () => {
  for (const path of ["site/.env.example", "docs/install.md", "src/claude.ts", "src/keys.ts"]) {
    expect(why(path)).toEqual([]);
  }
});

test("names the line of a key and never repeats the key", () => {
  // Put together here, so that this file holds nothing that looks like a key.
  const key = ["sk", "ant", "x".repeat(30)].join("-");
  const found = why("a.ts", `one\nconst k = "${key}";`);
  expect(found).toEqual(["a.ts:2: looks like an Anthropic key"]);
  expect(found.join()).not.toContain(key);
});

test("knows the made-up key and the made-up people of our tests", () => {
  expect(why("a.test.ts", `API_KEY: "sk_FAKEKEY0123456789abcdef"`)).toEqual([]);
  expect(why("a.md", "/Users/you/Framevise and /Users/one/film")).toEqual([]);
  expect(why("a.md", ["/Users", "anna/film"].join("/"))).toEqual(["a.md:1: names a home folder"]);
});

test("refuses a file above 1 MB", () => {
  expect(why("big.png", "", 1_000_001)).toHaveLength(1);
});
