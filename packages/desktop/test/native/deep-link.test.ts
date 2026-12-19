import { describe, expect, test } from "bun:test";
import { deepLinksIn, gateIdFromUrl, gateUrl } from "../../src/main/native/deep-link.ts";
import { SRGB_RELAUNCHED, SRGB_SWITCH, srgbRelaunchArgs } from "../../src/main/native/srgb.ts";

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

  test("accepts the scheme in any case, as URL schemes are case-insensitive", () => {
    expect(gateIdFromUrl("FRAMEVISE://gate/42")).toBe("42");
  });

  test("rejects links that only name a gate after URL normalisation", () => {
    for (const link of [
      "framevise://user:pw@gate/42",
      "framevise://gate:80/42",
      "framevise://gate/a/../42",
      "framevise://gate/./42",
      "framevise://gate/42\u0000",
      "framevise://gate/42 ",
      " framevise://gate/42",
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

  test("matches the scheme in any case, as the parser does", () => {
    const links = deepLinksIn(["app", "FRAMEVISE://gate/42", "Framevise://gate/7"]);
    expect(links).toEqual(["FRAMEVISE://gate/42", "Framevise://gate/7"]);
    expect(links.map(gateIdFromUrl)).toEqual(["42", "7"]);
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

  test("relaunches at most once, even if the switch never reaches the new process", () => {
    expect(srgbRelaunchArgs(["."], [], { [SRGB_RELAUNCHED]: "1" })).toBeUndefined();
    expect(srgbRelaunchArgs(["."], [], {})).toEqual([".", SRGB_SWITCH]);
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
