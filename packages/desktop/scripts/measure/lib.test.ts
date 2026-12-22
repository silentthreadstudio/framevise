import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bootTimeMs,
  footprintOf,
  loudStarts,
  median,
  newPicturesPerSecond,
  percentile,
  pidsInside,
  sha256File,
  shareOver,
  sweep,
} from "./lib.ts";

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

describe("percentile", () => {
  test("takes the nearest rank, whatever the order", () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile([7], 95)).toBe(7);
  });

  test("refuses an empty list", () => {
    expect(() => percentile([], 95)).toThrow();
  });
});

describe("shareOver", () => {
  test("counts only the values above the limit", () => {
    expect(shareOver([16.7, 16.7, 33.4, 50], 16.7)).toBe(0.5);
  });

  test("refuses an empty list", () => {
    expect(() => shareOver([], 1)).toThrow();
  });
});

describe("newPicturesPerSecond", () => {
  test("does not count a picture presented again", () => {
    expect(newPicturesPerSecond([0, 0, 1, 2, 2, 1], 2000)).toBe(2);
    expect(newPicturesPerSecond([], 1000)).toBe(0);
  });
});

describe("sweep", () => {
  test("goes to the end and back once a period", () => {
    expect([0, 1000, 2000, 3000, 4000].map((ms) => sweep(ms, 4000))).toEqual([0, 0.5, 1, 0.5, 0]);
  });
});

describe("loudStarts", () => {
  // Ten samples a second would not hold a 50 ms block: 200 gives ten samples a block.
  const second = (value: number) => new Array<number>(200).fill(value);

  test("gives the half seconds from which the sound holds", () => {
    const samples = Int16Array.from([...second(0), ...second(-9000), ...second(0)]);
    expect(loudStarts(samples, 200)).toEqual([1, 1.5]);
  });

  test("gives nothing for silence", () => {
    expect(loudStarts(Int16Array.from(second(0)), 200)).toEqual([]);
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
