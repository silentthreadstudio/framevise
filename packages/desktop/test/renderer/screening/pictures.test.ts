import { describe, expect, test } from "bun:test";
import type { RoomTimeline, RoomTimelineResponse } from "@framevise/spec";
import { NO_ANSWER } from "../../../src/renderer/shared/engine/index.ts";
import {
  cells,
  filling,
  followPictures,
  LOST,
  nearest,
  PAUSES_MS,
  type Pictures,
  placeOf,
  SHEET_LIMIT_MS,
  tiles,
} from "../../../src/renderer/shared/player/pictures.ts";
import { shownSize, showPicture } from "../../../src/renderer/shared/player/ScenePictures.tsx";

describe("the picture of a moment", () => {
  const times = [0, 0.5, 1, 1.5, 2, 2.5];

  test("is the nearest of the scene's own, never a neighbour's", () => {
    expect(nearest(times, 1, 2, 1.6)).toBe(3);
    // 1.95 is closer to the picture at 2, which the next scene starts on.
    expect(nearest(times, 1, 2, 1.95)).toBe(3);
    expect(nearest(times, 1, 2, 0)).toBe(2);
  });

  test("is none for a very short scene that no full picture falls in", () => {
    expect(nearest(times, 1.1, 1.4, 1.2)).toBeUndefined();
    expect(nearest([], 0, 10, 1)).toBeUndefined();
  });

  test("counts a picture rounded to the millisecond as its scene's first", () => {
    // Frame 104 of a 60 fps film is 1.7333… s; the engine says 1.733.
    expect(nearest([1.733], 104 / 60, 3, 2)).toBe(0);
    expect(nearest([1.733], 0, 104 / 60, 1)).toBeUndefined();
  });

  const shape = (w: number, h: number) => ({ w, h, times: [0, 1, 2, 3] });

  test("strips side by side, each the one nearest its own middle", () => {
    const found = tiles(shape(160, 200), { from: 0, dur: 4 }, { width: 96, height: 30 });
    expect(found.map((t) => [t.x, t.w, t.index])).toEqual([
      [0, 24, 0],
      [24, 24, 1],
      [48, 24, 2],
      [72, 24, 3],
    ]);
  });

  test.each([
    ["upright", 160, 284, 30 * (160 / 284)],
    ["square", 160, 160, 30],
    ["wide", 284, 160, 30 * (284 / 160)],
  ])("keeps the shape of an %s film, and fills the strip", (_, w, h, wide) => {
    const found = tiles(shape(w, h), { from: 0, dur: 4 }, { width: 100, height: 30 });
    expect(found[0]?.w).toBeCloseTo(wide);
    const last = found.at(-1) as { x: number; w: number };
    expect(last.x + last.w).toBeGreaterThanOrEqual(100);
    expect(last.x).toBeLessThan(100);
  });

  test("shows the middle of one in a scene narrower than it", () => {
    const [only, ...rest] = tiles(shape(284, 160), { from: 2, dur: 1 }, { width: 8, height: 30 });
    expect(rest).toEqual([]);
    expect(only?.index).toBe(2);
    expect((only?.x ?? 0) + (only?.w ?? 0) / 2).toBeCloseTo(4);
  });

  test.each([
    ["upright", 160, 284, 39],
    ["square", 160, 160, 22],
    ["wide", 284, 160, 12],
  ])("an %s film of one piece fills its strip, one picture in each place", (_, w, h, count) => {
    const sheet = { w, h, times: Array.from({ length: 60 }, (_, i) => i / 4) };
    const found = cells(sheet, 15, { width: 1000, height: 46 });
    expect(found).toHaveLength(count);
    for (const [i, { x, w }] of found.entries()) expect(x).toBeCloseTo(i * w);
    expect(found.length * (found[0]?.w ?? 0)).toBeCloseTo(1000);
    expect(new Set(found.map(({ index }) => index)).size).toBe(count);
  });

  test("a picture fills its place from its middle, and is not stretched", () => {
    expect(filling([160, 200, 160, 200], 1)).toEqual([160, 220, 160, 160]);
    expect(filling([0, 0, 160, 200], 0.4)).toEqual([40, 0, 80, 200]);
  });

  test("lies on the sheet row by row", () => {
    const sheet = { w: 160, h: 200, columns: 11 };
    expect(placeOf(sheet, 0)).toEqual([0, 0, 160, 200]);
    expect(placeOf(sheet, 12)).toEqual([160, 200, 160, 200]);
  });

  test("draws nothing in a strip with no size", () => {
    expect(tiles(shape(160, 200), { from: 0, dur: 4 }, { width: 0, height: 30 })).toEqual([]);
  });

  test("is shown as large as fits, whatever the film's shape", () => {
    expect(shownSize({ w: 160, h: 200 })).toEqual({ w: 120, h: 150 });
    expect(shownSize({ w: 284, h: 160 })).toEqual({ w: 176, h: 99 });
    expect(shownSize({ w: 160, h: 284 })).toEqual({ w: 85, h: 150 });
  });
});

