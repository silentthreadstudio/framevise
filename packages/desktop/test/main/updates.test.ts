/** New versions, main's part: what of GitHub's answer is used, when it is asked and what is said. */
import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bringAlong } from "../../src/main/updates/after.ts";
import { Trouble } from "../../src/main/updates/bring.ts";
import { somebodyWorks } from "../../src/main/updates/busy.ts";
import {
  createUpdates,
  DAY_MS,
  type UpdatesOptions,
  updatesHandler,
} from "../../src/main/updates/index.ts";
import { keep } from "../../src/main/updates/kept.ts";
import { updatesItself } from "../../src/main/updates/own.ts";
import {
  GITHUB,
  INSTALL,
  isNewer,
  newsIn,
  readRelease,
  SOURCE,
  short,
} from "../../src/main/updates/release.ts";
import type { UpdateState } from "../../src/preload/bridge.ts";
import { until } from "../until.ts";

const root = mkdtempSync(join(tmpdir(), "fv-updates-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NOTES = `The second version.

### The app

- **Export:** a \`small\` copy, [made](https://x.test) for <b>chats</b>.
- It starts faster. Much faster.
* ${"A point that is far too long for the card ".repeat(4)}
- The fourth is not shown.`;

const release = (version: string, more: object = {}) => ({
  ...{ tag_name: `v${version}`, draft: false, prerelease: false, body: NOTES },
  assets: [{ name: "SHA256SUMS" }, { name: `Framevise-${version}-arm64-mac.zip` }],
  ...more,
});

let count = 0;
const mac = (more: Partial<UpdatesOptions> & { answer?: () => Response } = {}) => {
  const { answer = () => Response.json(release("0.2.0")), ...rest } = more;
  const asked: string[] = [];
  const told: UpdateState[] = [];
  const browsed: string[] = [];
  const clock = { now: 1_000 * DAY_MS, online: true, busy: false };
  const placed: unknown[] = [];
  const options: UpdatesOptions = {
    ...{ version: "0.1.0", source: GITHUB, kept: join(root, `${++count}`, "updates.json") },
    fetch: async (url) => {
      asked.push(url);
      return answer();
    },
    online: () => clock.online,
    replaceable: () => true,
    busy: async () => clock.busy,
    bring: async () => ({ stage: "/none" }),
    place: async (placing) => {
      placed.push(placing);
      await new Promise(() => {});
    },
    bringAlong: async () => [],
    idleMs: 5,
    tell: (state) => void told.push(state),
    browse: (url) => void browsed.push(url),
    now: () => clock.now,
    ...rest,
  };
  return { updates: createUpdates(options), options, asked, told, browsed, clock, placed };
};

describe("a release", () => {
  test("is read for its number and three short lines of plain text", () => {
    const found = readRelease(release("0.2.0"));
    expect(found?.version).toBe("0.2.0");
    expect(found?.news.slice(0, 2)).toEqual([
      "Export: a small copy, made for chats",
      "It starts faster",
    ]);
    expect(found?.news).toHaveLength(3);
    expect(found?.news[2]?.length).toBeLessThanOrEqual(91);
    expect(found?.news[2]).toEndWith("…");
    expect(newsIn("Only words.\nNo points.")).toEqual([]);
  });

  test("that is a draft, a trial, of an odd number or without its files is none", () => {
    for (const answer of [
      release("0.2.0", { draft: true }),
      release("0.2.0", { prerelease: true }),
      release("0.2.0", { assets: [{ name: "SHA256SUMS" }] }),
      release("0.2.0-beta"),
      release("../../x"),
      { message: "API rate limit exceeded" },
      null,
    ]) {
      expect(readRelease(answer)).toBeUndefined();
    }
  });

  test("is newer by its numbers, not by its letters", () => {
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.1.9", "0.2.0")).toBe(false);
    expect(isNewer("latest", "0.1.0")).toBe(false);
    expect([short("0.2.0"), short("0.2.1"), short("1.0.0")]).toEqual(["0.2", "0.2.1", "1.0"]);
  });
});

test("the app that is shipped asks GitHub, over https alone", () => {
  expect(SOURCE).toBe(GITHUB);
  const allowed = (url: string) => GITHUB.allows(new URL(url));
  expect(allowed(GITHUB.latest) && allowed(`${GITHUB.files("0.2.0")}/SHA256SUMS`)).toBe(true);
  expect(allowed("https://release-assets.githubusercontent.com/x")).toBe(true);
  expect(allowed("http://github.com/x") || allowed("https://github.com.evil.test/")).toBe(false);
});

describe("the looking", () => {
  test("is done once a day, and what it found is there at the next start", async () => {
    const { updates, options, asked, told, clock } = mac();
    expect((await updates.asked("look")).offer).toBeUndefined();
    await updates.look();
    expect(asked).toEqual([GITHUB.latest]);
    expect(told.at(-1)?.offer?.version).toBe("0.2");
    clock.now += DAY_MS - 1;
    await updates.look();
    expect(asked).toHaveLength(1);
    const next = createUpdates(options);
    expect((await next.asked("look")).offer?.version).toBe("0.2");
    clock.now += 1;
    await next.look();
    expect(asked).toHaveLength(2);
    // The version that was brought is offered no more.
    expect((await createUpdates({ ...options, version: "0.2.0" }).asked("look")).offer).toBe(
      undefined,
    );
  });

  test("says nothing where there is no answer, a limit, or nothing newer", async () => {
    for (const answer of [
      () => Response.json({ message: "limit" }, { status: 403 }),
      () => new Response("<html>"),
      () => Response.json(release("0.1.0")),
      () => {
        throw new Error("net::ERR_INTERNET_DISCONNECTED");
      },
    ]) {
      const { updates } = mac({ answer });
      await updates.look();
      expect(await updates.asked("look")).toEqual({ has: "0.1", looks: true });
    }
  });

  test("asks nobody without a network, and does not count that as asked", async () => {
    const { updates, asked, clock } = mac();
    clock.online = false;
    await updates.look();
    clock.online = true;
    await updates.look();
    expect(asked).toHaveLength(1);
  });

  test("is switched off, with what it had found, and on again", async () => {
    const { updates, asked, clock } = mac();
    await updates.look();
    expect(await updates.asked("off")).toEqual({ has: "0.1", looks: false });
    clock.now += 2 * DAY_MS;
    await updates.look();
    expect(asked).toHaveLength(1);
    expect((await updates.asked("on")).offer?.version).toBe("0.2");
  });
});

describe("an update", () => {
  /** For what must not happen: a slow Mac only looks at it less. */
  const rest = () => new Promise((resolve) => setTimeout(resolve, 40));
  const offer = (told: UpdateState[]) => told.at(-1)?.offer;

  test("goes through at once while nobody works", async () => {
    const { updates, told, placed } = mac();
    await updates.look();
    await updates.asked("now");
    await until(() => placed.length > 0);
    expect(placed).toEqual([{ stage: "/none", from: "0.1.0", to: "0.2.0" }]);
    expect(offer(told)?.stage).toBe("placing");
    expect(told.some((state) => state.offer?.stage === "waiting")).toBe(false);
  });

  test("waits for the team, says so, and then goes on by itself", async () => {
    const { updates, told, placed, clock } = mac();
    await updates.look();
    clock.busy = true;
    expect((await updates.asked("look")).offer?.busy).toBe(true);
    await updates.asked("now");
    await until(() => offer(told)?.stage === "waiting");
    expect(placed).toEqual([]);
    clock.busy = false;
    await until(() => placed.length > 0);
    expect(placed).toHaveLength(1);
  });

  test("that he stops, or the switch ends, comes to nothing and is offered again", async () => {
    for (const end of ["stop", "off"] as const) {
      const { updates, told, placed, clock } = mac();
      await updates.look();
      clock.busy = true;
      await updates.asked("now");
      await until(() => offer(told)?.stage === "waiting");
      await updates.asked(end);
      clock.busy = false;
      await rest();
      expect(placed).toEqual([]);
      expect((await updates.asked("on")).offer).toMatchObject({ stage: "there" });
    }
  });

  test("that goes wrong says why until he goes on, and can be tried again", async () => {
    let whole = false;
    const { updates, told, placed } = mac({
      bring: async () => {
        if (!whole) throw new Trouble("The download broke off. Try again.");
        return { stage: "/none" };
      },
    });
    await updates.look();
    await updates.asked("now");
    await until(() => offer(told)?.failed);
    expect(offer(told)).toMatchObject({
      stage: "there",
      failed: "The download broke off. Try again.",
    });
    whole = true;
    await updates.asked("now");
    await until(() => placed.length > 0);
    expect(offer(told)?.failed).toBeUndefined();
    expect(placed).toHaveLength(1);
  });

  test("is not begun where the app cannot be replaced: he is given the line", async () => {
    const { updates, placed } = mac({ replaceable: () => false });
    await updates.look();
    const { offer } = await updates.asked("now");
    expect(offer?.byHand).toBe(INSTALL);
    await rest();
    expect(placed).toEqual([]);
  });
});

describe("after an update", () => {
  /** Says where it is set up as the command does, and writes down how it was called. */
  const program = (path: string, home: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    const dirs = `{"claude":"${home}/.claude","opencode":"${home}/.config/opencode"}`;
    const ways = `{"ways":[{"scope":"folder","dir":"${home}/Framevise","hosts":["claude"]},
      {"scope":"project","set_up":[{"dir":"${home}/a site"},{"dir":"${home}/old"}]},
      {"scope":"user","hosts":["claude"],"dirs":${dirs},"says":${dirs}}],"opens":null}`;
    const body = `if [ "$1" = install ]; then cat <<'W'\n${ways}\nW\nelse
      echo "$*" >> "${home}/called"; case "$*" in */old\\ *) exit 3;; esac; fi`;
    writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return path;
  };
  const IN_APP = "Contents/Resources/framevise/bin/framevise";

  test("the command and every place come along, and one that does not is named", async () => {
    const home = join(root, "after");
    const now = program(join(home, "Applications/Framevise.app", IN_APP), home);
    const before = program(join(home, "Before.app", IN_APP), home);
    const link = join(home, ".local/bin/framevise");
    mkdirSync(join(link, ".."), { recursive: true });
    symlinkSync(before, link);
    const along = () =>
      bringAlong({ program: now, home, env: {}, loginPath: async () => "/usr/bin:/bin" });
    expect(await along()).toEqual(["~/old"]);
    expect(readlinkSync(link)).toBe(now);
    expect(readFileSync(join(home, "called"), "utf8").trim().split("\n")).toEqual([
      "update --scope folder --json",
      `update --scope project --film ${home}/a site --json`,
      `update --scope project --film ${home}/old --json`,
      "update --scope user --json",
    ]);
    // He took the command away: it stays away.
    rmSync(link);
    await along();
    expect(existsSync(link)).toBe(false);
  });

  test("it is said on the first start, and tried at each until every place has come", async () => {
    let left = ["~/old"];
    const { options } = mac({ version: "0.2.0", fresh: true, bringAlong: async () => left });
    keep(options.kept, { owes: true });
    const first = createUpdates(options);
    await first.settle();
    expect(await first.asked("look")).toEqual({ ...SECOND, now: true, left: ["~/old"] });
    left = [];
    const { fresh: _, ...usual } = options;
    const next = createUpdates(usual);
    await next.settle();
    expect(await next.asked("look")).toEqual(SECOND);
    left = ["asked once more"];
    await next.settle();
    expect(await next.asked("look")).toEqual(SECOND);
  });
  const SECOND = { has: "0.2", looks: true };
});

test("somebody works while a helper does, something is made or a tool is installed", async () => {
  const room = { origin: "http://127.0.0.1:1", token: "t" };
  const asked: string[] = [];
  const works = (films: unknown[], tools: unknown[] = []) =>
    somebodyWorks(room, async (url, { method }) => {
      const { pathname } = new URL(url);
      asked.push(`${method ?? "GET"} ${pathname}`);
      return Response.json(pathname.endsWith("films") ? { films } : { tools });
    });
  expect(await works([{ job: null }, { job: null, who: { state: "working" } }])).toBe(true);
  expect(await works([{ job: { status: "queued" } }])).toBe(true);
  expect(await works([], [{ state: "installing" }])).toBe(true);
  expect(await works([{ job: null, who: { state: "yours" } }], [{ state: "ready" }])).toBe(false);
  // A command to the engine would count as work on the film, and the update would wait for itself.
  expect(new Set(asked)).toEqual(new Set(["GET /room/v0/films", "GET /room/v0/tools"]));
  expect(await somebodyWorks(null)).toBe(false);
});

test("the page opens the release's own page, and says nothing but one of a few words", async () => {
  const { updates, browsed } = mac();
  await updates.look();
  const mainFrame = {} as never;
  const handler = updatesHandler({ mainFrame }, updates);
  await handler({ senderFrame: mainFrame }, "news");
  expect(browsed).toEqual(["https://github.com/silentthreadstudio/framevise/releases/tag/v0.2.0"]);
  expect(await handler({ senderFrame: {} as never }, "look")).toBeNull();
  expect(await handler({ senderFrame: mainFrame }, { act: "look" })).toBeNull();
  expect(await updatesHandler({ mainFrame }, undefined)({ senderFrame: mainFrame }, "look")).toBe(
    null,
  );
});

test("an app from a checkout, outside of Applications or from Homebrew updates nothing", () => {
  const app = { program: "/p", inApplications: true };
  expect(updatesItself(app, () => false)).toBe(true);
  expect(updatesItself({ ...app, program: undefined }, () => false)).toBe(false);
  expect(updatesItself({ ...app, inApplications: false }, () => false)).toBe(false);
  expect(updatesItself(app, (path) => path.includes("Caskroom"))).toBe(false);
});
