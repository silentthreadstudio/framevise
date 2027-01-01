/** The window's title bar and the one start: what main does for the bar and the not-running screen. */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { START_MS } from "@framevise/engine/client";
import { onceStarted } from "../../src/main/room/handover.ts";
import { loginShellPath } from "../../src/main/room/login-path.ts";
import { mustMove } from "../../src/main/room/place.ts";
import {
  engineFor,
  engineStarter,
  LIMITS,
  startHandler,
  whyFailed,
} from "../../src/main/room/start.ts";
import { confineWindow } from "../../src/main/room/window.ts";
import { menuStateHandler } from "../../src/main/window/menu.ts";
import { buttonPosition, zoomStep } from "../../src/main/window/title-bar.ts";

const checkout = { appPath: "/repo/packages/desktop", resources: "/res" };
const has =
  (...files: string[]) =>
  (path: string) =>
    files.includes(path);
const MAIN = "/repo/packages/engine/src/main.ts";

describe("the window buttons", () => {
  test("stay at the middle of the strip at every zoom", () => {
    expect(buttonPosition(1)).toEqual({ x: 14, y: 12 });
    expect(buttonPosition(2)).toEqual({ x: 14, y: 31 });
    expect(buttonPosition(0.5)).toEqual({ x: 14, y: 3 });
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
    expect(engineFor({ ...checkout, env: {} }, has("/res/framevise/bin/framevise"))).toEqual([
      "/res/framevise/bin/framevise",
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
    while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    answer();
    expect(await both).toEqual(["answered", "answered"]);
    expect(asked).toEqual([{ home: "/h", engine: ["/opt/fv", "serve"], startTimeoutMs: START_MS }]);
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
    expect(await start()).toHaveProperty("failed");
    expect(asked).toEqual([{ home: "/h", autostart: false, startTimeoutMs: START_MS }]);
    expect(await start()).toHaveProperty("failed");
    expect(asked).toHaveLength(2);
  });

  test("answers the window's main frame and no other", async () => {
    let started = 0;
    const mainFrame = {} as never;
    const handle = startHandler({ mainFrame }, async () => {
      started++;
      return "answered";
    });
    expect(await handle({ senderFrame: {} as never })).toHaveProperty("failed");
    expect(await handle({ senderFrame: null })).toHaveProperty("failed");
    expect(started).toBe(0);
    expect(await handle({ senderFrame: mainFrame })).toBe("answered");
    expect(started).toBe(1);
  });
});

describe("a start always ends", () => {
  const limits = { request: 150, engine: 200, start: 300 };
  /** Where the answer has to come, however slow this Mac is. */
  const patient = { request: 60_000, engine: 60_000, start: 120_000 };

  /** A start beside a socket that answers after `after` ms, or never. */
  async function besideSocket(after: number | undefined, within = limits) {
    const home = mkdtempSync(join(tmpdir(), "fv-s-"));
    const server = createServer((_, response) => {
      if (after !== undefined) setTimeout(() => response.end("{}"), after);
    });
    await new Promise<void>((resolve) => server.listen(join(home, "engine.sock"), resolve));
    let connects = 0;
    const env = { FRAMEVISE_HOME: home, FRAMEVISE_ENGINE: "/opt/fv" };
    const connected = async () => {
      connects++;
      return undefined as never;
    };
    try {
      const result = await engineStarter({ ...checkout, env }, connected, within)();
      return { result, connects };
    } finally {
      server.closeAllConnections();
      server.close();
      rmSync(home, { recursive: true, force: true });
    }
  }

  test("starts nothing beside one that takes the connection and says nothing", async () => {
    expect(await besideSocket(undefined)).toEqual({ result: "silent", connects: 0 });
  });

  test("waits for one that is only slow", async () => {
    expect(await besideSocket(60, patient)).toEqual({ result: "answered", connects: 1 });
  });

  test("fails when what it started never answers", async () => {
    const env = { FRAMEVISE_HOME: "/nowhere", FRAMEVISE_ENGINE: "/opt/fv" };
    const never = () => new Promise<never>(() => {});
    const start = engineStarter({ ...checkout, env }, never, limits);
    expect(await start()).toHaveProperty("failed");
  });
});

describe("an app that holds its program", () => {
  /** An app whose program is this script, and an engine home. */
  function app(script: string) {
    const root = mkdtempSync(join(tmpdir(), "fv-o-"));
    const bin = join(root, "framevise/bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "framevise"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const home = join(root, "h");
    const sources = { appPath: "/nowhere/app", resources: root, env: { FRAMEVISE_HOME: home } };
    return { root, home, sources };
  }

  test("gives it the time of a first start, and takes an older engine for an old one", async () => {
    const { root, sources } = app("exit 0");
    let asked: Record<string, unknown> = {};
    try {
      await engineStarter(sources, async (options) => {
        asked = { ...options };
        return undefined as never;
      })();
      expect(asked.startTimeoutMs).toBe(LIMITS.engine);
      expect(LIMITS.engine).toBe(START_MS);
      expect(LIMITS.start).toBeGreaterThan(LIMITS.request + LIMITS.engine);
      expect(asked.onOther).toBeFunction();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("says in plain words that it closed again, and the rest in the log", async () => {
    const { root, home, sources } = app("exit 3");
    try {
      const why = "Its program closed again as soon as it opened.";
      expect(await engineStarter(sources)()).toEqual({ failed: why });
      expect(readFileSync(join(home, "engine.log"), "utf8")).toContain("exited with code 3");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("says in plain words that it did not answer in time", async () => {
    const { root, sources } = app("exec sleep 5");
    try {
      const limits = { request: 200, engine: 200, start: 4_000 };
      const why = "It did not answer in the time it had.";
      expect(await engineStarter(sources, undefined, limits)()).toEqual({ failed: why });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("never shows a path or an error's own text", () => {
    const { message, name } = { message: "ENOSPC: no space, write '/a/b'", name: "Error" };
    for (const error of [
      { name, message, code: "ENOSPC" },
      { name, message: "EACCES: '/a/b'", code: "EACCES" },
      { name: "SocketPathError", message: "the engine socket path /a/b is too long" },
      new Error("could not start the engine (/a/b serve): spawn ENOENT"),
      new Error("/a/b: anything else"),
    ]) {
      expect(whyFailed(error)).toMatch(/^[A-Z][^/:]+\.$/);
    }
  });
});

describe("the room while the app starts its engine", () => {
  const room = () => ({ origin: "o", token: "t" });
  const asked = { senderFrame: null };

  test("is answered once a quick start has ended", async () => {
    let end = () => {};
    const started = new Promise<void>((resolve) => {
      end = resolve;
    });
    const answer = onceStarted(room, started, 5_000)(asked);
    end();
    expect(await answer).toEqual({ origin: "o", token: "t" });
  });

  test("is none after a while, and again there after a start that took longer", async () => {
    let end = () => {};
    const started = new Promise<void>((resolve) => {
      end = resolve;
    });
    const held = onceStarted(room, started, 20);
    expect(await held(asked)).toBeNull();
    end();
    await started;
    expect(await held(asked)).toEqual({ origin: "o", token: "t" });
  });
});

describe("where the app lies", () => {
  const at = "/Volumes/Framevise 0.1.0-arm64/Framevise.app/Contents/MacOS/Framevise";
  const refusing = (code: string) => (path: unknown) => {
    expect(path).toBe("/Volumes/Framevise 0.1.0-arm64/Framevise.app");
    throw Object.assign(new Error(code), { code });
  };

  test("is no place to stay on a disk image or in macOS's hidden copy", () => {
    expect(mustMove(at, refusing("EROFS"))).toBe(true);
    const hidden = "/private/var/folders/a/b/T/AppTranslocation/C/d/Framevise.app";
    expect(mustMove(`${hidden}/Contents/MacOS/Framevise`, () => {})).toBe(true);
  });

  test("is one on a disk that stays, whoever may write there", () => {
    expect(mustMove(at, () => {})).toBe(false);
    expect(mustMove(at, refusing("EACCES"))).toBe(false);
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

describe("a pressed link", () => {
  const press = (url: string) => {
    const opened: string[] = [];
    let handle = (_: { url: string }) => ({ action: "" });
    let stayed = false;
    confineWindow(
      {
        on: ((_: string, listener: (event: { preventDefault(): void }) => void) => {
          listener({ preventDefault: () => (stayed = true) });
        }) as never,
        setWindowOpenHandler: (handler) => {
          handle = handler as typeof handle;
        },
      },
      (address) => opened.push(address),
    );
    expect(handle({ url })).toEqual({ action: "deny" });
    expect(stayed).toBe(true);
    return opened;
  };

  test("opens in the browser when it is http or https", () => {
    expect(press("https://csrc.nist.gov/a_(b)?c=1")).toEqual(["https://csrc.nist.gov/a_(b)?c=1"]);
    expect(press("http://xn--pple-43d.com/")).toEqual(["http://xn--pple-43d.com/"]);
  });

  test("opens nothing of another kind, or with a name or password in it", () => {
    for (const url of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "smb://host/share",
      "framevise://app/index.html",
      "https://apple.com@evil.example/",
      "https://:secret@evil.example/",
      "not an address",
    ]) {
      expect(press(url)).toEqual([]);
    }
  });
});

describe("the login shell's PATH", () => {
  /** A stand-in for the user's shell: what it does in place of running the question. */
  async function asked(body: string, limitMs = 2_000) {
    const folder = mkdtempSync(join(tmpdir(), "fv-sh-"));
    const shell = join(folder, "shell");
    writeFileSync(shell, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    try {
      return await loginShellPath({ SHELL: shell, PATH: "/usr/bin:/bin" }, limitMs);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  test("is read between its marks, whatever the profile prints around it", async () => {
    const path = await asked(
      'echo "Welcome back!"; PATH=/opt/tools/bin:relative:/usr/bin:/opt/tools/bin; eval "$2"; echo bye',
    );
    expect(path).toBe("/opt/tools/bin:/usr/bin");
  });

  test("is none when the shell hangs, fails or says nothing", async () => {
    expect(await asked("sleep 30", 200)).toBeUndefined();
    expect(await asked("exit 1")).toBeUndefined();
    expect(await loginShellPath({})).toBeUndefined();
    expect(await loginShellPath({ SHELL: "/nowhere/shell" })).toBeUndefined();
  }, 5_000);

  test("stands first in what the engine is started with, and is asked once", async () => {
    let times = 0;
    const env = { FRAMEVISE_HOME: "/h", FRAMEVISE_ENGINE: "/opt/fv", PATH: "/usr/bin" };
    const loginPath = async () => {
      times++;
      return "/users/tools:/usr/bin";
    };
    const start = engineStarter({ ...checkout, env, loginPath }, async () => undefined as never);
    await start();
    await start();
    expect(times).toBe(1);
    expect(env.PATH).toBe("/users/tools:/usr/bin:/opt/homebrew/bin:/usr/local/bin");
  });

  test("leaves the usual folders when the shell says nothing", async () => {
    const env = { FRAMEVISE_HOME: "/h", FRAMEVISE_ENGINE: "/opt/fv", PATH: "/usr/bin" };
    const loginPath = async () => undefined;
    await engineStarter({ ...checkout, env, loginPath }, async () => undefined as never)();
    expect(env.PATH).toBe("/usr/bin:/opt/homebrew/bin:/usr/local/bin");
  });
});
