/** The first steps: which one is his now, what a press fetches, and the row of downloads. */
import { describe, expect, test } from "bun:test";
import type { Tool, ToolId } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import type { SetupState } from "../../../src/preload/bridge.ts";
import { Film } from "../../../src/renderer/features/steps/home/first/Film.tsx";
import { Folder } from "../../../src/renderer/features/steps/home/first/Folder.tsx";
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
  ...{ way: "folder", opens: "framevise" },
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
    // Any of the three ways does it.
    const user = { at: { claude: "", opencode: "" }, says: { claude: "", opencode: "" } };
    const everywhere = setup({ way: "user", user: { ...user, for: ["claude"] } });
    expect(now({ ...everywhere, folder: { at: "", for: [] } }, KIT)).toBe("tools");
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

describe("where framevise goes", () => {
  const read = (html: string) =>
    html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const props = (state: SetupState) => ({
    ...{ setup: { state, ask: async () => undefined }, heading: { current: null }, done: false },
  });
  const user: NonNullable<SetupState["user"]> = {
    ...{ at: { claude: "~/.claude", opencode: "~/.config/opencode" }, for: [] },
    says: { claude: "Every chat lists it", opencode: "Same" },
  };
  const none = { folder: { at: "~/Framevise", for: [] } };
  const page = (more: Partial<SetupState>) =>
    renderToStaticMarkup(<Folder {...props(setup({ ...none, user, ...more }))} />);

  test("three ways, its own folder first and taken", () => {
    const html = page({});
    const at = ["Its own folder", "One project", "Everywhere"].map((name) => html.indexOf(name));
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    expect(at).not.toContain(-1);
    const [, taken] = html.split('aria-pressed="true"');
    expect(read(`<b ${taken}`)).toStartWith("Its own folder");
    expect(read(html)).toContain("~/Framevise Choose another Use this folder");
  });

  test("a project is chosen first; everywhere, the warning stands before the press", () => {
    expect(read(page({ way: "project" }))).toContain("No project yet Choose a project");
    const all = read(page({ way: "user" }));
    expect(all).toContain("~/.claude Every chat lists it. Set it up everywhere");
  });

  test("the last step shows the command that opens it", () => {
    const film = (more: Partial<SetupState>) =>
      read(renderToStaticMarkup(<Film {...props(setup(more))} />));
    expect(film({})).toContain("Type this in your terminal framevise Copy");
    expect(film({})).toContain("It opens Claude Code.");
    expect(film({ way: "user", user: { ...user, for: ["claude", "opencode"] } })).toContain(
      "It opens Claude Code or OpenCode, and asks once which.",
    );
    const both: SetupState["folder"] = { at: "~/Framevise", for: ["claude", "opencode"] };
    expect(film({ folder: both, with: "opencode" })).toContain("It opens OpenCode.");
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
