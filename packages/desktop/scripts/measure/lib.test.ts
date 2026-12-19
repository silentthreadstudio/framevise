import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootTimeMs, footprintOf, median, pidsInside, sha256File } from "./lib.ts";

const APP = "/Applications/Framevise.app";

describe("pidsInside", () => {
  test("keeps the main process and its helpers, by full executable path", () => {
    const ps = [
      `  101 ${APP}/Contents/MacOS/Framevise`,
      `  102 ${APP}/Contents/Frameworks/Framevise Helper (GPU).app/Contents/MacOS/Framevise Helper (GPU)`,
      "  103 /usr/sbin/cfprefsd",
      "  104 /Applications/Framevise.app.old/Contents/MacOS/Framevise",
      "  105 /tmp/Framevise Check.app/Contents/MacOS/Electron",
    ].join("\n");
    expect(pidsInside(ps, APP)).toEqual([101, 102]);
  });

  test("ignores a trailing slash on the app path", () => {
    expect(pidsInside(` 7 ${APP}/Contents/MacOS/Framevise`, `${APP}/`)).toEqual([7]);
  });

  test("finds nothing when the app is not running", () => {
    expect(pidsInside("", APP)).toEqual([]);
  });
});

describe("footprintOf", () => {
  test("sums phys_footprint over every process", () => {
    const json = {
      processes: [
        { name: "Framevise", pid: 1, footprint: 33_000_000 },
        { name: "Framevise Helper (Renderer)", pid: 2, footprint: 19_000_000 },
      ],
      "total footprint": 40_000_000,
    };
    expect(footprintOf(json)).toEqual({
      processes: [
        { name: "Framevise", pid: 1, bytes: 33_000_000 },
        { name: "Framevise Helper (Renderer)", pid: 2, bytes: 19_000_000 },
      ],
      total: 52_000_000,
    });
  });

  test("refuses output without processes or with a non-numeric footprint", () => {
    expect(() => footprintOf({ errors: [] })).toThrow("no processes");
    expect(() => footprintOf({ processes: [{ pid: 1, footprint: "33 MB" }] })).toThrow("numeric");
  });
});

describe("bootTimeMs", () => {
  test("reads seconds and microseconds from kern.boottime", () => {
    expect(bootTimeMs("{ sec = 1766160000, usec = 250000 } Fri Dec 19 12:00:00 2025\n")).toBe(
      1_766_160_000_250,
    );
  });

  test("refuses anything else", () => {
    expect(() => bootTimeMs("unknown oid")).toThrow("kern.boottime");
  });
});

describe("median", () => {
  test("takes the middle value, or the mean of the two middle values", () => {
    expect(median([700, 650, 690])).toBe(690);
    expect(median([1, 4, 2, 3])).toBe(2.5);
  });

  test("refuses an empty list", () => {
    expect(() => median([])).toThrow();
  });
});

describe("sha256File", () => {
  test("matches the known digest of a small file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "measure-"));
    try {
      const file = join(dir, "abc.txt");
      writeFileSync(file, "abc");
      expect(await sha256File(file)).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
