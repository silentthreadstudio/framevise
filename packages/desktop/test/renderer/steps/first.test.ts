/** The first steps: which one is his now, what a press fetches, and the row of downloads. */
import { describe, expect, test } from "bun:test";
import type { Tool, ToolId } from "@framevise/spec";
import type { SetupState } from "../../../src/preload/bridge.ts";
import {
  doneOf,
  firstOpen,
  getWords,
  lacking,
  optional,
  stepsOf,
  sumOf,
} from "../../../src/renderer/features/steps/home/first/model.ts";
import { createGetter } from "../../../src/renderer/features/steps/tools/all.ts";
import { comesFrom, lies } from "../../../src/renderer/features/steps/tools/model.ts";

const tool = (id: ToolId, more: Partial<Tool> = {}): Tool => ({
  ...{ id, name: id, does: "It helps.", need: "needed", licence: "MIT" },
  ...{ site: "https://example.com/", state: "missing" },
  ...more,
});
const setup = (more: Partial<SetupState> = {}): SetupState => ({
  ...{ hosts: ["claude"], folder: { at: "~/Framevise", for: ["claude"] } },
  opens: { claude: "", opencode: "" },
  ...more,
});
const KIT = [
  tool("browser", { size: "105 MB to fetch, 205 MB on disk." }),
  tool("ffmpeg", { size: "57 MB to fetch, 127 MB on disk." }),
  tool("voices", { need: "voice", size: "1.8 GB" }),
];

describe("where he is", () => {
  const now = (state: SetupState, tools: Tool[], getting = false) =>
    firstOpen(stepsOf(state), doneOf(state, tools, getting));

  test("the first that is not done; what is done asks nothing", () => {
    const missing = { command: { state: "missing", at: "" } } as const;
    expect(now(setup(missing), KIT)).toBe("command");
    expect(now(setup({ folder: { at: "", for: [] } }), KIT)).toBe("folder");
    expect(now(setup(), KIT)).toBe("tools");
    const there = KIT.map((one) => ({ ...one, state: "ready" as const }));
    expect(now(setup(), there)).toBe("film");
    // The last one is still on its way.
    expect(now(setup(), there, true)).toBe("tools");
  });

  test("a press gets what a first film needs, and the button says no more than that", () => {
    expect(lacking(KIT).map(({ id }) => id)).toEqual(["browser", "ffmpeg"]);
    expect(sumOf(lacking(KIT))).toBe("162 MB");
    // The voice is a choice on the page, so it is not among what is for later.
    expect(optional([...KIT, tool("blender")]).map(({ id }) => id)).toEqual(["blender"]);
    expect(getWords(lacking(KIT))).toBe("Get these 2");
    expect(sumOf(KIT)).toBe("2.0 GB");
    expect(getWords([tool("voices", { name: "Voices" })])).toBe("Get Voices");
    expect(sumOf([tool("uv")])).toBeUndefined();
  });

  test("each says from whom it comes, and where it lies", () => {
    const fetch = {
      ...{ says: "x", by: "Google, the makers", site: "https://example.com/", files: [] },
      ...{ bytes: 1, to: "/Users/you/Library/framevise/tools/browser" },
    };
    expect(comesFrom(tool("browser", { size: "105 MB to fetch.", fetch }))).toBe(
      "105 MB from Google",
    );
    expect(lies(tool("browser", { fetch }))).toBe("~/Library/framevise/tools/browser");
    expect(lies(tool("ffmpeg"))).toBeUndefined();
  });
});

describe("get all", () => {
  /** An engine that ends an install when it was looked at twice. */
  const engine = (bad: Partial<Record<ToolId, "failed" | "refused">> = {}) => {
    const calls: string[] = [];
    let now: { id: ToolId; looks: number } | undefined;
    const states = new Map<ToolId, Tool["state"]>();
    const client = {
      install: async (id: ToolId) => {
        calls.push(`install ${id}`);
        if (bad[id] === "refused") throw new Error("Another one is being installed.");
        now = { id, looks: 0 };
        states.set(id, "installing");
      },
      stop: async (id: ToolId) => {
        calls.push(`stop ${id}`);
        states.set(id, "missing");
      },
      tools: async () => {
        if (now && ++now.looks === 2 && states.get(now.id) === "installing") {
          states.set(now.id, bad[now.id] ? "failed" : "ready");
        }
        return [...states].map(([id, state]) => tool(id, { state }));
      },
    };
    const connection = { current: () => ({ status: "online", client }) };
    const getter = createGetter(
      connection as unknown as Parameters<typeof createGetter>[0],
      async () => {},
    );
    return { getter, calls };
  };

  test("one after the other, and one that fails does not keep the others", async () => {
    const { getter, calls } = engine({ ffmpeg: "failed", uv: "refused" });
    const seen: string[] = [];
    getter.subscribe(() => seen.push(getter.current().now ?? "-"));
    await getter.start(["browser", "ffmpeg", "uv", "film-tools"]);
    expect(calls).toEqual([
      "install browser",
      "install ffmpeg",
      "install uv",
      "install film-tools",
    ]);
    expect(seen).toEqual(["browser", "ffmpeg", "uv", "film-tools", "-"]);
    expect(getter.current().refused).toEqual({ uv: "Another one is being installed." });
  });

  test("a stop ends the one that runs and begins no other", async () => {
    const { getter, calls } = engine();
    const all = getter.start(["browser", "ffmpeg"]);
    await getter.stop();
    await all;
    expect(calls).toEqual(["install browser", "stop browser"]);
    expect(getter.current().now).toBeUndefined();
  });
});
