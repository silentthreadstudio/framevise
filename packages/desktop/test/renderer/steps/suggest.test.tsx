/** The tool that the Director suggests: what the card and the closed box say of it in each state. */
import { describe, expect, test } from "bun:test";
import type { Tool, ToolSuggest } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Suggest, SuggestLine } from "../../../src/renderer/features/steps/parts/Suggest.tsx";
import type { Suggested } from "../../../src/renderer/features/steps/parts/use-suggest.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/index.ts";

const of: ToolSuggest = {
  ...{ tool: "voices", why: "So that you can hear both lines before you choose." },
  ...{
    size: "About 1.8 GB: two models.",
    by: "hexgrad, who makes Kokoro",
    at: "2026-01-01T10:00:00Z",
  },
  state: "open",
};
const tool: Tool = {
  ...{ id: "voices", name: "Voices", does: "It speaks.", need: "voice", licence: "Apache-2.0" },
  ...{ site: "https://example.com/", state: "installing", progress: { bytes: 41, of: 100 } },
};
const nothing = () => {};
const one = (more: Partial<Suggested> = {}): Suggested => ({
  ...{ of, tool, state: "open", trouble: undefined, busy: false },
  ...{ install: nothing, stop: nothing, decline: nothing },
  ...more,
});
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const card = (more: Partial<Suggested>) => read(renderToStaticMarkup(<Suggest of={one(more)} />));
const line = (more: Partial<Suggested>) =>
  read(renderToStaticMarkup(<SuggestLine of={one(more)} look={nothing} />));

describe("a tool the Director suggests", () => {
  test("says what it is for, what it weighs and from whom, with one press and a quiet no", () => {
    expect(card({})).toBe(
      "The Director suggests Voices So that you can hear both lines before you choose. " +
        "1.8 GB from hexgrad Install Not for this film",
    );
    expect(line({})).toBe("The Director suggests Voices See it");
  });

  test("shows how far it is, and that it can be stopped", () => {
    expect(card({ state: "installing" })).toBe("Voices: installing 41% Stop");
    expect(line({ state: "installing" })).toBe("Voices: installing 41% See it");
  });

  test("why it did not come, and the way to try again", () => {
    const failed: Tool = { ...tool, state: "failed", output: ["Could not resolve host"] };
    expect(card({ state: "failed", tool: failed })).toContain("It could not reach the internet.");
    expect(card({ state: "failed", tool: failed })).toContain("Try again Not for this film");
    expect(card({ trouble: "ffmpeg is being installed." })).toContain("ffmpeg is being installed.");
  });

  test("ready asks for nothing more", () => {
    expect(card({ state: "ready" })).toBe("Voices: ready. The Director goes on.");
    expect(renderToStaticMarkup(<Suggest of={undefined} />)).toBe("");
  });

  test("his no goes to the film, for the tool he saw", async () => {
    const sent: unknown[] = [];
    const client = createRoomClient(
      { origin: "http://127.0.0.1:1", token: "t" },
      async (url, init) => {
        sent.push(new URL(url).pathname, init?.method, JSON.parse(String(init?.body)));
        return Response.json({ ...of, state: "declined" });
      },
    );
    expect((await client.decline("kite", "voices")).state).toBe("declined");
    expect(sent).toEqual(["/room/v0/films/kite/suggests/decline", "POST", { tool: "voices" }]);
  });
});
