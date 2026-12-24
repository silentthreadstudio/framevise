/** The browser gate page says what is wrong with a sketch, as the app does. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe } from "node:test";
import { writeRegistry } from "../../src/client/index.ts";
import { test } from "../helpers/deadline.ts";
import { reach, stopAtEnd } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "fv-sketch-page-"));
after(() => rmSync(root, { recursive: true, force: true }));

describe("the gate page of a concept", () => {
  test("says which sketch is older than its page and which could not be made", async () => {
    const home = join(root, "home");
    const film = join(root, "demo");
    const put = (path: string, data: string) => writeFileSync(join(film, path), data);
    const ideas = ["older", "broken"];
    for (const id of ideas) mkdirSync(join(film, "sketches", id), { recursive: true });
    const fixture = "../../../spec/test/fixtures/valid/beat-film/film.json";
    const spec = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));
    put("film.json", JSON.stringify({ ...spec, id: "demo" }));
    put("concepts.md", "# Concepts\n");
    const fields = ["feeling", "carrier", "tension", "grammar", "music", "technique", "medium"];
    const idea = (id: string) => ({
      ...Object.fromEntries([...fields, "bar", "limits", "drivenBy"].map((f) => [f, "x"])),
      id,
      sentence: `Idea ${id}.`,
      material: [],
      critic: { by: "critic", failed: [] },
    });
    put("concept.json", JSON.stringify({ options: ideas.map(idea) }));
    // A video whose record names no page it was made from, and a render that failed.
    execFileSync("ffmpeg", [
      ...["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=5"],
      ...["-pix_fmt", "yuv420p", join(film, "sketches/older/sketch.mp4")],
    ]);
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
    stopAtEnd(home);
    const client = await reach({ home });
    const options = ideas.map((id) => ({ id, line: `Idea ${id}.` }));
    const sent = await client.submit({ film, step: "concept", options });
    assert.ok(sent.ok, JSON.stringify(sent));
    const { url } = await client.gateOpen({ film, stage: "concept" });

    const page = await (await fetch(url)).text();

    const label = (id: string) =>
      page.split('<label class="option">').find((part) => part.includes(`value="${id}"`)) ?? "";
    assert.match(label("older"), /This sketch is older than its page\./);
    assert.match(label("broken"), /The sketch could not be made\. Your agent has the reason\./);
  });
});
