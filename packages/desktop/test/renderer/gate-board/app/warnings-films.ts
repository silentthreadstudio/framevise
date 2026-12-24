/**
 * A concept waiting at its gate with one idea, whose sketch is older than its page, in a throwaway
 * home. Usage: bun warnings-films.ts <root>
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";

const [root = ""] = process.argv.slice(2);
const home = join(root, "home");
const dir = join(root, "films", "warned-film");
const put = (path: string, data: string) => writeFileSync(join(dir, path), data);
const stage = (id: string, expects: string[]) => ({
  id,
  agent: "a",
  skill: "s",
  refs: [],
  expects,
  allowedJobs: ["hyperframes"],
  gate: id,
});
const definition = {
  mode: "film" as const,
  stages: [stage("concept", ["concepts.md", "concept.json", "sketches/"])],
};

const fixture = "../../../../../spec/test/fixtures/valid/beat-film/film.json";
const film = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));
const sketch = join(dir, "sketches/paper");
mkdirSync(sketch, { recursive: true });
put("film.json", JSON.stringify({ ...film, id: "warned-film" }));
put("concepts.md", "# Concepts\n");
const idea = {
  id: "paper",
  sentence: "Cut paper layers rise with the tide.",
  feeling: "Calm",
  carrier: "The quay stays; the water changes it.",
  tension: "Water against stone.",
  grammar: "One slow move.",
  music: "none: effects only",
  material: [],
  technique: "Layers.",
  medium: "Flat shapes.",
  bar: "proposed: a picture book",
  limits: "No words.",
  drivenBy: "none: fiction",
  critic: { by: "critic", failed: [] },
};
put("concept.json", JSON.stringify({ options: [idea] }));
put("sketches/paper/16x9.html", "<!doctype html>\n");
// A video whose record names no page it was made from: submit marks it older than its page.
execFileSync("ffmpeg", [
  ...["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=5"],
  ...["-pix_fmt", "yuv420p", join(sketch, "sketch.mp4")],
]);
put("sketches/paper/sketch.json", JSON.stringify({ status: "done", format: "16x9" }));
writeRegistry([{ dir, definition }], home);

const engine = await connect({ home });
const options = [{ id: idea.id, line: idea.sentence }];
const sent = await engine.submit({ film: dir, step: "concept", options });
if (!sent.ok) throw new Error(JSON.stringify(sent));
await engine.gateOpen({ film: dir, stage: "concept" });
process.exit(0);
