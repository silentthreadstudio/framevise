import { describe, expect, test } from "bun:test";
import { deepLinksIn, gateIdFromUrl, gateUrl } from "../../src/main/native/deep-link.ts";
import { SRGB_SWITCH, srgbRelaunchArgs } from "../../src/main/native/srgb.ts";

describe("gateIdFromUrl", () => {
  test("reads the gate id from a gate link", () => {
    expect(gateIdFromUrl("framevise://gate/42")).toBe("42");
    expect(gateIdFromUrl("framevise://gate/b3-store_v2.1")).toBe("b3-store_v2.1");
  });

  test("ignores other schemes, hosts and malformed links", () => {
    for (const link of [
      "https://gate/42",
      "framevise://beat/42",
      "framevise://gate/",
      "framevise://gate",
      "framevise:gate/42",
      "not a url",
      "",
    ]) {
      expect(gateIdFromUrl(link)).toBeUndefined();
    }
  });

  test("rejects ids that are not one plain path segment", () => {
    for (const link of [
      "framevise://gate/42/extra",
      "framevise://gate/42?x=1",
      "framevise://gate/42#top",
      "framevise://gate/%2e%2e",
      "framevise://gate/.hidden",
      "framevise://gate/a%20b",
      `framevise://gate/${"a".repeat(129)}`,
    ]) {
      expect(gateIdFromUrl(link)).toBeUndefined();
    }
  });

  test("round-trips with gateUrl", () => {
    expect(gateIdFromUrl(gateUrl("7"))).toBe("7");
  });
});

describe("deepLinksIn", () => {
  test("picks the framevise links out of a command line", () => {
    const argv = ["/Applications/framevise", "--flag", "framevise://gate/9", "file.txt"];
    expect(deepLinksIn(argv)).toEqual(["framevise://gate/9"]);
    expect(deepLinksIn(["electron", "."])).toEqual([]);
  });
});

describe("srgbRelaunchArgs", () => {
  test("adds the sRGB switch when the command line lacks it", () => {
    expect(srgbRelaunchArgs([])).toEqual([SRGB_SWITCH]);
    expect(srgbRelaunchArgs(["."])).toEqual([".", SRGB_SWITCH]);
  });

  test("does not relaunch a process that already has the switch", () => {
    expect(srgbRelaunchArgs([".", SRGB_SWITCH])).toBeUndefined();
  });

  test("carries deep links received before the relaunch, once", () => {
    expect(srgbRelaunchArgs([], ["framevise://gate/42"])).toEqual([
      "framevise://gate/42",
      SRGB_SWITCH,
    ]);
    expect(srgbRelaunchArgs(["framevise://gate/42"], ["framevise://gate/42"])).toEqual([
      "framevise://gate/42",
      SRGB_SWITCH,
    ]);
  });
});
