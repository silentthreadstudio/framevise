/** The window's title bar and the one start: what main does for the bar and the not-running screen. */
import { describe, expect, test } from "bun:test";
import { engineFor, engineStarter, startHandler } from "../../src/main/room/start.ts";
import { menuStateHandler } from "../../src/main/window/menu.ts";
import { buttonPosition, zoomStep } from "../../src/main/window/title-bar.ts";

const checkout = { appPath: "/repo/packages/desktop", resources: "/res" };
const has =
  (...files: string[]) =>
  (path: string) =>
    files.includes(path);
const MAIN = "/repo/packages/engine/src/main.ts";

describe("the window buttons", () => {
  test("stay at the middle of the bar at every zoom", () => {
    expect(buttonPosition(1)).toEqual({ x: 14, y: 17 });
    expect(buttonPosition(2)).toEqual({ x: 14, y: 41 });
    expect(buttonPosition(0.5)).toEqual({ x: 14, y: 5 });
  });

  test("zoom goes by steps, stops at its ends and resets", () => {
    expect(zoomStep(1, 1)).toBe(1.1);
    // Chromium's own factors carry rounding.
    expect(zoomStep(1.1000000000000003, -1)).toBe(1);
    expect(zoomStep(2, 1)).toBe(2);
    expect(zoomStep(0.5, -1)).toBe(0.5);
    expect(zoomStep(1.75, 0)).toBe(1);
  });
});

describe("the engine the button starts", () => {
  test("is the one FRAMEVISE_ENGINE names, by an absolute path only", () => {
    const env = { FRAMEVISE_ENGINE: "/opt/fv" };
    expect(engineFor({ ...checkout, env }, has())).toEqual(["/opt/fv", "serve"]);
    expect(
      engineFor({ ...checkout, env: { FRAMEVISE_ENGINE: "./fv" } }, has(MAIN)),
    ).toBeUndefined();
  });

  test("is else the one built into the app", () => {
    expect(engineFor({ ...checkout, env: {} }, has("/res/framevise-engine"))).toEqual([
      "/res/framevise-engine",
      "serve",
    ]);
  });

  test("is else the checkout's, run on Bun with the flags that shut the folder", () => {
    const env = { PATH: "relative:/usr/bin" };
    const found = engineFor({ ...checkout, env }, has(MAIN, "relative/bun", "/usr/bin/bun"));
    expect(found).toEqual([
      "/usr/bin/bun",
      "--no-env-file",
      "--config=/dev/null",
      "--tsconfig-override=/dev/null",
      MAIN,
      "serve",
    ]);
  });

  test("is none without an engine or without Bun", () => {
    expect(engineFor({ ...checkout, env: {} }, has())).toBeUndefined();
    expect(engineFor({ ...checkout, env: { PATH: "/usr/bin" } }, has(MAIN))).toBeUndefined();
  });
});

describe("starting", () => {
  const env = () => ({ FRAMEVISE_HOME: "/h", FRAMEVISE_ENGINE: "/opt/fv", PATH: "/usr/bin" });

  test("goes through the command's connect, once however often it is asked", async () => {
    const asked: unknown[] = [];
    let answer: () => void = () => {};
    const connected = (options: unknown) => {
      asked.push(options);
      return new Promise<never>((resolve) => {
        answer = resolve as () => void;
      });
    };
    const start = engineStarter({ ...checkout, env: env() }, connected);
    const both = Promise.all([start(), start()]);
    answer();
    expect(await both).toEqual([true, true]);
    expect(asked).toEqual([{ home: "/h", engine: ["/opt/fv", "serve"], startTimeoutMs: 15_000 }]);
  });

  test("starts nothing when there is nothing to run, and says when it failed", async () => {
    const asked: unknown[] = [];
    const start = engineStarter(
      { appPath: "/nowhere/app", resources: undefined, env: { FRAMEVISE_HOME: "/h" } },
      async (options) => {
        asked.push(options);
        throw new Error("the engine did not answer");
      },
    );
    expect(await start()).toBe(false);
    expect(asked).toEqual([{ home: "/h", autostart: false, startTimeoutMs: 15_000 }]);
    expect(await start()).toBe(false);
    expect(asked).toHaveLength(2);
  });

  test("answers the window's main frame and no other", async () => {
    let started = 0;
    const mainFrame = {} as never;
    const handle = startHandler({ mainFrame }, async () => {
      started++;
      return true;
    });
    expect(await handle({ senderFrame: {} as never })).toBe(false);
    expect(await handle({ senderFrame: null })).toBe(false);
    expect(started).toBe(0);
    expect(await handle({ senderFrame: mainFrame })).toBe(true);
    expect(started).toBe(1);
  });
});

describe("the menu's two choices", () => {
  test("are turned on and off by the window's main frame and no other", () => {
    const items = { "all-films": { enabled: false }, "next-waiting": { enabled: false } };
    const mainFrame = {} as never;
    const handle = menuStateHandler({ mainFrame }, {
      getMenuItemById: (id: string) => items[id as keyof typeof items],
    } as never);
    const on = () => [items["all-films"].enabled, items["next-waiting"].enabled];
    handle({ senderFrame: {} as never }, { allFilms: true, nextWaiting: true });
    expect(on()).toEqual([false, false]);
    handle({ senderFrame: mainFrame }, { allFilms: true, nextWaiting: "yes" });
    expect(on()).toEqual([true, false]);
    handle({ senderFrame: mainFrame }, null);
    expect(on()).toEqual([false, false]);
  });
});
