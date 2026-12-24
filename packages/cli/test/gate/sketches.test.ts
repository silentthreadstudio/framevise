/** `framevise gate decide` says what is wrong with a sketch, run as the real binary. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { connect, writeRegistry } from "@framevise/engine/client";
import { framevise, SLUG, withRig } from "../core/helpers.ts";

const FIXTURE = "../../../spec/test/fixtures/valid/beat-film/film.json";

describe("framevise gate decide on a concept", () => {
  test("lists which sketch is older than its page and which could not be made", () =>
    withRig(async ({ home, film }) => {
      const put = (path: string, data: string) => writeFileSync(join(film, path), data);
      const ideas = ["older", "broken"];
      for (const id of ideas) mkdirSync(join(film, "sketches", id), { recursive: true });
      const spec = JSON.parse(readFileSync(join(import.meta.dirname, FIXTURE), "utf8"));
      put("film.json", JSON.stringify({ ...spec, id: SLUG }));
      const fields = ["feeling", "carrier", "tension", "grammar", "music", "technique", "medium"];
      const idea = (id: string) => ({
        ...Object.fromEntries([...fields, "bar", "limits", "drivenBy"].map((f) => [f, "x"])),
        id,
        sentence: `Idea ${id}.`,
        material: [],
        critic: { by: "critic", failed: [] },
      });
      put("concept.json", JSON.stringify({ options: ideas.map(idea) }));
      put("sketches/older/sketch.mp4", "a video made of another page");
      put("sketches/older/sketch.json", `{"status":"done","format":"16x9"}`);
      put("sketches/broken/sketch.json", `{"status":"failed","format":"16x9"}`);
      const stage = {
        id: "concept",
        gate: "concept",
        agent: "a",
        skill: "s",
        refs: [],
        expects: ["concepts.md", "concept.json", "sketches/"],
        allowedJobs: ["hyperframes"],
      };
      writeRegistry([{ dir: film, definition: { mode: "film", stages: [stage] } }], home);
      const client = await connect({ home });
      const options = ideas.map((id) => ({ id, line: `Idea ${id}.` }));
      const sent = await client.submit({ film, step: "concept", options });
      assert.ok(sent.ok, JSON.stringify(sent));
      await client.gateOpen({ film, stage: "concept" });

      const asked = await framevise(
        ["gate", "decide", `${SLUG}.concept`, "approve", "--json"],
        film,
        home,
      );

      const body = asked.json as { options: { id: string; sketch?: string }[] };
      assert.deepEqual(
        body.options.map(({ id, sketch }) => [id, sketch]),
        [
          ["older", "This sketch is older than its page."],
          ["broken", "The sketch could not be made. Your agent has the reason."],
        ],
      );
    }));
});