describe("asking for the pictures", () => {
  const lanes: RoomTimeline = { seconds: 4, lanes: [] };
  const pictures = { url: "sheet", w: 160, h: 200, columns: 2, times: [0, 1] };
  const data = new Blob(["sheet"]);

  /** The asking, with its waits run by hand: no test waits for a clock. */
  function follow(
    first: RoomTimeline,
    answers: (RoomTimelineResponse | Error)[],
    load: (url: string, signal: AbortSignal) => Promise<Blob> = () => Promise.resolve(data),
  ) {
    const given: Pictures[] = [];
    const waits: { run: () => void; ms: number }[] = [];
    let asked = 0;
    const stop = followPictures({
      client: {
        timeline: () => {
          asked++;
          const next = answers.shift() ?? "making";
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        },
      },
      film: "kite",
      path: "film/renders/kite-4x5.mp4",
      timeline: first,
      give: (found) => given.push(found),
      load,
      later: (run, ms) => {
        const wait = { run, ms };
        waits.push(wait);
        return () => {
          const at = waits.indexOf(wait);
          if (at >= 0) waits.splice(at, 1);
        };
      },
    });
    const settled = () => new Promise((resolve) => setImmediate(resolve));
    const pass = async () => {
      waits.shift()?.run();
      await settled();
    };
    return { given, waits, stop, pass, settled, asked: () => asked };
  }

  test("asks again after the lanes until the pictures come, then stops", async () => {
    const run = follow(lanes, [lanes, "making", { ...lanes, pictures }]);
    await run.pass();
    await run.pass();
    expect(run.given).toEqual([]);
    await run.pass();
    expect(run.given).toEqual([{ sheet: { ...pictures, data } }]);
    expect(run.waits).toEqual([]);
    expect(run.asked()).toBe(3);
  });

  test("asks nothing when the pictures came with the lanes", async () => {
    const run = follow({ ...lanes, pictures }, []);
    await run.settled();
    expect(run.asked()).toBe(0);
    expect(run.given).toHaveLength(1);
  });

  test("says the engine's sentence when there are none", async () => {
    const run = follow({ ...lanes, why: "this file has no picture" }, []);
    expect(run.given).toEqual([{ why: "This file has no picture." }]);
    expect(run.waits).toEqual([]);
  });

  test("asks for a failed sheet again, at growing pauses, and then says it did not load", async () => {
    let loads = 0;
    const run = follow({ ...lanes, pictures }, [], () => {
      loads++;
      return Promise.reject(new Error("404"));
    });
    await run.settled();
    for (const pause of PAUSES_MS) {
      expect(run.given).toEqual([]);
      expect(run.waits.map((w) => w.ms)).toEqual([pause]);
      await run.pass();
    }
    expect(run.given).toEqual([{ why: LOST }]);
    expect(run.waits).toEqual([]);
    expect(loads).toBe(PAUSES_MS.length + 1);
  });

  test("gives up a sheet that never answers at its time limit, and asks again", async () => {
    const signals: AbortSignal[] = [];
    const run = follow({ ...lanes, pictures }, [], (_, signal) => {
      signals.push(signal);
      return signals.length === 1 ? new Promise<Blob>(() => {}) : Promise.resolve(data);
    });
    expect(run.waits.map((w) => w.ms)).toEqual([SHEET_LIMIT_MS]);
    await run.pass();
    expect(signals[0]?.aborted).toBe(true);
    await run.pass();
    expect(run.given).toEqual([{ sheet: { ...pictures, data } }]);
    expect(run.waits).toEqual([]);
  });

  test("lets go of a sheet on its way once stopped", () => {
    let signal: AbortSignal | undefined;
    const run = follow({ ...lanes, pictures }, [], (_, given) => {
      signal = given;
      return new Promise<Blob>(() => {});
    });
    run.stop();
    expect(signal?.aborted).toBe(true);
    expect(run.waits).toEqual([]);
  });

  test("asks a silent engine at growing pauses", async () => {
    const run = follow(lanes, Array(5).fill(new Error(NO_ANSWER)));
    await run.pass();
    const paused: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      paused.push(run.waits[0]?.ms);
      await run.pass();
    }
    expect(paused).toEqual([...PAUSES_MS, PAUSES_MS.at(-1)]);
  });

  test("tries again after an engine that did not answer, and not after a refusal", async () => {
    const silent = follow(lanes, [new Error(NO_ANSWER), { ...lanes, pictures }]);
    await silent.pass();
    expect(silent.waits).toHaveLength(1);
    await silent.pass();
    await silent.settled();
    expect(silent.given.at(-1)).toEqual({ sheet: { ...pictures, data } });

    const refused = follow(lanes, [new Error("no such video in the film")]);
    await refused.pass();
    expect(refused.given).toEqual([{ why: "No such video in the film." }]);
    expect(refused.waits).toEqual([]);
  });

  test("gives nothing and waits for nothing once stopped", async () => {
    const run = follow(lanes, [{ ...lanes, pictures }]);
    run.stop();
    expect(run.waits).toEqual([]);
    const late = follow({ ...lanes, pictures }, []);
    late.stop();
    await late.settled();
    expect(late.given).toEqual([]);
  });
});

describe("the picture under the pointer", () => {
  test("that cannot be cut says so, and is tried again at the next visit", async () => {
    const kept = [globalThis.createImageBitmap, globalThis.devicePixelRatio] as const;
    let cuts = 0;
    globalThis.createImageBitmap = () => {
      cuts++;
      return Promise.reject(new Error("no memory"));
    };
    globalThis.devicePixelRatio = 1;
    try {
      const canvas = { hidden: true, dataset: {}, style: {}, width: 0, height: 0 };
      const sheet = { url: "sheet", w: 160, h: 200, columns: 2, times: [0], data: new Blob() };
      let said = 0;
      const visit = async () => {
        showPicture(canvas as unknown as HTMLCanvasElement, sheet, 0, () => said++);
        await new Promise((resolve) => setImmediate(resolve));
      };
      await visit();
      expect([canvas.hidden, said]).toEqual([true, 1]);
      await visit();
      expect([cuts, canvas.hidden, said]).toEqual([2, true, 2]);
    } finally {
      [globalThis.createImageBitmap, globalThis.devicePixelRatio] = kept;
    }
  });
});
