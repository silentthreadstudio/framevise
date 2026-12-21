import { describe, expect, test } from "bun:test";
import { type AppIdentity, cdHashOf, differences } from "./check.ts";

/** What `codesign -dvvv` prints for an ad-hoc signed build, with a given CDHash. */
const codesign = (
  cdHash: string,
) => `Executable=/Applications/Framevise.app/Contents/MacOS/Framevise
Identifier=com.silentthreadstudio.framevise
CodeDirectory v=20400 size=441 flags=0x2(adhoc) hashes=3+7 location=embedded
CandidateCDHash sha256=${"9".repeat(40)}
CandidateCDHashFull sha256=${"9".repeat(64)}
CDHash=${cdHash}
Signature=adhoc
TeamIdentifier=not set
`;

const OLD = "1".repeat(40);
const NEW = "2".repeat(40);
const app = (cdHash: string): AppIdentity => ({
  bundleId: "com.silentthreadstudio.framevise",
  version: "0.0.0",
  cdHash: cdHashOf(codesign(cdHash)),
});

describe("cdHashOf", () => {
  test("reads the CDHash line, not the CandidateCDHash lines", () => {
    expect(cdHashOf(codesign(NEW))).toBe(NEW);
  });

  test("refuses output without a CDHash (an unsigned bundle)", () => {
    expect(() => cdHashOf("Executable=/x\ncode object is not signed at all\n")).toThrow(
      "no CDHash",
    );
  });
});

describe("differences", () => {
  test("finds none when the installed app is the build", () => {
    expect(differences(app(NEW), app(NEW))).toEqual([]);
  });

  test("catches a stale install of an older build at the same bundle id and version", () => {
    expect(differences(app(NEW), app(OLD))).toEqual(["cdHash"]);
  });

  test("names every field that differs", () => {
    const other = { bundleId: "com.example.other", version: "0.0.1", cdHash: OLD };
    expect(differences(app(NEW), other)).toEqual(["bundleId", "version", "cdHash"]);
  });
});
