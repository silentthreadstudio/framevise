import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bench, made, media, missingInputs } from "./bench.ts";
import {
  bootTimeMs,
  dragValues,
  footprintOf,
  judge,
  keyValues,
  loudStarts,
  median,
  newPicturesPerSecond,
  percentile,
  pidsInside,
  playValues,
  seekValues,
  sha256File,
  shareOver,
  sweep,
  variantOf,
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

describe("a budget on failed or missing data", () => {
  const times = (n: number) => Array.from({ length: n }, () => 10);

  test("gives no seek timing when any click brought no picture", () => {
    expect(seekValues(times(7), 20)).toEqual({
      "seek: median, ms": null,
      "seek: p95, ms": null,
      "seek: no picture in 8 s": 13,
    });
    expect(seekValues(times(20), 20)["seek: median, ms"]).toBe(10);
    expect(seekValues([], 20)["seek: median, ms"]).toBeNull();
  });

  test("gives no Space timing for the side that did not always answer", () => {
    const values = keyValues(times(10), times(1), 10);
    expect(values["space to picture: median, ms"]).toBe(10);
    expect(values["space to sound: median, ms"]).toBeNull();
    expect(values["space: presses unanswered"]).toBe(9);
  });

  test("reads no frames or tasks off a drag that brought no picture", () => {
    const values = dragValues({ times: [], gaps: [8, 8], tasks: [] }, 10_000);
    expect(values["drag: new pictures/s"]).toBe(0);
    expect(values["drag: frames over 16.7 ms, %"]).toBeNull();
    expect(values["drag: tasks over 50 ms"]).toBeNull();
  });

  test("counts no redraws when play never started", () => {
    const stuck = playValues({ times: [1.5], ticks: 600, commits: 0 }, 5000);
    expect(stuck["commits in 5 s of play"]).toBeNull();
    const moved = playValues({ times: [0, 1], ticks: 600, commits: 0 }, 5000);
    expect(moved["commits in 5 s of play"]).toBe(0);
  });

  test("never passes with a value or a run missing", () => {
    expect(judge([0, null, 0], 3, [0, true])).toEqual({ mid: null, verdict: "≤ 0: not measured" });
    expect(judge([30], 3, [20, false]).verdict).toBe("≥ 20: not measured");
    expect(judge([], 3, [20, false]).verdict).toBe("≥ 20: not measured");
    expect(judge([30, 10, 25], 3, [20, false])).toEqual({ mid: 25, verdict: "≥ 20: pass" });
    expect(judge([61], 1, [60, true]).verdict).toBe("≤ 60: over");
  });
});

describe("variantOf", () => {
  test("gives the prototype's targets the file their name says", () => {
    const targets = ["proto-tall", "proto-half", "proto-long", "tall", "tall-half", "three"];
    expect(targets.map(variantOf)).toEqual(["tall", "half", "long", "tall", "half", "three"]);
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

describe.skipIf(!hasFfmpeg)("the measured media", () => {
  const work = mkdtempSync(join(tmpdir(), "measure-media-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const film = (name: string, seconds: number) => {
    const path = join(work, name);
    const picture = `testsrc2=size=64x64:rate=30:duration=${seconds}`;
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", picture, path]);
    return path;
  };
  const seconds = (path: string | undefined) => {
    const args = ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"];
    return Number(execFileSync("ffprobe", [...args, String(path)], { encoding: "utf8" }));
  };

  test("plays the tall film itself for the prototype's tall target", () => {
    expect(seconds(media({ work, tall: film("a.mp4", 1) }, "proto-tall")[0])).toBe(1);
  });

  test("makes another file for another source under the same work folder", () => {
    const [first] = media({ work, tall: film("b.mp4", 1) }, "tall-half");
    const [second] = media({ work, tall: film("b.mp4", 2) }, "tall-half");
    expect(second).not.toBe(first);
    expect(seconds(second)).toBe(2);
  });

  test("refuses a missing input by name, whatever was made before", () => {
    media({ work, tall: film("c.mp4", 1) }, "tall");
    const gone = join(work, "gone.mp4");
    expect(() => media({ work, tall: gone }, "tall")).toThrow(`--tall: no file at ${gone}`);
  });

  test("leaves nothing under a file's name when making it is stopped", () => {
    const out = join(work, "half-made.mp4");
    const stopped = () =>
      made(out, (part) => {
        writeFileSync(part, "half");
        throw new Error("stopped");
      });
    expect(stopped).toThrow("stopped");
    expect(existsSync(out)).toBe(false);
  });
});

describe("before a run starts", () => {
  test("names every input the targets need that is not there", () => {
    const options = { work: "unused", runs: 3, tall: "/no/such.mp4" };
    expect(missingInputs(options, ["tall", "three", "proto"])).toEqual([
      "--tall: nothing at /no/such.mp4",
      "--formats (16x9) was not given",
      "--formats (9x16) was not given",
      "--formats (1x1) was not given",
      "--prototype was not given",
    ]);
    expect(missingInputs(options, ["empty"])).toEqual([]);
  });

  test("refuses a number of runs that is not one or more", async () => {
    for (const runs of [0, 1.5, Number.NaN]) {
      await expect(bench({ work: "unused", runs, only: ["empty"] })).rejects.toThrow("--runs");
    }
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
